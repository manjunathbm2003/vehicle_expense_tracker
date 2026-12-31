// "Continue with Google": the OpenID Connect code flow, run entirely on the server.
import { createHash, randomBytes } from 'node:crypto';

const rnd = () => randomBytes(32).toString('base64url');

export function googleLogin({ clientId, clientSecret, baseUrl, fetch = globalThis.fetch }) {
  if (!clientId || !clientSecret) return null;
  const redirect = new URL('/api/auth/google/callback', baseUrl).href;
  return {
    /** Where to send the browser, and the secrets to keep in its cookie until it returns. */
    begin() {
      const state = rnd(),
        nonce = rnd(),
        verifier = rnd();
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return { url: url.href, kept: [state, nonce, verifier].join('.') };
    },
    async finish({ code, state, kept }) {
      const [wantState, nonce, verifier] = (kept || '').split('.');
      if (!code || !verifier || state !== wantState) throw new Error('Google sign-in: state mismatch');
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirect,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.id_token) throw new Error('Google sign-in: ' + (body.error || res.status));
      // The token came straight from Google over TLS, so its signature needs no separate check (OpenID Connect Core 3.1.3.7).
      const t = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url'));
      const ok =
        ['https://accounts.google.com', 'accounts.google.com'].includes(t.iss) &&
        t.aud === clientId &&
        t.exp * 1000 > Date.now() &&
        t.nonce === nonce;
      if (!ok || !t.sub || !t.email || t.email_verified !== true) throw new Error('Google sign-in: token refused');
      return { sub: t.sub, email: t.email.toLowerCase(), name: t.name?.slice(0, 200) || null };
    },
  };
}
