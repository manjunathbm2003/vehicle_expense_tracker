import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const LIFE = 60 * 24 * 3600; // sessions last 60 days, in seconds
const sha = (t) => createHash('sha256').update(t).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + (await scrypt(password, salt, 64)).toString('hex');
}
export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scrypt(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

export function sessions(db, secure) {
  const cookie = { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: LIFE };
  return {
    async start(reply, userId) {
      const token = randomBytes(32).toString('base64url');
      await db.query('DELETE FROM sessions WHERE expires_at < now()');
      // Only a hash is stored, so a copy of the database cannot be used to sign in.
      await db.query('INSERT INTO sessions VALUES ($1, $2, $3)', [sha(token), userId, new Date(Date.now() + LIFE * 1000)]);
      reply.setCookie('session', token, cookie);
    },
    async user(request) {
      const token = request.cookies.session;
      if (!token) return null;
      const [user] = await db.query('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()', [
        sha(token),
      ]);
      return user ?? null;
    },
    async end(request, reply) {
      if (request.cookies.session) await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha(request.cookies.session)]);
      reply.clearCookie('session', { path: '/' });
    },
  };
}
