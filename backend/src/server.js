import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { openDb } from './db.js';
import { googleLogin } from './google.js';
import { mailer } from './mail.js';
import { neonAuth } from './neon-auth.js';
import { photoReader } from './photos.js';
import { openPush } from './push.js';
import { reminders } from './reminders.js';

const env = process.env;
const live = env.NODE_ENV === 'production';
const port = Number(env.PORT) || 3000;
// The embedded database lives on this disk, which most hosts wipe on every restart.
if (live && !env.DATABASE_URL) throw new Error('Set DATABASE_URL to a Postgres database.');
const db = await openDb({ url: env.DATABASE_URL, dir: fileURLToPath(new URL('../data/pg', import.meta.url)) });
const baseUrl = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).replace(/\/+$/, '');
const mail = mailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
// Push services want a way to reach whoever runs the server.
const subject = baseUrl.startsWith('https:') ? baseUrl : `mailto:${env.CONTACT_EMAIL || 'owner@example.com'}`;
const push = await openPush({ db, subject });
const google = googleLogin({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  baseUrl,
});
// Neon Auth keeps its accounts in the same database, so it needs both.
const neon = neonAuth({ url: env.DATABASE_URL && env.NEON_AUTH_BASE_URL, origin: new URL(baseUrl).origin, db });
// Also the app's own link type (com.you.garage://), so it must be a plain reverse domain name.
if (env.APP_ID && !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(env.APP_ID)) throw new Error('APP_ID must look like com.yourname.garage.');
const app = await buildApp({
  appId: env.APP_ID || null,
  db,
  google,
  neon,
  // Without Neon Auth, email and password is only for trying the app on your own computer.
  passwords: !google && !live,
  admins: (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  contact: env.CONTACT_EMAIL,
  readPhotos: photoReader({ apiKey: env.ANTHROPIC_API_KEY, model: env.CLAUDE_MODEL || undefined }),
  push,
  email: !!mail,
  secure: live,
  allowSignup: env.ALLOW_SIGNUP !== 'false',
  trustProxy: env.TRUST_PROXY === 'true',
  logger: true,
});
if (!google) app.log.warn('Google sign-in is off. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
await app.listen({ port, host: env.HOST || (live ? '0.0.0.0' : '127.0.0.1') });
// Weekly reminders: checked soon after every start and then hourly. Each person hears from us at most once a week.
const remind = reminders({ db, push, mail, baseUrl, timeZone: env.REMINDER_TIME_ZONE || undefined, log: app.log });
const check = () =>
  remind().then(
    (n) => n && app.log.info(`Weekly reminder sent to ${n}`),
    (e) => app.log.error(e, 'The reminder check failed'),
  );
setTimeout(check, 5_000).unref();
setInterval(check, 3600e3).unref();
for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
