import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import { checkPassword, hashPassword, sessions } from './auth.js';
import { feedback, item, itemId, login, photos, settings } from './schemas.js';

const FRONTEND = fileURLToPath(new URL('../../frontend/', import.meta.url));
const MAX_ITEMS = 20000;
const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const parse = (schema, value, message) => {
  const r = schema.safeParse(value);
  if (!r.success) throw fail(400, 'invalid_argument', message);
  return r.data;
};

export async function buildApp({
  db,
  google = null,
  passwords = !google,
  admins = [],
  contact = '',
  readPhotos = null,
  secure = false,
  allowSignup = true,
  trustProxy = false,
  logger = false,
}) {
  const app = Fastify({ logger, trustProxy, bodyLimit: 64 * 1024 });
  const auth = sessions(db, secure);

  app.setErrorHandler((err, request, reply) => {
    const status = err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) request.log.error(err);
    reply
      .code(status)
      .send({
        code: status === 429 ? 'rate_limited' : status === 500 ? 'unavailable' : err.code,
        message:
          status === 429
            ? 'Too many tries. Wait a minute and try again.'
            : status === 500
              ? 'Something went wrong. Try again.'
              : err.message,
      });
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ['https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 1200, timeWindow: '1 minute' });
  await app.register(files, { root: FRONTEND });

  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const member = async (request) => {
    request.user = await auth.user(request);
    if (!request.user) throw fail(401, 'signed_out', 'Sign in first.');
  };
  const admin = async (request) => {
    await member(request);
    if (!isAdmin(request.user)) throw fail(403, 'forbidden', 'Only the owner can see this.');
  };
  // Google has checked the address. Anyone could type the owner's email into a password sign-up.
  const isAdmin = (user) => !!user.google_sub && admins.includes(user.email);
  const me = (user) => ({ email: user.email, name: user.name, updates: user.marketing, admin: isAdmin(user), photos: !!readPhotos });

  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/config', async () => ({ google: !!google, passwords }));
  const privacy = readFileSync(new URL('./privacy.html', import.meta.url), 'utf8').replace('{{CONTACT}}', () =>
    contact ? 'Email ' + contact.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`) + '.' : 'Use the Feedback tab in the app.',
  );
  app.get('/privacy', async (request, reply) => reply.type('text/html; charset=utf-8').send(privacy));

  if (google) {
    const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
    // Lax, because the browser comes back from Google's site and a strict cookie would be left out.
    const kept = { path: '/api/auth/google', httpOnly: true, sameSite: 'lax', secure };
    app.get('/api/auth/google', limit, async (request, reply) => {
      const go = google.begin();
      return reply.setCookie('google', go.kept, { ...kept, maxAge: 600 }).redirect(go.url);
    });
    app.get('/api/auth/google/callback', limit, async (request, reply) => {
      reply.clearCookie('google', kept);
      if (request.query.error) return reply.redirect('/?login=cancelled');
      try {
        const who = await google.finish({ code: request.query.code, state: request.query.state, kept: request.cookies.google });
        const id = await googleUser(who);
        if (!id) return reply.redirect('/?login=closed');
        await auth.start(reply, id);
        return reply.redirect('/');
      } catch (err) {
        request.log.error(err);
        return reply.redirect('/?login=failed');
      }
    });
  }
  async function googleUser({ sub, email, name }) {
    const [known] = await db.query('UPDATE users SET name = $2, last_login_at = now() WHERE google_sub = $1 RETURNING id', [sub, name]);
    if (known) return known.id;
    if (!allowSignup && !(await db.query('SELECT 1 FROM users WHERE email = $1', [email])).length) return null;
    // An older password account with this email was never verified. Google proves who owns it,
    // so the password and any open sessions stop working.
    const [row] = await db.query(
      `INSERT INTO users (email, google_sub, name) VALUES ($1, $2, $3)
      ON CONFLICT (email) DO UPDATE SET google_sub = excluded.google_sub, name = excluded.name, password = NULL, last_login_at = now()
      WHERE users.google_sub IS NULL RETURNING id`,
      [email, sub, name],
    );
    if (!row) throw new Error('Google sign-in: this email belongs to another Google account');
    await db.query('DELETE FROM sessions WHERE user_id = $1', [row.id]);
    return row.id;
  }

  if (passwords) {
    app.post('/api/signup', strict, async (request, reply) => {
      if (!allowSignup) throw fail(403, 'closed', 'New accounts are turned off.');
      const { email, password } = parse(login, request.body, 'Enter a valid email and a password of at least 10 characters.');
      const hash = await hashPassword(password);
      const [row] = await db.query('INSERT INTO users (email, password) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *', [email, hash]);
      if (!row) throw fail(409, 'exists', 'That email already has an account. Sign in instead.');
      await auth.start(reply, row.id);
      return me(row);
    });
    const dummy = await hashPassword(randomBytes(32).toString('hex'));
    app.post('/api/login', strict, async (request, reply) => {
      const { email, password } = parse(login, request.body, 'Enter your email and password.');
      const [row] = await db.query('SELECT * FROM users WHERE email = $1', [email]);
      // The hash is checked either way, so timing does not reveal which emails exist.
      const good = await checkPassword(password, row?.password ?? dummy);
      if (!row?.password || !good) throw fail(403, 'wrong', 'That email and password do not match.');
      await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
      await auth.start(reply, row.id);
      return me(row);
    });
  }
  app.post('/api/logout', async (request, reply) => {
    await auth.end(request, reply);
    return reply.code(204).send();
  });
  app.get('/api/me', { preHandler: member }, async (request) => me(request.user));
  app.put('/api/me', { preHandler: member }, async (request) => {
    const { updates } = parse(settings, request.body, 'That setting is not valid.');
    const [row] = await db.query('UPDATE users SET marketing = $2, marketing_at = now() WHERE id = $1 RETURNING *', [request.user.id, updates]);
    return me(row);
  });
  app.delete('/api/me', { preHandler: member }, async (request, reply) => {
    // Sessions, entries and feedback go with it.
    await db.query('DELETE FROM users WHERE id = $1', [request.user.id]);
    reply.clearCookie('session', { path: '/' });
    return reply.code(204).send();
  });

  app.post('/api/feedback', { ...strict, preHandler: member }, async (request, reply) => {
    const f = parse(feedback, request.body, 'Write your feedback first, in up to 2,000 characters.'),
      user = request.user.id;
    const [{ n }] = await db.query("SELECT count(*)::int AS n FROM feedback WHERE user_id = $1 AND created_at > now() - interval '1 day'", [user]);
    if (n >= 20) throw fail(429, 'rate_limited', '');
    await db.query('INSERT INTO feedback (user_id, kind, message) VALUES ($1, $2, $3)', [user, f.kind, f.message]);
    return reply.code(204).send();
  });
  // For the owner: what people said, and who agreed to marketing email.
  app.get('/api/admin', { preHandler: admin }, async () => ({
    users: (await db.query('SELECT count(*)::int AS n FROM users'))[0].n,
    feedback: await db.query(
      'SELECT f.id, f.kind, f.message, f.created_at, u.email FROM feedback f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC, f.id DESC LIMIT 200',
    ),
    subscribers: await db.query('SELECT email, name, marketing_at FROM users WHERE marketing ORDER BY marketing_at'),
  }));

  app.get('/api/items', { preHandler: member }, async (request) =>
    (await db.query('SELECT id, data FROM items WHERE user_id = $1', [request.user.id])).map((r) => ({ ...r.data, id: r.id })),
  );
  app.put('/api/items/:id', { preHandler: member }, async (request, reply) => {
    const id = parse(itemId, request.params.id, 'That entry id is not valid.'),
      d = parse(item, request.body, 'That entry is not valid.'),
      user = request.user.id;
    const [{ n, known }] = await db.query('SELECT count(*)::int AS n, coalesce(bool_or(id = $2), false) AS known FROM items WHERE user_id = $1', [user, id]);
    if (!known && n >= MAX_ITEMS) throw fail(409, 'quota_exceeded', 'Storage is full.');
    await db.query(
      `INSERT INTO items (user_id, id, kind, bike, date, data) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, bike = excluded.bike, date = excluded.date, data = excluded.data, updated_at = now()`,
      [user, id, d.kind, d.bike ?? null, d.date ?? null, JSON.stringify(d)],
    );
    return reply.code(204).send();
  });
  app.delete('/api/items/:id', { preHandler: member }, async (request, reply) => {
    const id = parse(itemId, request.params.id, 'That entry id is not valid.');
    await db.query('DELETE FROM items WHERE user_id = $1 AND id = $2', [request.user.id, id]);
    return reply.code(204).send();
  });

  app.post('/api/photos', { ...strict, bodyLimit: 13 * 1024 * 1024, preHandler: member }, async (request) => {
    if (!readPhotos) throw fail(404, 'no_photos', 'Photo reading is not set up.');
    return readPhotos(parse(photos, request.body, 'Send one to four photos.'));
  });
  return app;
}
