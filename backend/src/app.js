import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import { checkPassword, hashPassword, sessions } from './auth.js';
import { appLogin, device, deviceAddress, feedback, item, itemId, login, photos, settings, unsubscribe } from './schemas.js';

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
  neon = null, // email and password accounts, see neon-auth.js
  passwords = !google, // without neon: passwords kept in our own table
  admins = [],
  contact = '',
  readPhotos = null,
  push = null, // see push.js
  email = false, // whether reminder emails can be sent
  appId = null, // turns on the iPhone and Android app, see ../../mobile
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
  // Inside the phone app the page comes from the phone itself, at these addresses. They may call the API
  // with a token. Cookies are never allowed across, so other sites gain nothing.
  const APPS = ['capacitor://localhost', 'https://localhost'];
  const fromApp = (request) => !!appId && APPS.includes(request.headers.origin);
  if (appId)
    app.addHook('onRequest', async (request, reply) => {
      if (!request.url.startsWith('/api/')) return;
      reply.header('vary', 'Origin');
      if (!fromApp(request)) return;
      reply.header('access-control-allow-origin', request.headers.origin);
      if (request.method === 'OPTIONS')
        return reply
          .header('access-control-allow-methods', 'GET, POST, PUT, DELETE')
          .header('access-control-allow-headers', 'authorization, content-type')
          .header('access-control-max-age', '7200')
          .code(204)
          .send();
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
  const me = (user) => ({ email: user.email, name: user.name, updates: user.marketing, remind: user.remind_email, admin: isAdmin(user), photos: !!readPhotos });

  const signedIn = async (request, reply, user) => {
    const token = await auth.start(reply, user.id);
    return fromApp(request) ? { ...me(user), token } : me(user);
  };

  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/config', async () => ({ google: !!google, passwords: !!neon || passwords, push: push?.key ?? null, email }));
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
      // The phone app signs in through the phone's browser and adds a key of its own.
      if (appId && /^[0-9a-f]{64}$/.test(request.query.app)) reply.setCookie('google_app', request.query.app, { ...kept, maxAge: 600 });
      else if (request.cookies.google_app) reply.clearCookie('google_app', kept);
      return reply.setCookie('google', go.kept, { ...kept, maxAge: 600 }).redirect(go.url);
    });
    // One-time codes that carry a sign-in from the browser back to the app. They live two minutes, in memory.
    const codes = new Map();
    // A page rather than a redirect: some browsers open an app only after a tap.
    const toApp = (reply, query) => {
      const link = `${appId}://login?${query}`;
      return reply
        .type('text/html; charset=utf-8')
        .header('cache-control', 'no-store')
        .send(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Back to the app</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=${link}"><link rel="stylesheet" href="/style.css"></head><body><main class="in"><section><h1>Almost done</h1><p>If the app does not open by itself, tap the button.</p><p><a class="b p" href="${link}">Back to the app</a></p></section></main></body></html>`,
        );
    };
    if (appId)
      app.post('/api/auth/app', strict, async (request, reply) => {
        const { code, key } = parse(appLogin, request.body, 'That sign-in is not valid.'),
          held = codes.get(code);
        codes.delete(code);
        const [user] = held && held.key === key && held.until > Date.now() ? await db.query('SELECT * FROM users WHERE id = $1', [held.id]) : [];
        if (!user) throw fail(403, 'expired', 'That sign-in ran out. Please try again.');
        return signedIn(request, reply, user);
      });
    app.get('/api/auth/google/callback', limit, async (request, reply) => {
      const key = appId && request.cookies.google_app,
        back = (why) => (key ? toApp(reply, 'login=' + why) : reply.redirect('/?login=' + why));
      reply.clearCookie('google', kept);
      if (key) reply.clearCookie('google_app', kept);
      if (request.query.error) return back('cancelled');
      try {
        const who = await google.finish({ code: request.query.code, state: request.query.state, kept: request.cookies.google });
        const id = await googleUser(who);
        if (!id) return back('closed');
        if (key) {
          for (const [c, v] of codes) if (v.until < Date.now()) codes.delete(c);
          const code = randomBytes(32).toString('hex');
          codes.set(code, { id, key, until: Date.now() + 120_000 });
          return toApp(reply, 'code=' + code);
        }
        await auth.start(reply, id);
        return reply.redirect('/');
      } catch (err) {
        request.log.error(err);
        return back('failed');
      }
    });
  }
  async function googleUser({ sub, email, name }) {
    const [known] = await db.query('UPDATE users SET name = $2, last_login_at = now() WHERE google_sub = $1 RETURNING id', [sub, name]);
    if (known) return known.id;
    if (!allowSignup && !(await db.query('SELECT 1 FROM users WHERE email = $1', [email])).length) return null;
    // An older password account with this email was never verified. Google proves who owns it,
    // so the password and any open sessions stop working.
    const [old] = await db.query('SELECT auth_id FROM users WHERE email = $1 AND google_sub IS NULL', [email]);
    const [row] = await db.query(
      `INSERT INTO users (email, google_sub, name) VALUES ($1, $2, $3)
      ON CONFLICT (email) DO UPDATE SET google_sub = excluded.google_sub, name = excluded.name, password = NULL, auth_id = NULL, last_login_at = now()
      WHERE users.google_sub IS NULL RETURNING id`,
      [email, sub, name],
    );
    if (!row) throw new Error('Google sign-in: this email belongs to another Google account');
    await db.query('DELETE FROM sessions WHERE user_id = $1', [row.id]);
    if (old?.auth_id) await neon?.remove(old.auth_id);
    return row.id;
  }

  if (neon) {
    const taken = () => fail(409, 'exists', 'That email already has an account. Sign in the way you did before.');
    // Neon has not checked who owns the address, so it never opens an account that has the same email.
    const neonUser = async ({ id, email }) => {
      const [known] = await db.query('UPDATE users SET last_login_at = now() WHERE auth_id = $1 RETURNING *', [id]);
      if (known) return known;
      if (!allowSignup) throw fail(403, 'closed', 'New accounts are turned off.');
      const [row] = await db.query('INSERT INTO users (email, auth_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *', [email, id]);
      if (!row) throw taken();
      return row;
    };
    app.post('/api/signup', strict, async (request, reply) => {
      if (!allowSignup) throw fail(403, 'closed', 'New accounts are turned off.');
      const who = parse(login, request.body, 'Enter a valid email and a password of at least 10 characters.');
      if ((await db.query('SELECT 1 FROM users WHERE email = $1', [who.email])).length) throw taken();
      const user = await neonUser(await neon.signUp(who));
      return signedIn(request, reply, user);
    });
    app.post('/api/login', strict, async (request, reply) => {
      const user = await neonUser(await neon.signIn(parse(login, request.body, 'Enter your email and password.')));
      return signedIn(request, reply, user);
    });
  } else if (passwords) {
    app.post('/api/signup', strict, async (request, reply) => {
      if (!allowSignup) throw fail(403, 'closed', 'New accounts are turned off.');
      const { email, password } = parse(login, request.body, 'Enter a valid email and a password of at least 10 characters.');
      const hash = await hashPassword(password);
      const [row] = await db.query('INSERT INTO users (email, password) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *', [email, hash]);
      if (!row) throw fail(409, 'exists', 'That email already has an account. Sign in instead.');
      return signedIn(request, reply, row);
    });
    const dummy = await hashPassword(randomBytes(32).toString('hex'));
    app.post('/api/login', strict, async (request, reply) => {
      const { email, password } = parse(login, request.body, 'Enter your email and password.');
      const [row] = await db.query('SELECT * FROM users WHERE email = $1', [email]);
      // The hash is checked either way, so timing does not reveal which emails exist.
      const good = await checkPassword(password, row?.password ?? dummy);
      if (!row?.password || !good) throw fail(403, 'wrong', 'That email and password do not match.');
      await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
      return signedIn(request, reply, row);
    });
  }
  app.post('/api/logout', async (request, reply) => {
    await auth.end(request, reply);
    return reply.code(204).send();
  });
  app.get('/api/me', { preHandler: member }, async (request) => me(request.user));
  app.put('/api/me', { preHandler: member }, async (request) => {
    const { updates, remind } = parse(settings, request.body, 'That setting is not valid.');
    const [row] = await db.query(
      `UPDATE users SET marketing = coalesce($2, marketing), marketing_at = CASE WHEN $2::boolean IS NULL THEN marketing_at ELSE now() END,
      remind_email = coalesce($3, remind_email) WHERE id = $1 RETURNING *`,
      [request.user.id, updates ?? null, remind ?? null],
    );
    return me(row);
  });
  app.delete('/api/me', { preHandler: member }, async (request, reply) => {
    if (request.user.auth_id) await neon?.remove(request.user.auth_id);
    // Sessions, entries and feedback go with it.
    await db.query('DELETE FROM users WHERE id = $1', [request.user.id]);
    reply.clearCookie('session', { path: '/' });
    return reply.code(204).send();
  });

  if (push) {
    app.put('/api/devices', { ...strict, preHandler: member }, async (request, reply) => {
      const { endpoint, keys } = parse(device, request.body, 'This browser cannot get notifications from us.');
      try {
        await push.send({ endpoint, keys }, { title: 'Weekly reminders are on', body: 'You will hear from us only when something is due.', url: '/' });
      } catch (err) {
        request.log.error(err);
        throw fail(424, 'not_sent', 'The notification service did not accept this device. Try again later.');
      }
      await db.query(
        `INSERT INTO devices (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
        ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
        [endpoint, request.user.id, keys.p256dh, keys.auth],
      );
      // Ten devices each is plenty. The oldest make room.
      await db.query(
        'DELETE FROM devices WHERE user_id = $1 AND endpoint NOT IN (SELECT endpoint FROM devices WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10)',
        [request.user.id],
      );
      return reply.code(204).send();
    });
    app.post('/api/devices/remove', { preHandler: member }, async (request, reply) => {
      const { endpoint } = parse(deviceAddress, request.body, 'That device is not valid.');
      await db.query('DELETE FROM devices WHERE endpoint = $1 AND user_id = $2', [endpoint, request.user.id]);
      return reply.code(204).send();
    });
  }
  // The link in reminder emails works without signing in. Opening it only shows a button,
  // because mail scanners open every link. Mail apps with their own unsubscribe button post straight away.
  await app.register(async (web) => {
    web.addContentTypeParser(['application/x-www-form-urlencoded', 'multipart/form-data'], { parseAs: 'string' }, (request, body, done) =>
      done(null, null),
    );
    const page = (reply, body) =>
      reply
        .type('text/html; charset=utf-8')
        .send(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Reminder emails</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><link rel="stylesheet" href="/style.css"></head><body><main class="in"><section><h1>Reminder emails</h1>${body}<p><a href="/">Open the app</a></p></section></main></body></html>`,
        );
    const link = (request) => parse(unsubscribe, request.query, 'This link is not complete. Copy all of it from the email.').u;
    web.get('/api/unsubscribe', strict, async (request, reply) => {
      const u = link(request);
      return page(reply, `<form class="plain" method="post" action="/api/unsubscribe?u=${u}"><p>Stop the weekly reminder emails?</p><div class="row"><button class="b p">Stop the emails</button></div></form>`);
    });
    web.post('/api/unsubscribe', strict, async (request, reply) => {
      await db.query('UPDATE users SET remind_email = false WHERE unsub = $1', [link(request)]);
      return page(reply, '<p>Done. You will not get reminder emails any more. You can turn them on again in the app.</p>');
    });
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
