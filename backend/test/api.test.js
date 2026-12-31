import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { googleLogin } from '../src/google.js';
import { neonAuth } from '../src/neon-auth.js';

const fill = { kind: 'fuel', bike: 'b1', date: '2026-12-31', km: null, amt: 510, l: 4.64, full: false, missed: false };
// One database for the whole file, because starting it is slow. Every setup() empties it first.
const db = await openDb();
test.after(() => db.close());
async function setup(opts = {}) {
  await db.query('TRUNCATE users CASCADE');
  const app = await buildApp({ db, ...opts });
  const as = async (email) => {
    const r = await app.inject({ method: 'POST', url: '/api/signup', payload: { email, password: 'long enough pw' } });
    const cookies = { session: r.cookies[0].value };
    return (method, url, payload) => app.inject({ method, url, payload, cookies });
  };
  return { app, as };
}
test('needs sign in, and rejects a wrong password', async () => {
  const { app, as } = await setup();
  await as('a@example.com');
  assert.equal((await app.inject('/api/items')).statusCode, 401);
  const bad = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'a@example.com', password: 'wrong password' } });
  assert.equal(bad.statusCode, 403);
  assert.equal(bad.cookies.length, 0);
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'A@example.com', password: 'long enough pw' } })).statusCode,
    200,
  );
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/signup', payload: { email: 'a@example.com', password: 'long enough pw' } })).statusCode,
    409,
  );
});
test('saves, updates and deletes, and keeps riders apart', async () => {
  const { as } = await setup(),
    a = await as('a@example.com'),
    b = await as('b@example.com');
  assert.equal((await a('PUT', '/api/items/f1', fill)).statusCode, 204);
  assert.equal((await a('PUT', '/api/items/f1', { ...fill, amt: 600 })).statusCode, 204);
  assert.deepEqual((await a('GET', '/api/items')).json(), [{ ...fill, amt: 600, id: 'f1' }]);
  assert.deepEqual((await b('GET', '/api/items')).json(), []);
  await b('DELETE', '/api/items/f1');
  assert.equal((await a('GET', '/api/items')).json().length, 1);
  await a('DELETE', '/api/items/f1');
  assert.equal((await a('GET', '/api/items')).json().length, 0);
});
test('refuses bad entries', async () => {
  const { as } = await setup(),
    a = await as('a@example.com');
  for (const bad of [
    { ...fill, amt: -5 },
    { ...fill, date: 'today' },
    { ...fill, kind: 'nope' },
    { ...fill, l: 'x' },
  ])
    assert.equal((await a('PUT', '/api/items/x', bad)).statusCode, 400);
});
test('sign out ends the session', async () => {
  const { as } = await setup(),
    a = await as('a@example.com');
  await a('POST', '/api/logout', {});
  assert.equal((await a('GET', '/api/items')).statusCode, 401);
});
test('photo reading', async () => {
  const off = await (await setup()).as('a@example.com');
  assert.equal((await off('POST', '/api/photos', { jobs: [], images: ['AAAA'] })).statusCode, 404);
  const on = await (await setup({ readPhotos: async ({ images }) => ({ type: 'petrol', amount: images.length }) })).as('a@example.com');
  assert.equal((await on('GET', '/api/me')).json().photos, true);
  assert.equal((await on('POST', '/api/photos', { jobs: [], images: ['AAAA'] })).json().amount, 1);
  assert.equal((await on('POST', '/api/photos', { jobs: [], images: [] })).statusCode, 400);
});
test('sign in is rate limited, and server files are not served', async () => {
  const { app } = await setup();
  let r;
  for (let i = 0; i < 11; i++)
    r = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'z@example.com', password: 'wrong password' } });
  assert.equal(r.statusCode, 429);
  assert.equal((await app.inject('/')).statusCode, 200);
  assert.equal((await app.inject('/..%2fbackend/package.json')).statusCode >= 400, true);
});

/* A stand-in for Google: answers the token request for whoever `who` is. */
function fakeGoogle(claims = {}) {
  const g = { who: { sub: 'g1', email: 'Rider@example.com', email_verified: true, name: 'Rider' } };
  g.login = googleLogin({
    clientId: 'cid',
    clientSecret: 'shh',
    baseUrl: 'https://bike.example',
    fetch: async (url, { body }) => {
      assert.equal(body.get('redirect_uri'), 'https://bike.example/api/auth/google/callback');
      const t = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, nonce: g.nonce, ...g.who, ...claims };
      return Response.json({ id_token: 'x.' + Buffer.from(JSON.stringify(t)).toString('base64url') + '.x' });
    },
  });
  g.signIn = async (app, change = {}) => {
    const go = await app.inject('/api/auth/google'),
      q = new URL(go.headers.location).searchParams;
    g.nonce = q.get('nonce');
    const r = await app.inject({
      url: '/api/auth/google/callback?code=c&state=' + (change.state ?? q.get('state')),
      cookies: { google: change.cookie ?? go.cookies[0].value },
    });
    const cookies = { session: r.cookies.find((c) => c.name === 'session')?.value ?? '' };
    return { to: r.headers.location, call: (method, url, payload) => app.inject({ method, url, payload, cookies }) };
  };
  return g;
}
test('google sign in makes one account and turns passwords off', async () => {
  const g = fakeGoogle(),
    { app } = await setup({ google: g.login });
  const a = await g.signIn(app);
  assert.equal(a.to, '/');
  assert.deepEqual((await a.call('GET', '/api/me')).json(), { email: 'rider@example.com', name: 'Rider', updates: null, remind: false, admin: false, photos: false });
  await a.call('PUT', '/api/items/f1', fill);
  assert.equal((await (await g.signIn(app)).call('GET', '/api/items')).json().length, 1);
  assert.equal((await app.inject({ method: 'POST', url: '/api/signup', payload: {} })).statusCode, 404);
});
test('google sign in refuses forged and unverified answers', async () => {
  const g = fakeGoogle(),
    { app } = await setup({ google: g.login });
  assert.equal((await g.signIn(app, { state: 'other' })).to, '/?login=failed');
  assert.equal((await g.signIn(app, { cookie: '' })).to, '/?login=failed');
  for (const bad of [{ aud: 'x' }, { iss: 'https://evil.example' }, { exp: 1 }, { nonce: 'x' }, { email_verified: false }]) {
    const f = fakeGoogle(bad),
      s = await setup({ google: f.login });
    assert.equal((await f.signIn(s.app)).to, '/?login=failed', JSON.stringify(bad));
  }
});
test('google takes over an unverified password account, and closed sign-up holds', async () => {
  const g = fakeGoogle(),
    { app, as } = await setup({ google: g.login, passwords: true });
  const old = await as('rider@example.com');
  await old('PUT', '/api/items/f1', fill);
  const a = await g.signIn(app);
  assert.equal((await a.call('GET', '/api/items')).json().length, 1);
  assert.equal((await old('GET', '/api/me')).statusCode, 401);
  const pw = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'rider@example.com', password: 'long enough pw' } });
  assert.equal(pw.statusCode, 403);
  const c = fakeGoogle(),
    closed = await setup({ google: c.login, allowSignup: false });
  assert.equal((await c.signIn(closed.app)).to, '/?login=closed');
});
test('feedback, marketing consent and the owner view', async () => {
  const g = fakeGoogle(),
    { app, as } = await setup({ google: g.login, passwords: true, admins: ['owner@example.com'] });
  const a = await g.signIn(app);
  assert.equal((await a.call('POST', '/api/feedback', { kind: 'idea', message: '  ' })).statusCode, 400);
  assert.equal((await a.call('POST', '/api/feedback', { kind: 'idea', message: ' Add cars ' })).statusCode, 204);
  assert.equal((await a.call('GET', '/api/admin')).statusCode, 403);
  // Typing the owner's email into a password account does not make an owner.
  assert.equal((await (await as('owner@example.com'))('GET', '/api/admin')).statusCode, 403);
  g.who = { sub: 'g2', email: 'owner@example.com', email_verified: true };
  const o = await g.signIn(app);
  let d = (await o.call('GET', '/api/admin')).json();
  assert.equal(d.users, 2);
  assert.equal(d.feedback[0].message, 'Add cars');
  assert.equal(d.subscribers.length, 0);
  assert.equal((await a.call('PUT', '/api/me', { updates: true })).json().updates, true);
  d = (await o.call('GET', '/api/admin')).json();
  assert.equal(d.subscribers[0].email, 'rider@example.com');
  await a.call('PUT', '/api/me', { updates: false });
  assert.equal((await o.call('GET', '/api/admin')).json().subscribers.length, 0);
  // Deleting the account takes everything with it.
  assert.equal((await a.call('DELETE', '/api/me')).statusCode, 204);
  assert.equal((await a.call('GET', '/api/me')).statusCode, 401);
  assert.equal((await o.call('GET', '/api/admin')).json().feedback.length, 0);
});
test('privacy page shows the contact address', async () => {
  const { app } = await setup({ contact: 'hi@bike.example' });
  assert.match((await app.inject('/privacy')).body, /hi@bike\.example/);
});

/* A stand-in for Neon Auth. */
function fakeNeon() {
  const people = new Map();
  const no = (statusCode, code) => Object.assign(new Error(code), { statusCode, code });
  return {
    people,
    signUp: async ({ email, password }) => {
      if (people.has(email)) throw no(409, 'exists');
      people.set(email, { id: crypto.randomUUID(), email, password });
      return people.get(email);
    },
    signIn: async ({ email, password }) => {
      if (people.get(email)?.password !== password) throw no(403, 'wrong');
      return people.get(email);
    },
    remove: async (id) => people.forEach((p, k) => p.id === id && people.delete(k)),
  };
}
const pw = 'long enough pw';
const post = (app, url, email, password = pw) => app.inject({ method: 'POST', url, payload: { email, password } });
test('Neon Auth: sign up, sign in, and delete the account', async () => {
  const neon = fakeNeon(),
    { app } = await setup({ neon, google: fakeGoogle().login });
  assert.equal((await app.inject('/api/config')).json().passwords, true);
  const up = await post(app, '/api/signup', 'New@example.com');
  assert.equal(up.statusCode, 200);
  assert.equal(up.json().email, 'new@example.com');
  assert.equal((await post(app, '/api/signup', 'new@example.com')).statusCode, 409);
  assert.equal((await post(app, '/api/login', 'new@example.com', 'wrong password')).statusCode, 403);
  const cookies = { session: (await post(app, '/api/login', 'new@example.com')).cookies[0].value };
  assert.equal((await app.inject({ url: '/api/me', cookies })).json().email, 'new@example.com');
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/me', cookies })).statusCode, 204);
  assert.equal(neon.people.size, 0);
  assert.equal((await post(app, '/api/login', 'new@example.com')).statusCode, 403);
});
test('Neon Auth: an unchecked email never opens a Google account or the owner pages', async () => {
  const neon = fakeNeon(),
    g = fakeGoogle(),
    { app } = await setup({ neon, google: g.login, admins: ['rider@example.com'] });
  // Someone takes the address first. They are not the owner, and lose it when the real person arrives.
  const first = await post(app, '/api/signup', 'rider@example.com');
  assert.equal(first.json().admin, false);
  assert.equal((await (await g.signIn(app)).call('GET', '/api/me')).json().admin, true);
  assert.equal(neon.people.size, 0);
  assert.equal((await app.inject({ url: '/api/me', cookies: { session: first.cookies[0].value } })).statusCode, 401);
  assert.equal((await post(app, '/api/signup', 'rider@example.com')).statusCode, 409);
  // Even an account made directly at Neon does not get in.
  await neon.signUp({ email: 'rider@example.com', password: pw });
  assert.equal((await post(app, '/api/login', 'rider@example.com')).statusCode, 409);
});
test('Neon Auth: closed sign-up stays closed', async () => {
  const neon = fakeNeon(),
    { app } = await setup({ neon, allowSignup: false });
  await neon.signUp({ email: 'x@example.com', password: pw });
  assert.equal((await post(app, '/api/signup', 'y@example.com')).statusCode, 403);
  assert.equal((await post(app, '/api/login', 'x@example.com')).statusCode, 403);
});
test('Neon Auth: its refusals become clear answers', async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const neon = neonAuth({ url: 'https://auth.example/db/auth', origin: 'http://localhost:3000' });
  const who = { email: 'a@example.com', password: pw };
  // Status and code as Neon sends them, then what the app should say.
  for (const [call, status, code, want] of [
    ['signIn', 401, 'INVALID_EMAIL_OR_PASSWORD', 403],
    ['signUp', 422, 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', 409],
    ['signUp', 400, 'PASSWORD_TOO_LONG', 400],
    ['signIn', 403, 'EMAIL_NOT_VERIFIED', 403],
  ]) {
    globalThis.fetch = async () => Response.json({ code, message: code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' ? 'User already exists. Use another email.' : code }, { status });
    await assert.rejects(neon[call](who), (e) => e.statusCode === want, code);
  }
  // No session yet, because the address has to be confirmed first.
  globalThis.fetch = async () => Response.json({ token: null, user: { id: 'u1', email: who.email } });
  await assert.rejects(neon.signUp(who), { statusCode: 403 });
});
