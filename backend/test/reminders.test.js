import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { mailer } from '../src/mail.js';
import { openPush, pushAddress } from '../src/push.js';
import { clock, reminders } from '../src/reminders.js';

const db = await openDb();
test.after(() => db.close());
const DAY = 864e5,
  noon = new Date('2026-12-31T06:30:00Z'); // 12:00 in India
const later = (days) => new Date(+noon + days * DAY);
const device = (n) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
async function setup() {
  await db.query('TRUNCATE users CASCADE');
  const out = { push: [], mail: [], fail: null };
  const push = {
    key: 'k',
    send: async (sub, m) => {
      if (out.fail) throw out.fail;
      out.push.push({ to: sub.endpoint, ...m });
    },
  };
  const mail = async (m) => {
    if (out.fail) throw out.fail;
    out.mail.push(m);
  };
  const app = await buildApp({ db, push, email: true });
  const as = async (email) => {
    const r = await app.inject({ method: 'POST', url: '/api/signup', payload: { email, password: 'long enough pw' } });
    const cookies = { session: r.cookies[0].value };
    return (method, url, payload) => app.inject({ method, url, payload, cookies });
  };
  const log = { error() {} };
  return { app, as, out, run: reminders({ db, push, mail, baseUrl: 'https://garage.example', log }) };
}
async function garage(call, last) {
  await call('PUT', '/api/items/v', { kind: 'bike', type: 'bike', name: 'Duke <390>', odo: 5000, odoDate: '2026-12-30', monthly: 300 });
  await call('PUT', '/api/items/t', { kind: 'task', bike: 'v', name: 'Insurance renewal', every: 12, unit: 'months', baseDate: last });
}
test('reminds once a week by notification and email, only while something is due', async () => {
  const { as, out, run } = await setup(),
    a = await as('a@example.com');
  await garage(a, '2025-12-01');
  assert.equal(await run(noon), 0, 'nobody asked yet');
  assert.equal((await a('PUT', '/api/me', { remind: true })).json().remind, true);
  assert.equal((await a('PUT', '/api/devices', device(1))).statusCode, 204);
  assert.match(out.push.shift().title, /are on/);
  assert.equal(await run(new Date('2026-12-30T20:00:00Z')), 0, 'not at night');
  assert.equal(await run(noon), 1);
  assert.deepEqual(out.push[0], {
    to: device(1).endpoint,
    title: '1 job is overdue',
    body: 'Duke <390>: Insurance renewal, 30 days over',
    url: '/',
  });
  assert.equal(out.mail[0].to, 'a@example.com');
  assert.equal(out.mail[0].subject, '1 job is overdue: Duke <390>');
  assert.ok(!out.mail[0].html.includes('<390>'));
  assert.equal(await run(later(6)), 0, 'not twice in a week');
  assert.equal(await run(later(7)), 1);
  await a('PUT', '/api/items/s', { kind: 'svc', bike: 'v', date: '2026-12-31', km: null, title: 'Insurance', cost: 1, cat: 'Other', tasks: ['t'], shop: '', note: '' });
  assert.equal(await run(later(14)), 0, 'done');
  assert.equal(out.mail.length, 2);
});
test('two checks at the same time send one reminder', async () => {
  const { as, out, run } = await setup(),
    a = await as('a@example.com');
  await garage(a, '2025-12-01');
  await a('PUT', '/api/me', { remind: true });
  await Promise.all([run(noon), run(noon)]);
  assert.equal(out.mail.length, 1);
});
test('tries again after a failure, and forgets devices that are gone', async () => {
  const { as, out, run } = await setup(),
    a = await as('a@example.com');
  await garage(a, '2025-12-01');
  await a('PUT', '/api/devices', device(1));
  out.fail = new Error('down');
  assert.equal((await a('PUT', '/api/devices', device(2))).statusCode, 424);
  assert.equal(await run(noon), 0);
  out.fail = null;
  assert.equal(await run(noon), 1);
  out.fail = Object.assign(new Error('gone'), { statusCode: 410 });
  await run(later(8));
  assert.equal((await db.query('SELECT 1 FROM devices')).length, 0);
});
test('settings do not disturb each other, and devices belong to one person', async () => {
  const { as } = await setup(),
    a = await as('a@example.com'),
    b = await as('b@example.com');
  await a('PUT', '/api/me', { updates: false });
  const me = (await a('PUT', '/api/me', { remind: true })).json();
  assert.deepEqual([me.updates, me.remind], [false, true]);
  assert.equal((await a('PUT', '/api/me', {})).statusCode, 400);
  await a('PUT', '/api/devices', device(1));
  await b('POST', '/api/devices/remove', { endpoint: device(1).endpoint });
  assert.equal((await db.query('SELECT 1 FROM devices')).length, 1);
  await a('POST', '/api/devices/remove', { endpoint: device(1).endpoint });
  assert.equal((await db.query('SELECT 1 FROM devices')).length, 0);
});
test('the unsubscribe link asks first, then stops the emails', async () => {
  const { app, as, out, run } = await setup(),
    a = await as('a@example.com');
  await garage(a, '2025-12-01');
  await a('PUT', '/api/me', { remind: true });
  await run(noon);
  const url = out.mail[0].unsubscribe.replace('https://garage.example', '');
  assert.equal((await app.inject(url)).statusCode, 200);
  assert.equal((await a('GET', '/api/me')).json().remind, true);
  const post = { method: 'POST', payload: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } };
  assert.equal((await app.inject({ ...post, url })).statusCode, 200);
  assert.equal((await a('GET', '/api/me')).json().remind, false);
  assert.equal((await app.inject({ ...post, url: '/api/unsubscribe?u=1' })).statusCode, 400);
});
test('only real push services are contacted', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x', 'https://wns2-pn1p.notify.windows.com/x'])
    assert.ok(pushAddress(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8080/x', 'nope'])
    assert.ok(!pushAddress(bad), bad);
  const one = await openPush({ db, subject: 'https://garage.example' });
  assert.equal((await openPush({ db, subject: 'https://garage.example' })).key, one.key, 'the key survives a restart');
});
test('clock and mailer', async () => {
  assert.deepEqual(clock(new Date('2026-12-31T19:00:00Z'), 'Asia/Kolkata'), { date: '2027-01-01', hour: 0 });
  assert.equal(mailer({ apiKey: '', from: 'x' }), null);
  let sent;
  const send = mailer({ apiKey: 'k', from: 'g@example.com', fetch: async (u, o) => ((sent = JSON.parse(o.body)), new Response('{}')) });
  await send({ to: 'a@example.com', subject: 's', text: 't', html: 'h', unsubscribe: 'https://x.example' });
  assert.deepEqual(sent.to, ['a@example.com']);
  await assert.rejects(mailer({ apiKey: 'k', from: 'g', fetch: async () => new Response('no', { status: 422 }) })({}), /422/);
});
