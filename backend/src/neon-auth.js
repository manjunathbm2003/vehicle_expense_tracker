// Email and password accounts, kept by Neon's managed Better Auth in the neon_auth tables.
// It only checks who someone is. The app then starts its own session, as it does after Google.
import { randomBytes } from 'node:crypto';
import { createAuthServer } from '@neon/auth/server';

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });

export function neonAuth({ url, origin, db }) {
  if (!url) return null;
  // A fresh client with its own cookies for every call, so one person's session never reaches another.
  const client = () => {
    const jar = new Map();
    return createAuthServer({
      baseUrl: url,
      cookieSecret: randomBytes(32).toString('hex'), // the cookies never leave this call
      context: () => ({
        getCookies: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        setCookie: (name, value) => void jar.set(name, value),
        getHeader: () => null,
        getOrigin: () => origin,
        getFramework: () => 'fastify',
      }),
    });
  };
  const check = ({ data, error }) => {
    if (error) {
      const { code } = error; // the SDK's own names, not Better Auth's
      // For a taken email the SDK reports only validation_failed and Better Auth's sentence.
      if (code === 'user_already_exists' || code === 'email_exists' || (error.status === 422 && /already exists/i.test(error.message))) throw fail(409, 'exists', 'That email already has an account. Sign in instead.');
      if (code === 'invalid_credentials') throw fail(403, 'wrong', 'That email and password do not match.');
      if (code === 'email_not_confirmed') throw fail(403, 'unverified', 'Confirm your email address first.');
      if (code === 'weak_password') throw fail(400, 'invalid_argument', 'Choose a password of 10 to 128 characters.');
      if (error.status === 429) throw fail(429, 'rate_limited', 'Too many tries.');
      throw new Error(`Neon Auth: ${error.status} ${code} ${error.message}`);
    }
    // There is no token when Neon is set to confirm the address first.
    if (!data?.token) throw fail(403, 'unverified', 'Confirm your email address first.');
    return { id: data.user.id, email: data.user.email.toLowerCase() };
  };
  return {
    signUp: async ({ email, password }) => check(await client().signUp.email({ email, password, name: email.split('@')[0] })),
    signIn: async ({ email, password }) => check(await client().signIn.email({ email, password })),
    // Its Neon sessions and password go with it.
    remove: (id) => db.query('DELETE FROM neon_auth."user" WHERE id = $1', [id]),
  };
}
