import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { openDb } from './db.js';
import { googleLogin } from './google.js';
import { photoReader } from './photos.js';

const env = process.env;
const live = env.NODE_ENV === 'production';
const port = Number(env.PORT) || 3000;
// The embedded database lives on this disk, which most hosts wipe on every restart.
if (live && !env.DATABASE_URL) throw new Error('Set DATABASE_URL to a Postgres database.');
const db = await openDb({ url: env.DATABASE_URL, dir: fileURLToPath(new URL('../data/pg', import.meta.url)) });
const google = googleLogin({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  baseUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`,
});
const app = await buildApp({
  db,
  google,
  // Email and password is only for trying the app on your own computer.
  passwords: !google && !live,
  admins: (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  contact: env.CONTACT_EMAIL,
  readPhotos: photoReader({ apiKey: env.ANTHROPIC_API_KEY, model: env.CLAUDE_MODEL || undefined }),
  secure: live,
  allowSignup: env.ALLOW_SIGNUP !== 'false',
  trustProxy: env.TRUST_PROXY === 'true',
  logger: true,
});
if (!google) app.log.warn('Google sign-in is off. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
await app.listen({ port, host: env.HOST || (live ? '0.0.0.0' : '127.0.0.1') });
for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
