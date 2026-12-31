import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { openDb } from '../src/db.js';

const db = await openDb();
test.after(() => db.close());
const APP = 'com.test.garage',
  ORIGIN = 'capacitor://localhost',
  who = { email: 'a@example.com', password: 'long enough pw' },
  key = 'a'.repeat(64);
const setup = async (opts) => {
  await db.query('TRUNCATE users CASCADE');
  return buildApp({ db, appId: APP, ...opts });
};
test('the phone app signs in with a token, and only from its own address', async () => {
  const app = await setup();
  const pre = await app.inject({ method: 'OPTIONS', url: '/api/items/x', headers: { origin: ORIGIN } });
  assert.deepEqual([pre.statusCode, pre.headers['access-control-allow-origin']], [204, ORIGIN]);
  assert.equal(pre.headers['access-control-allow-credentials'], undefined);
  const evil = await app.inject({ method: 'OPTIONS', url: '/api/me', headers: { origin: 'https://evil.example' } });
  assert.equal(evil.headers['access-control-allow-origin'], undefined);
  const { token } = (await app.inject({ method: 'POST', url: '/api/signup', payload: who, headers: { origin: ORIGIN } })).json();
  const headers = { origin: ORIGIN, authorization: 'Bearer ' + token };
  const me = await app.inject({ url: '/api/me', headers });
  assert.equal(me.json().email, who.email);
  assert.equal(me.headers['access-control-allow-origin'], ORIGIN);
  // A website never sees the token.
  const web = await app.inject({ method: 'POST', url: '/api/login', payload: who, headers: { origin: 'https://garage.example' } });
  assert.deepEqual([web.statusCode, web.json().token], [200, undefined]);
  await app.inject({ method: 'POST', url: '/api/logout', payload: {}, headers });
  assert.equal((await app.inject({ url: '/api/me', headers })).statusCode, 401);
});
test('without APP_ID nothing is open to the app', async () => {
  const app = await setup({ appId: null });
  const r = await app.inject({ method: 'POST', url: '/api/signup', payload: who, headers: { origin: ORIGIN } });
  assert.deepEqual([r.headers['access-control-allow-origin'], r.json().token], [undefined, undefined]);
});
test('google sign in returns to the app with a code that works once and only with its key', async () => {
  let ok = true;
  const google = {
    begin: () => ({ url: 'https://accounts.example/', kept: 'k' }),
    finish: async () => {
      if (!ok) throw new Error('no');
      return { sub: 'g1', email: 'a@example.com', name: 'A' };
    },
  };
  const app = await setup({ google });
  const go = async (query) => {
    const a = await app.inject('/api/auth/google' + query),
      cookies = Object.fromEntries(a.cookies.map((c) => [c.name, c.value]));
    return app.inject({ url: '/api/auth/google/callback?code=c&state=s', cookies });
  };
  const swap = (payload) => app.inject({ method: 'POST', url: '/api/auth/app', payload, headers: { origin: ORIGIN } });
  const code = async () => {
    const r = await go('?app=' + key);
    assert.equal(r.cookies.find((c) => c.name === 'session'), undefined);
    return r.body.match(/com\.test\.garage:\/\/login\?code=([0-9a-f]{64})/)[1];
  };
  const one = await code();
  const { token } = (await swap({ code: one, key })).json();
  assert.equal((await app.inject({ url: '/api/me', headers: { authorization: 'Bearer ' + token } })).json().email, 'a@example.com');
  assert.equal((await swap({ code: one, key })).statusCode, 403);
  const two = await code();
  assert.equal((await swap({ code: two, key: 'b'.repeat(64) })).statusCode, 403);
  assert.equal((await swap({ code: two, key })).statusCode, 403, 'a wrong key uses the code up');
  // The website still gets its cookie, also when the key is nonsense.
  assert.equal((await go('')).headers.location, '/');
  assert.equal((await go('?app="><script>')).headers.location, '/');
  ok = false;
  assert.match((await go('?app=' + key)).body, /com\.test\.garage:\/\/login\?login=failed/);
});
