import { iso, today, dt, days, addTo, mileage, readings, rate, kmOn, dateAt, expandOdo, jobs, leftText } from './calc.js';
import { parseQuick, matchTasks } from './quick.js';
import { openStore, inClaude } from './store.js';
import { canPush, onIphone, blocked, subscription, subscribe } from './push.js';
import { native, SERVER, onBack } from './native.js';
import { TYPES, MODELS, START } from './vehicles.js';

/* ---------- state ---------- */
const $ = (i) => document.getElementById(i),
  esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const nf = (n, d = 0) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }),
  rs = (n) => '₹' + nf(n);
const fd = (s) =>
  dt(s).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: s.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric',
  });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let all = new Map(),
  ready = false,
  cur = null,
  photos = false,
  open = null,
  note = '',
  login = false,
  adminData = null,
  pushOn = false,
  store;
try {
  cur = localStorage.getItem('bike');
} catch {}
const bikes = () => [...all.values()].filter((x) => x.kind === 'bike').sort((a, b) => a.name.localeCompare(b.name));
const bike = () => (all.get(cur)?.kind === 'bike' ? all.get(cur) : bikes()[0]);
/* Vehicles saved before cars were supported have no type. */
const typeOf = (b) => (b?.type === 'car' ? 'car' : 'bike');
const word = () => typeOf(bike());
/* Runs a calculation for another vehicle than the open one. */
const forVehicle = (id, fn) => {
  const was = cur;
  cur = id;
  try {
    return fn();
  } finally {
    cur = was;
  }
};
const mine = (k) => {
  const b = bike();
  return [...all.values()].filter((x) => x.bike === b?.id && (!k || x.kind === k));
};
const newest = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.km || 0) - (a.km || 0));
const lastOdo = () => Math.max(...readings(bike(), mine()).map((r) => r.km));
const perDay = () => rate(readings(bike(), mine()), today(), bike().monthly);
const kmFor = (date) => kmOn(date, readings(bike(), mine()), perDay());
/* Today's odometer: the last reading, moved on by the usual km per day. */
const odoNow = () => Math.max(lastOdo(), kmFor(today()));
async function put(id, data) {
  const { id: _, ...d } = data;
  await store.save(id, d);
}
async function putAll(list) {
  for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(([id, d]) => put(id, d)));
}
async function del(id) {
  await store.remove(id);
}
const why = (e) =>
  e?.code === 'quota_exceeded' ? 'Storage is full. Delete old entries first.' : 'That did not save. Check your connection and try again.';
let tt;
function toast(m, ...acts) {
  const t = $('toast');
  t.textContent = '';
  const s = document.createElement('span');
  s.textContent = m;
  t.append(s);
  for (const [l, fn] of acts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = l;
    b.onclick = async () => {
      t.hidden = true;
      try {
        await fn();
      } catch (e) {
        toast(why(e));
      }
    };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(tt);
  tt = setTimeout(() => (t.hidden = true), 9000);
}

const CATS = ['Service', 'Parts and tyres', 'Washing', 'Mods', 'Insurance and papers', 'Other'];
const catOf = (s) =>
  /wash$/i.test(s)
    ? 'Washing'
    : /insur|pollution|puc/i.test(s)
      ? 'Insurance and papers'
      : /tyre|pad|filter|plug/i.test(s)
        ? 'Parts and tyres'
        : 'Service';
/* What a general service covers: the same jobs as last time, or the usual ones. */
function serviceJobs(id) {
  const last = mine('svc')
    .sort(newest)
    .find((s) => (s.tasks || []).includes(id) && s.tasks.length > 1);
  const ok = new Set(mine('task').map((t) => t.id));
  return last
    ? last.tasks.filter((t) => ok.has(t))
    : mine('task')
        .filter((t) => t.id === id || (!t.once && /oil|pads|tyre|chain/i.test(t.name)))
        .map((t) => t.id);
}
const lastFuel = () => mine('fuel').sort((a, b) => newest(a, b) || (b.at || 0) - (a.at || 0))[0];
const lastPrice = () => {
  const f = lastFuel();
  return f ? +(f.amt / f.l).toFixed(2) : '';
};
/* The amounts this rider usually buys, most used first. */
function amounts() {
  const c = {};
  mine('fuel')
    .sort(newest)
    .slice(0, 20)
    .forEach((f) => {
      const a = Math.round(f.amt / 10) * 10;
      c[a] = (c[a] || 0) + 1;
    });
  const l = Object.entries(c)
    .sort((a, b) => b[1] - a[1])
    .map((x) => +x[0]);
  return [...new Set([...l, ...(word() === 'car' ? [1000, 2000] : [200, 500])])]
    .filter((a) => a > 0)
    .slice(0, 3)
    .sort((a, b) => a - b);
}

/* ---------- views ---------- */
/* Side views, drawn in the text colour. */
const ART = {
  bike: '<svg class="art" viewBox="0 0 200 112" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><g stroke-width="6"><circle cx="40" cy="80" r="26"/><circle cx="160" cy="80" r="26"/></g><path stroke-width="5" d="M160 80 137 30M137 30l-13-8M40 80l50-6"/><path stroke-width="6" d="M108 88H78L52 74"/><path stroke-width="4" d="M136 62c8-14 28-18 42-8"/></g><g fill="currentColor"><circle cx="40" cy="80" r="6"/><circle cx="160" cy="80" r="6"/><path d="M82 57h38l8 18-11 14H88l-9-14z"/><path d="M90 45c4-17 28-20 43-8l-7 17H92z"/><path d="M88 43 66 41 30 31l7 12 27 10 25 2z"/><path d="m140 29 13 4-2 13-10-3z"/></g></svg>',
  car: '<svg class="art" viewBox="0 0 200 112" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M9 80c-2-16 4-24 25-28l23-19c5-4 11-6 19-6h36c9 0 15 2 21 7l20 17c23 2 36 8 38 20v11h-12a21 21 0 0 0-42 0H65a21 21 0 0 0-42 0H11zM52 51h36V35H76c-5 0-8 1-11 3zm43 0h43l-13-11c-4-3-8-5-14-5H95z"/><g fill="none" stroke="currentColor" stroke-width="6"><circle cx="44" cy="83" r="13"/><circle cx="158" cy="83" r="13"/></g></svg>',
};
/* Digits on drums, like a mechanical odometer. Leading zeros are dimmed. */
const drums = (n) => {
  const t = String(Math.round(n)),
    pad = Math.max(0, 6 - t.length);
  return '0'.repeat(pad).concat(t).replace(/./g, (d, i) => `<span${i < pad ? ' class="z"' : ''}>${d}</span>`);
};
const tasks = () => jobs(bike(), mine(), today());
/* The open tab of a vehicle's logbook, or null on the start page with all vehicles. */
function page() {
  const at = location.hash.slice(1);
  if (at === 'feedback') return store.sendFeedback ? at : null;
  return bike() && Object.hasOwn(V, at) ? at : null;
}
function head() {
  const b = page() ? bike() : null;
  $('kind').hidden = $('nav').hidden = $('pick').hidden = $('stone').hidden = $('home').hidden = !b;
  const bs = bikes(),
    pk = $('pick');
  if (!b) {
    $('title').textContent = bs.length ? 'Your garage' : 'Vehicle expense tracker';
    $('figs').innerHTML = `<p style="margin-top:12px">${bs.length ? 'Choose one to open its logbook.' : 'Real km per litre, service history and what your vehicles need next.'}</p>`;
    return;
  }
  pk.innerHTML =
    bs.map((x) => `<option value="${esc(x.id)}"${x.id === b.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('') +
    '<option value="+">Add another vehicle…</option><option value="~">Edit this vehicle…</option>' +
    (store.logout ? '<option value="!">Sign out</option>' : '');
  $('title').textContent = b.name;
  const o = odoNow();
  $('odo').innerHTML = drums(o);
  $('stone').setAttribute('aria-label', `Odometer ${nf(o)} km. Update it`);
  $('kind').innerHTML = ART[typeOf(b)];
  $('sname').textContent = o > lastOdo() ? 'About' : 'Odometer';
  $('supd').textContent = o > lastOdo() ? 'Set exact km' : 'Update';
  const m = mileage(mine('fuel')),
    ks = readings(b, mine()).map((r) => r.km),
    span = o - Math.min(...ks);
  const lastFill = lastFuel();
  const cost =
    mine('fuel').reduce((a, x) => a + (x.id === lastFill?.id ? 0 : x.amt), 0) +
    mine('svc')
      .filter((x) => x.cat !== 'Mods')
      .reduce((a, x) => a + x.cost, 0);
  const top = tasks().find((x) => x.r.state !== 'unset');
  const k = m.avg ?? m.est?.kmpl;
  // The gauge shows how much of the next job's interval is used up.
  $('stone').style.setProperty('--used', Math.min(100, (top?.r.f || 0) * 100));
  $('stone').dataset.state = top?.r.state || 'ok';
  $('figs').innerHTML =
    `<dl class="figs"><div><dt>${m.avg ? 'Average mileage' : m.est ? 'Estimated mileage' : 'Average mileage'}</dt><dd>${k ? nf(k, 1) + ' <small>km/l</small>' : '–'}</dd></div><div><dt>Running cost</dt><dd>${span >= 100 && cost ? '₹' + nf(cost / span, 2) + ' <small>per km</small>' : '–'}</dd></div></dl>${top ? `<p class="next ${top.r.state}">${top.r.state === 'over' ? 'Overdue' : 'Next'}: ${esc(top.t.name)}, ${leftText(top.r)}</p>` : ''}`;
}
const V = {
  due() {
    const l = tasks(),
      set = l.filter((x) => x.r.state !== 'unset'),
      un = l.filter((x) => x.r.state === 'unset');
    const left = (n, unit) =>
      n == null ? '' : `<span${n <= 0 ? ' class="past"' : ''}><b>${nf(Math.abs(n))}</b> ${unit}${unit === 'day' && Math.abs(n) !== 1 ? 's' : ''} ${n < 0 ? 'over' : 'left'}</span>`;
    const li = ({ t, r }) =>
      `<li class="${r.state}"><div class="job"><h3>${esc(t.name)}</h3>${r.state === 'over' || r.state === 'soon' ? `<span class="chip ${r.state}">${r.state === 'over' ? 'Overdue' : 'Due soon'}</span>` : ''}</div>${r.state === 'unset' ? `<p class="mut">${every(t)}</p>` : `<p class="left">${left(r.kl, 'km')}${left(r.dl, 'day')}</p><div class="bar"><i class="${r.state}" style="width:${Math.min(100, r.f * 100)}%"></i></div>`}${r.when || t.note ? `<p class="mut">${[r.when ? 'Around ' + fd(r.when) : '', esc(t.note || '')].filter(Boolean).join('. ')}</p>` : ''}<div class="li-acts">${r.state === 'unset' ? `<button class="b s" data-a="task" data-id="${esc(t.id)}">Set when last done</button>` : `<button class="b s" data-a="done" data-id="${esc(t.id)}">Mark done</button><button class="b s q" data-a="task" data-id="${esc(t.id)}">Edit</button>`}</div></li>`;
    return `<section><div class="hd"><h2>What your ${word()} needs</h2><button class="b s" data-a="task">Add reminder</button></div>${set.length ? `<ul class="jobsl">${set.map(li).join('')}</ul>` : '<p class="note">Set when a job was last done, and its countdown starts here.</p>'}${un.length ? `<div class="hd"><h2>When were these last done?</h2><button class="b s" data-a="allnow">Count all from today</button></div><p class="mut">Each countdown starts once you fill this in. If you don't remember, count from today.</p><ul class="jobsl">${un.map(li).join('')}</ul>` : ''}<p class="mut">The intervals are starting points. Your owner's manual has the right ones for your ${word()}.</p>${weekly()}</section>`;
  },
  petrol() {
    const f = mine('fuel').sort((a, b) => newest(a, b) || (b.at || 0) - (a.at || 0)),
      m = mileage(f),
      by = Object.fromEntries(m.segs.map((s) => [s.id, s])),
      last = m.segs.slice(-8).reverse(),
      mx = Math.max(...last.map((s) => s.kmpl));
    let warn = '';
    const s = m.segs.at(-1),
      prev = m.segs.slice(0, -1);
    if (prev.length > 1) {
      const pa = prev.reduce((a, x) => a + x.km, 0) / prev.reduce((a, x) => a + x.l, 0),
        drop = 1 - s.kmpl / pa;
      if (drop >= 0.1)
        warn = `<p class="note warn">Your latest tank gave ${nf(drop * 100)}% less mileage than your earlier average. Check tyre pressure${word() === 'car' ? '' : ', chain'} and air filter.</p>`;
    }
    const info = m.avg
      ? `<p>Measured over ${nf(m.segs.reduce((a, x) => a + x.km, 0))} km between full tanks.</p>`
      : m.est
        ? `<p class="note">This is an estimate from ${m.est.fills} fills. It gets closer as you log more. Two full tanks with odometer readings give the exact figure.</p>`
        : `<p class="note">Mileage appears after two full tanks. With part fills you get an estimate after three, if the first and last have an odometer reading.</p>`;
    return `<section><div class="hd"><h2>Mileage by tank</h2><button class="b s" data-a="fuel">Add fuel</button></div>${warn}${info}${last.length ? `<div class="chart">${last.map((x) => `<div><span>${fd(x.date)}</span><span class="bar"><i style="width:${(x.kmpl / mx) * 100}%"></i></span><b>${nf(x.kmpl, 1)} km/l</b></div>`).join('')}</div>` : ''}<h2>Fuel fills</h2>${f.length ? `<ul class="list">${f.map((x) => `<li><h3>${x.km != null ? nf(x.km) + ' km' : fd(x.date)}</h3><div class="num">${rs(x.amt)}</div><p class="mut">${x.km != null ? fd(x.date) + ', ' : ''}${nf(x.l, 2)} l at ₹${nf(x.amt / x.l, 2)}, ${x.full ? 'full tank' : 'part fill'}${x.missed ? ', earlier fill not logged' : ''}${by[x.id] ? `, ${nf(by[x.id].kmpl, 1)} km/l` : ''}</p><button class="b s" data-a="fuel" data-id="${esc(x.id)}">Edit</button></li>`).join('')}</ul>` : '<p class="mut">No fuel logged yet.</p>'}</section>`;
  },
  history() {
    const s = mine('svc').sort(newest),
      f = mine('fuel'),
      from = addTo(today(), -12, 'months'),
      tot = { Fuel: 0 };
    f.filter((x) => x.date > from).forEach((x) => (tot.Fuel += x.amt));
    s.filter((x) => x.date > from).forEach((x) => (tot[x.cat] = (tot[x.cat] || 0) + x.cost));
    const r = Object.entries(tot)
        .filter((x) => x[1])
        .sort((a, b) => b[1] - a[1]),
      mx = r[0]?.[1],
      nm = Object.fromEntries(mine('task').map((t) => [t.id, t.name]));
    return `<section><h2>${r.length ? rs(r.reduce((a, x) => a + x[1], 0)) + ' spent in the last 12 months' : 'Spending'}</h2>${r.length ? `<div class="chart">${r.map(([k, v]) => `<div><span>${esc(k)}</span><span class="bar"><i style="width:${(v / mx) * 100}%"></i></span><b>${rs(v)}</b></div>`).join('')}</div>` : ''}<div class="hd"><h2>Services and other costs</h2><button class="b s" data-a="svc">Add service or cost</button></div>${
      s.length
        ? `<input id="q" type="search" placeholder="Search history" aria-label="Search history"><ul class="list" id="hl">${s
            .map(
              (x) =>
                `<li data-t="${esc([x.title, x.cat, x.shop, x.note, ...(x.tasks || []).map((t) => nm[t])].join(' ').toLowerCase())}"><h3>${esc(x.title)}</h3><div class="num">${rs(x.cost)}</div><p class="mut">${fd(x.date)}${x.km != null ? (x.kmEst ? ', about ' : ', ') + nf(x.km) + ' km' : ''}, ${esc(x.cat.toLowerCase())}${x.shop ? ', ' + esc(x.shop) : ''}${
                  (x.tasks || []).some((t) => nm[t])
                    ? '. Done: ' +
                      x.tasks
                        .filter((t) => nm[t])
                        .map((t) => esc(nm[t]))
                        .join(', ')
                    : ''
                }${x.note ? '. ' + esc(x.note) : ''}</p><button class="b s" data-a="svc" data-id="${esc(x.id)}">Edit</button></li>`,
            )
            .join('')}</ul>`
        : '<p class="mut">Nothing logged yet.</p>'
    }<div><button class="b s" data-a="copy">Copy as CSV</button> <button class="b s" data-a="backup">Copy backup</button> <button class="b s" data-a="restore">Restore backup</button></div></section>`;
  },
  wishlist() {
    const s = mine('svc'),
      w = mine('wish').map((x) => ({ ...x, got: s.find((v) => v.wish === x.id) })),
      op = w.filter((x) => !x.got).sort((a, b) => a.pri - b.pri),
      got = w.filter((x) => x.got);
    const li = (x) =>
      `<li><h3>${esc(x.name)}</h3><div class="num">${x.got ? rs(x.got.cost) : x.price ? rs(x.price) : ''}</div><p class="mut" style="grid-column:1/-1">${x.got ? 'Fitted ' + fd(x.got.date) : ['', 'Next to buy', 'Some day', 'Just an idea'][x.pri]}${x.note ? '. ' + esc(x.note) : ''}</p><div class="li-acts">${x.got ? '' : `<button class="b s" data-a="buy" data-id="${esc(x.id)}">Bought it</button>`}<button class="b s" data-a="wish" data-id="${esc(x.id)}">Edit</button></div></li>`;
    return `<section><div class="hd"><h2>${op.length ? 'Planned mods, ' + rs(op.reduce((a, x) => a + (x.price || 0), 0)) : 'Planned mods'}</h2><button class="b s" data-a="wish">Add to wishlist</button></div>${op.length ? `<ul class="list">${op.map(li).join('')}</ul>` : '<p class="mut">Add a mod or accessory you want, with its price.</p>'}${got.length ? `<h2>Fitted</h2><ul class="list">${got.map(li).join('')}</ul>` : ''}</section>`;
  },
};
/* Only on your own server: the artifact inside Claude has no accounts. */
V.feedback = () => {
  const me = store.me?.();
  const back = bike() ? '' : '<p><a href="#">Back</a></p>';
  if (!me) return `<section><h2>Tell us what to improve</h2><p>Sign in first, so we know whose log it is about.</p>${back}</section>`;
  return `<section>${back}<h2>Tell us what to improve</h2><form id="ff" class="plain"><label>What is it about?<select id="fk"><option value="idea">An idea</option><option value="bug">Something is broken</option><option value="other">Something else</option></select></label><label>Your feedback<textarea id="fm" rows="5" maxlength="2000" required></textarea></label><div class="row"><button class="b p">Send feedback</button></div></form>
    <h2>Your account</h2><p>Signed in as ${esc(me.email)}</p><label class="ck"><input type="checkbox" id="upd" ${me.updates ? 'checked' : ''}><span>Email me news and offers</span></label>${weekly()}<div class="row"><button class="b s" data-a="logout">Sign out</button><button class="b s" data-a="delacct">Delete my account</button></div><p class="mut"><a href="${SERVER}/privacy">Privacy</a></p>${me.admin ? owner() : ''}</section>`;
};
/* Reminders outside the app. They cover every vehicle in the account. */
function weekly() {
  const me = store.me?.(),
    c = store.config?.();
  if (!me || !(c.push || c.email)) return '';
  // Inside the phone app, notifications need Apple's and Google's own services. Email works there.
  const push = c.push && !native;
  if (!push && !c.email) return '';
  const no = !push
    ? ''
    : canPush()
      ? blocked()
        ? 'Notifications are blocked for this site. Allow them in your browser settings first.'
        : ''
      : onIphone()
        ? 'On iPhone, open this page in Safari, tap Share and choose Add to Home Screen. Then open it from there and turn this on.'
        : 'This browser cannot show notifications here.';
  return `<h2>Weekly reminder</h2><p>We remind you at most once a week, and only when something on any of your vehicles is overdue or due soon.</p>${push ? `<label class="ck"><input type="checkbox" id="rpush" ${pushOn ? 'checked' : ''}${no ? ' disabled' : ''}><span>Notify me on this device${no ? `<br><small>${no}</small>` : ''}</span></label>` : ''}${c.email ? `<label class="ck"><input type="checkbox" id="rmail" ${me.remind ? 'checked' : ''}><span>Email me at ${esc(me.email)}</span></label>` : ''}`;
}
async function setPush(on) {
  try {
    if (on) {
      const s = await subscribe(store.config().push);
      if (!s) return toast('Notifications stay off. Allow them in your browser to turn this on.');
      try {
        await store.addDevice(s);
      } catch (e) {
        await (await subscription())?.unsubscribe();
        throw e;
      }
      pushOn = true;
      toast('Reminders are on. A first notification is on its way.');
    } else {
      await forgetDevice();
      toast('No more notifications on this device');
    }
  } catch (e) {
    toast(e?.message || 'That did not work. Check your connection and try again.');
  } finally {
    render();
  }
}
async function forgetDevice() {
  const s = await subscription();
  if (s) {
    await store.removeDevice(s.endpoint);
    await s.unsubscribe();
  }
  pushOn = false;
}
/* The next person to sign in here must not get this person's reminders. */
async function signOut() {
  await forgetDevice().catch(() => {});
  await store.logout();
}
/* What the owner of the site sees below their own feedback form. */
function owner() {
  if (!adminData) return '<h2>What people said</h2><p class="mut">Loading…</p>';
  const { users, feedback, subscribers } = adminData,
    kinds = { idea: 'Idea', bug: 'Broken', other: 'Other' };
  return `<div class="hd"><h2>What people said</h2><button class="b s" data-a="subs">Copy email list as CSV</button></div><p class="mut">Only you see this. ${nf(users)} ${users === 1 ? 'account' : 'accounts'}, ${nf(subscribers.length)} agreed to marketing email.</p>${feedback.length ? `<ul class="list">${feedback.map((f) => `<li><h3>${esc(kinds[f.kind])}</h3><div class="mut">${fd(iso(new Date(f.created_at)))}</div><p class="said">${esc(f.message)}</p><p class="mut">${esc(f.email)}</p></li>`).join('')}</ul>` : '<p class="mut">No feedback yet.</p>'}`;
}
async function loadAdmin() {
  if (!store.me?.()?.admin || location.hash !== '#feedback') return;
  try {
    adminData = await store.admin();
    render();
  } catch {
    toast('Could not load the feedback list.', ['Try again', loadAdmin]);
  }
}
/* Asked once. Until someone says yes, they get no marketing email. */
const ask = () =>
  store.me?.()?.updates === null
    ? '<div class="note ask"><p>Can we email you news and offers? You can change this later in Feedback.</p><div class="row"><button class="b s" data-a="updates" data-v="1">Yes, email me</button><button class="b s" data-a="updates">No thanks</button></div></div>'
    : '';
const every = (t) => {
  const p = [];
  if (t.everyKm) p.push('every ' + nf(t.everyKm) + ' km');
  if (t.every) p.push('every ' + t.every + ' ' + t.unit);
  return p.join(' or ');
};
/* The fast ways in: one tap, one line, or one photo. */
const quick = () =>
  `<div class="quick"><form id="qf"><input id="qt" aria-label="Quick entry" autocomplete="off" enterkeyhint="done" placeholder="500 840 full"><button class="b p">Log</button></form><p class="mut">Fuel amount, then the last 3 digits of the odometer if you like. Or type a job and its cost, such as "${word() === 'car' ? 'car wash 300' : 'chain lube 120'}".</p><div class="row">${amounts()
    .map((a) => `<button class="b" data-a="tap" data-amt="${a}">₹${nf(a)} fuel</button>`)
    .join(
      '',
    )}${photos ? `<label class="b">Photo of bill or odometer<input type="file" id="ph" accept="image/*" multiple></label>` : ''}<button class="b" data-a="svc">Service or cost</button></div></div>`;
const GOOGLE =
  '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
/* Google sends people back with ?login=... when signing in did not work. */
const LOGIN = {
    failed: 'Google sign-in did not work. Please try again.',
    cancelled: 'You did not finish signing in with Google.',
    closed: 'New accounts are turned off right now.',
  },
  loginNote = LOGIN[new URLSearchParams(location.search).get('login')] || '';
if (location.search) history.replaceState(null, '', location.pathname + location.hash);
const loginView = () =>
  `<section id="login"><h2>Sign in to your logbook</h2>${loginNote ? `<p class="note" role="alert">${loginNote}</p>` : ''}${store.config().google ? `<p>Your log is saved to your account, so it is there on every phone and computer you use.</p>${native ? `<button class="b google" data-a="google">${GOOGLE}Continue with Google</button>` : `<a class="b google" href="api/auth/google">${GOOGLE}Continue with Google</a>`}` : ''}${store.config().google && store.config().passwords ? '<p class="mut">Or use your email:</p>' : ''}${store.config().passwords ? passwordForm : ''}${store.config().google || store.config().passwords ? '' : '<p class="note">Sign-in is not set up yet. Please come back soon.</p>'}<p class="mut"><a href="${SERVER}/privacy">How we handle your data</a></p></section>`;
const passwordForm = `<form id="lf" class="plain"><label>Email<input id="l-e" type="email" autocomplete="email" required></label><label>Password<input id="l-p" type="password" autocomplete="current-password" minlength="10" required><small>At least 10 characters.</small></label><p class="red" id="l-err" role="alert" hidden></p><div class="row"><button class="b p" value="in">Sign in</button><button class="b" value="new">Create account</button></div></form>`;
/* The start page: only the vehicles, and ways to add more. */
function garage() {
  const bs = bikes(),
    can = store.canSave(),
    off = can ? '' : ' disabled';
  const card = (b) =>
    forVehicle(b.id, () => {
      const top = tasks().find((x) => x.r.state !== 'unset'),
        over = top?.r.state === 'over',
        model = [b.brand, b.model].filter(Boolean).join(' ');
      return `<li><button class="veh" data-a="open" data-id="${esc(b.id)}">${ART[typeOf(b)]}<b>${esc(b.name)}</b><span class="mut">${model && model !== b.name ? esc(model) : typeOf(b) === 'car' ? 'Car' : 'Bike'}</span><span class="odo" aria-label="${odoNow() > lastOdo() ? 'About ' : ''}${nf(odoNow())} km">${drums(odoNow())}<i>km</i></span>${top ? `<span class="bar"><i class="${top.r.state}" style="width:${Math.min(100, top.r.f * 100)}%"></i></span><span class="${over ? 'red' : 'mut'}">${over ? 'Overdue' : 'Next'}: ${esc(top.t.name)}, ${leftText(top.r)}</span>` : ''}</button></li>`;
    });
  return `<section>${bs.length ? `<ul class="garage">${bs.map(card).join('')}</ul>` : '<h2>Add your first vehicle</h2><p>Choose its brand and model and enter the odometer reading. You can add as many vehicles as you like.</p>'}<div class="addv"><button data-a="add" data-type="bike"${off}>${ART.bike}Add bike</button><button data-a="add" data-type="car"${off}>${ART.car}Add car</button></div><div class="row">${can && !bs.length ? '<button class="b" data-a="restore">Restore a backup</button>' : ''}</div>${can || !inClaude() ? '' : '<p class="mut">Saving is not available in this view. Open the page while signed in to Claude to keep your own log.</p>'}${store.sendFeedback ? '<p><a href="#feedback">Feedback and account</a></p>' : ''}</section>`;
}
function render() {
  const b = $('banner');
  b.hidden = !note;
  b.textContent = note;
  if (login) {
    all = new Map();
    head();
    if (!$('login')) $('view').innerHTML = loginView();
    return;
  }
  if (!ready) return;
  head();
  $('navfb').hidden = !store.sendFeedback;
  const h = page();
  if (!h) {
    $('view').innerHTML = garage();
    return;
  }
  document
    .querySelectorAll('nav a')
    .forEach((a) => (a.hash === '#' + h ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const q = $('q')?.value,
    foc = document.activeElement?.id,
    qt = $('qt')?.value,
    said = $('fm') && { k: $('fk').value, m: $('fm').value, at: $('fm').selectionStart };
  $('view').innerHTML = (h === 'due' ? quick() + ask() : '') + V[h]();
  if (said && $('fm')) {
    $('fk').value = said.k;
    $('fm').value = said.m;
    if (foc === 'fm') {
      $('fm').focus();
      $('fm').setSelectionRange(said.at, said.at);
    }
  }
  if (q && $('q')) {
    $('q').value = q;
    filt();
  }
  if (qt && $('qt')) $('qt').value = qt;
  if (foc === 'q' || foc === 'qt') $(foc)?.focus();
}
function filt() {
  const q = $('q').value.trim().toLowerCase();
  document.querySelectorAll('#hl li').forEach((l) => (l.hidden = !l.dataset.t.includes(q)));
}

/* ---------- forms ---------- */
const F = (id, label, type, v, x = '', hint = '') =>
  `<label>${label}<input id="f-${id}" type="${type === 'num' ? 'text' : type}" ${type === 'num' ? 'inputmode="decimal"' : ''} value="${esc(v ?? '')}" ${x}>${hint ? `<small>${hint}</small>` : ''}</label>`;
const C = (id, label, on, hint = '') =>
  `<label class="ck"><input type="checkbox" id="f-${id}" ${on ? 'checked' : ''}><span>${label}${hint ? `<br><small>${hint}</small>` : ''}</span></label>`;
const S = (id, label, o, v) =>
  `<label>${label}<select id="f-${id}">${o.map(([k, n]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
/* Brand and model lists. OTHER opens a box to type a name that is not listed. */
const OTHER = '~other';
const autoName = (brand, model) => [brand, model].filter(Boolean).join(' ').slice(0, 60);
const options = (l, ask) => [['', ask], ...l.map((x) => [x, x]), [OTHER, 'Other']];
const brandList = (type) => options(Object.keys(MODELS[type]), 'Choose a brand');
const modelList = (type, brand) => options(MODELS[type][brand] || [], 'Choose a model');
const listed = (l, v) => (!v ? '' : l?.includes(v) ? v : OTHER);
const refill = (i, l) =>
  (g(i).innerHTML = l.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join(''));
/* Keeps the vehicle form in step after "changed" was edited: type decides the brands, brand decides the models. */
function vehicleLists(changed) {
  if (changed === 'type') refill('brand', brandList(g('type').value));
  if (changed === 'type' || changed === 'brand') {
    refill('model', modelList(g('type').value, g('brand').value));
    // An unlisted brand has no models to choose from, so go straight to typing one.
    if (g('brand').value === OTHER) g('model').value = OTHER;
    g('model2').value = '';
  }
  if (changed === 'type') g('brand2').value = '';
  const own = g('brand').value === OTHER;
  g('brand2').parentElement.hidden = !own;
  g('model').parentElement.hidden = own || !g('brand').value;
  g('model2').parentElement.hidden = g('model').value !== OTHER;
}
const FORMS = {
  restore: () => [
    'Restore backup',
    '<p>In the other copy of this app, open History and choose Copy backup. Then paste it here.</p><label>Backup<textarea id="f-json" rows="5"></textarea></label><p class="mut">Entries you already have here stay. The same entry in the backup replaces it.</p>',
  ],
  bike: (r) => [
    r.id ? 'Your vehicle' : 'Add a vehicle',
    S('type', 'Type', TYPES, typeOf(r)) +
      S('brand', 'Brand', brandList(typeOf(r)), listed(Object.keys(MODELS[typeOf(r)]), r.brand)) +
      F('brand2', 'Brand name', 'text', r.brand, 'maxlength="30"') +
      S('model', 'Model', modelList(typeOf(r), r.brand), listed(MODELS[typeOf(r)][r.brand], r.model)) +
      F('model2', 'Model name', 'text', r.model, 'maxlength="40"') +
      F(
        'name',
        'Your own name for it (optional)',
        'text',
        r.name === autoName(r.brand, r.model) ? '' : r.name,
        'maxlength="60" placeholder="Dad\'s car"',
        'Useful when you have two of the same model.',
      ) +
      (r.id
        ? ''
        : F('odo', 'Odometer now (km)', 'num', '') +
          S(
            'monthly',
            'About how much do you ride a month?',
            [
              [300, 'Under 400 km'],
              [600, '400 to 800 km'],
              [1000, '800 to 1,200 km'],
              [1600, 'More than 1,200 km'],
            ],
            600,
          ) +
          S(
            'ago',
            'When was the last service?',
            [
              [15, 'This month'],
              [60, '1 to 3 months ago'],
              [135, '3 to 6 months ago'],
              [210, 'More than 6 months ago'],
              [0, "I'm not sure"],
            ],
            60,
          ) +
          '<p class="mut">That is enough to start 11 common reminders for this type of vehicle. The last service sets the oil, brake and tyre ones and the rest count from today. Correct any of them later.</p>'),
  ],
  odo: (r) => [
    'Odometer reading',
    F('km', 'Odometer (km)', 'num', r.km, `placeholder="${lastOdo()}"`, 'The last 3 digits are enough.') +
      F('date', 'Date', 'date', r.date || today()),
  ],
  fuel: (r) => [
    'Fuel',
    F('amt', 'Amount (₹)', 'num', r.amt) +
      (r.id
        ? ''
        : `<div class="row">${amounts()
            .map((a) => `<button type="button" class="b s" data-a="amt" data-amt="${a}">₹${a}</button>`)
            .join('')}</div>`) +
      F(
        'km',
        'Odometer (km), if you have it',
        'num',
        r.km,
        `placeholder="${lastOdo()}"`,
        'The last 3 digits are enough. Skip it on small fills.',
      ) +
      C('full', 'Filled to the top', r.full, 'Exact mileage is measured from one full tank to the next.') +
      `<details${r.id || (!lastPrice() && !r.price) ? ' open' : ''}><summary>Price, litres and date</summary><div class="two">${F('price', 'Price per litre (₹)', 'num', r.price ?? (r.l ? +(r.amt / r.l).toFixed(2) : lastPrice()))}${F('l', 'Litres', 'num', r.l)}</div><p class="mut">Enter any two of amount, price and litres.</p>${F('date', 'Date', 'date', r.date || today())}${C('missed', 'I forgot to log a fill before this one', r.missed, 'That stretch is left out so it does not spoil your average.')}</details>`,
  ],
  svc: (r) => [
    r.wish && !r.id ? 'Bought from wishlist' : 'Service or cost',
    `<div class="two">${F('cost', 'Cost (₹)', 'num', r.cost)}${F('date', 'Date', 'date', r.date || today())}</div><fieldset><legend>Jobs done</legend><div class="jobs">${mine(
      'task',
    )
      .filter((t) => !t.once || (r.tasks || []).includes(t.id) || !mine('svc').some((s) => (s.tasks || []).includes(t.id)))
      .map((t) => C('t-' + t.id, esc(t.name), (r.tasks || []).includes(t.id)))
      .join('')}</div><small>Their countdowns restart from here.</small></fieldset>` +
      F('title', 'Name, if it is something else', 'text', r.title, 'maxlength="100" placeholder="Puncture repair"') +
      `<details${r.id ? ' open' : ''}><summary>Odometer, workshop and notes</summary>${F('km', 'Odometer (km)', 'num', r.kmEst ? '' : r.km, `placeholder="about ${r.kmEst ? r.km : kmFor(r.date || today())}"`, 'Leave it empty and the app works it out from the date. Enter an older reading and it works out the date.')}${S('cat', 'Type', [...(r.id ? [] : [['', 'Choose for me']]), ...CATS.map((c) => [c, c])], r.cat || '')}${F('shop', 'Workshop or shop', 'text', r.shop, 'maxlength="80"')}${F('note', 'Notes', 'text', r.note, 'maxlength="300"')}</details>`,
  ],
  task: (r) => [
    'Reminder',
    F('name', 'Job', 'text', r.name, 'maxlength="80" placeholder="Front tyre change"') +
      S(
        'once',
        'Repeats',
        [
          ['', 'Yes, at an interval'],
          ['1', 'No, one time only'],
        ],
        r.once ? '1' : '',
      ) +
      `<div id="rep"><div class="two">${F('everyKm', 'Every (km)', 'num', r.everyKm)}${F('every', 'Or every', 'num', r.every)}${S(
        'unit',
        'Unit',
        [
          ['days', 'days'],
          ['months', 'months'],
        ],
        r.unit || 'months',
      )}</div><p class="mut" style="margin:12px 0">Fill in one or both. Whichever comes first counts.</p><div class="two">${F('baseDate', 'Last done on', 'date', r.baseDate)}${F('baseKm', 'At odometer (km)', 'num', r.baseKm)}</div><button type="button" class="b s" data-a="fromnow" style="margin-top:12px">I don't remember, count from today</button></div><div id="one"><div class="two">${F('dueKm', 'Due at odometer (km)', 'num', r.dueKm)}${F('dueDate', 'Or by date', 'date', r.dueDate)}</div></div>` +
      F('note', 'Notes', 'text', r.note, 'maxlength="200"'),
  ],
  wish: (r) => [
    'Wishlist',
    F('name', 'Mod or accessory', 'text', r.name, 'maxlength="80" placeholder="Crash guard"') +
      `<div class="two">${F('price', 'Expected price (₹)', 'num', r.price)}${S(
        'pri',
        'When',
        [
          [1, 'Next to buy'],
          [2, 'Some day'],
          [3, 'Just an idea'],
        ],
        r.pri || 1,
      )}</div>` +
      F('note', 'Notes', 'text', r.note, 'maxlength="200"'),
  ],
};

const g = (i) => $('f-' + i),
  num = (i) => {
    const v = g(i)?.value.replace(/[,₹\s]/g, '');
    return v === '' || v == null ? null : Number(v);
  };
let touch = [];
function show(kind, rec = {}, vals) {
  open = { kind, rec, at: rec.date || today() };
  touch = kind !== 'fuel' ? [] : rec.l ? ['l', 'amt'] : [...(rec.amt ? ['amt'] : []), ...(rec.price || lastPrice() ? ['price'] : [])];
  const [t, h] = FORMS[kind](rec);
  $('form').innerHTML =
    `<h2>${t}</h2>${h}<p class="red" id="err" role="alert" hidden></p><div class="row"><button class="b p" id="save">Save</button><button type="button" class="b" data-a="close">Cancel</button>${rec.id ? '<button type="button" class="b" data-a="del" style="margin-left:auto;border-color:var(--red);color:var(--red)">Delete</button>' : ''}</div>`;
  if (vals)
    for (const [k, v] of Object.entries(vals)) {
      const e = $(k);
      if (e) e.type === 'checkbox' ? (e.checked = v) : (e.value = v);
      if (kind === 'bike') vehicleLists(k.slice(2));
    }
  if (kind === 'bike') vehicleLists();
  if (g('once')) rep();
  if (kind === 'fuel' && !rec.id && !vals && num('amt') && num('price') && !num('l')) {
    touch = ['amt', 'price'];
    third('amt');
  }
  if (!$('dlg').open) $('dlg').showModal();
}
const rep = () => {
  $('rep').hidden = !!g('once').value;
  $('one').hidden = !g('once').value;
};
const shut = () => {
  open = null;
  $('dlg').close();
};
function third(id) {
  if (!open || open.kind !== 'fuel' || !['amt', 'price', 'l'].includes(id)) return;
  touch = [id, ...touch.filter((x) => x !== id)].slice(0, 2);
  const a = num('amt'),
    p = num('price'),
    l = num('l'),
    miss = ['amt', 'price', 'l'].find((x) => !touch.includes(x) && touch.length === 2);
  if (miss === 'l' && a > 0 && p > 0) g('l').value = +(a / p).toFixed(2);
  if (miss === 'amt' && l > 0 && p > 0) g('amt').value = +(l * p).toFixed(2);
  if (miss === 'price' && a > 0 && l > 0) g('price').value = +(a / l).toFixed(2);
}
class Bad extends Error {}
const need = (c, m) => {
  if (!c) throw new Bad(m);
};
const pos = (i, m, min = 0) => {
  const v = num(i);
  need(v != null && Number.isFinite(v) && v >= min, m);
  return v;
};
const optn = (i, m) => {
  const v = num(i);
  need(v == null || (Number.isFinite(v) && v > 0), m);
  return v;
};
const day = (i, past = true) => {
  const v = g(i).value;
  need(/^\d{4}-\d\d-\d\d$/.test(v), 'Choose a date.');
  need(!past || v <= today(), 'The date is in the future.');
  return v;
};
/* Checks a typed reading against the ones around it. Short numbers are completed first. */
function km(date, id, v = pos('km', 'Enter the odometer reading in km.')) {
  const rs = readings(bike(), mine()).filter((r) => !(r.id && r.id === id)),
    top = rs.at(-1);
  if (top && date >= top.date) v = expandOdo(v, Math.max(...rs.map((r) => r.km)));
  for (const r of rs) {
    need(
      !(r.date < date && r.km > v),
      `You logged ${nf(r.km)} km on ${fd(r.date)}, so a later reading can't be lower. Check the number or date.`,
    );
    need(
      !(r.date > date && r.km < v),
      `You logged ${nf(r.km)} km on ${fd(r.date)}, so an earlier reading can't be higher. Check the number or date.`,
    );
    need(r.date !== date || Math.abs(r.km - v) <= 1000, `You also logged ${nf(r.km)} km on ${fd(r.date)}. Check the number or date.`);
  }
  return v;
}
const fuelRec = (x) => ({ kind: 'fuel', bike: bike().id, date: today(), km: null, full: false, missed: false, at: Date.now(), ...x });
const freeKm = (k, id) =>
  need(k == null || !mine('fuel').some((f) => f.id !== id && f.km === k), 'You already logged fuel at this odometer reading.');
function svcRec(x) {
  const e = kmFor(x.date);
  return {
    kind: 'svc',
    bike: bike().id,
    shop: '',
    note: '',
    wish: null,
    tasks: [],
    ...x,
    ...(x.km == null ? { km: e, kmEst: true } : { kmEst: false }),
  };
}
const nameOf = (ids) => {
  const n = ids.map((i) => all.get(i)?.name).filter(Boolean),
    g = n.find((x) => /service/i.test(x));
  return g || (n.length > 2 ? n.slice(0, 2).join(', ') + ` and ${n.length - 2} more` : n.join(' and '));
};
async function save() {
  const { kind, rec } = open,
    id = rec.id || uid(),
    txt = (i) => g(i).value.trim();
  if (kind === 'restore') {
    let list;
    try {
      list = JSON.parse(txt('json')).items;
    } catch {}
    const ok = Array.isArray(list) && list.every((x) => /^[\w-]{1,80}$/.test(x?.id) && /^(bike|fuel|svc|odo|task|wish)$/.test(x.kind));
    need(ok && list.length, 'That is not a backup from this app. Copy it again and paste all of it.');
    // Vehicles go last, so a half-finished restore does not show one with gaps.
    list.sort((a, b) => (a.kind === 'bike') - (b.kind === 'bike'));
    return putAll(list.map((x) => [x.id, x]));
  }
  if (kind === 'bike') {
    const type = g('type').value,
      pickd = (i) => (g(i).value === OTHER ? txt(i + '2') : g(i).value),
      brand = pickd('brand'),
      model = pickd('model'),
      name = txt('name') || autoName(brand, model);
    // Vehicles from before brands existed may keep just their name.
    if (!rec.id || brand || g('brand').value) {
      need(brand, g('brand').value ? 'Enter the brand name.' : 'Choose a brand.');
      need(model, g('model').value ? 'Enter the model name.' : 'Choose a model.');
    }
    need(name, 'Choose a brand and model, or enter a name.');
    if (rec.id) return put(id, { ...rec, type, brand, model, name });
    const odo = pos('odo', 'Enter the odometer reading in km.');
    const monthly = +g('monthly').value,
      ago = +g('ago').value,
      then = addTo(today(), -ago, 'days'),
      old = Math.max(0, Math.round(odo - (monthly / 30) * ago));
    await putAll(
      START[type].map((t, i) => {
        const s = ago && t.svc;
        return [
          id + '-t' + i,
          {
            kind: 'task',
            bike: id,
            name: t.name,
            everyKm: t.km || null,
            every: t.every || null,
            unit: t.unit || 'months',
            baseDate: s ? then : today(),
            baseKm: s ? old : odo,
          },
        ];
      }),
    );
    await put(id, { kind, type, brand, model, name, odo, odoDate: today(), monthly });
    pick(id);
    return;
  }
  const base = { kind, bike: rec.bike || bike().id };
  if (kind === 'odo') {
    const date = day('date');
    return put(id, { ...base, date, km: km(date) });
  }
  if (kind === 'fuel') {
    const date = day('date'),
      amt = pos('amt', 'Enter the amount paid.', 0.01),
      l = pos('l', 'Enter the price per litre once. The app remembers it.', 0.01),
      k = num('km') == null ? null : km(date, rec.id),
      full = g('full').checked;
    need(!full || k != null, 'Add the odometer reading. A full tank needs it to measure your mileage.');
    freeKm(k, rec.id);
    return put(id, { ...base, date, km: k, amt, l, full, missed: g('missed').checked, at: rec.at || Date.now() });
  }
  if (kind === 'svc') {
    const cost = pos('cost', 'Enter the cost. Use 0 if it was free.'),
      date = day('date'),
      ts = mine('task')
        .filter((t) => g('t-' + t.id)?.checked)
        .map((t) => t.id),
      title = txt('title') || nameOf(ts);
    need(title, 'Tick a job or enter a name.');
    const typed = num('km'),
      k =
        typed == null
          ? rec.kmEst && rec.date === date
            ? { km: rec.km, kmEst: true }
            : { km: kmFor(date), kmEst: true }
          : { km: km(date, rec.id), kmEst: false };
    return put(id, {
      ...base,
      title,
      cost,
      cat: g('cat').value || catOf(title),
      date,
      ...k,
      tasks: ts,
      shop: txt('shop'),
      note: txt('note'),
      wish: rec.wish || null,
    });
  }
  if (kind === 'task') {
    const name = txt('name'),
      note = txt('note');
    need(name, 'Enter the job.');
    if (g('once').value) {
      const dueKm = optn('dueKm', 'Enter the odometer reading as a number.'),
        dueDate = g('dueDate').value || null;
      need(dueKm || dueDate, 'Enter an odometer reading or a date.');
      return put(id, {
        ...base,
        name,
        note,
        once: true,
        dueKm,
        dueDate,
        baseKm: rec.once ? rec.baseKm : odoNow(),
        baseDate: rec.once ? rec.baseDate : today(),
      });
    }
    const everyKm = optn('everyKm', 'Enter the km interval as a number.'),
      ev = optn('every', 'Enter the time interval as a number.');
    need(everyKm || ev, 'Enter an interval in km, time or both.');
    need(!ev || Number.isInteger(ev), 'Use a whole number of days or months.');
    const baseDate = g('baseDate').value ? day('baseDate') : null,
      baseKm = num('baseKm') ?? (baseDate && everyKm ? kmFor(baseDate) : null);
    need(baseKm == null || (baseKm >= 0 && baseKm <= odoNow()), "The last done reading can't be above your current odometer.");
    need(!(baseKm != null && !baseDate), 'Enter the date it was last done. A rough date is fine.');
    return put(id, { ...base, name, note, everyKm, every: ev, unit: g('unit').value, baseDate, baseKm });
  }
  if (kind === 'wish') {
    const name = txt('name');
    need(name, 'Enter the mod or accessory.');
    return put(id, { ...base, name, price: optn('price', 'Enter the price as a number.'), pri: +g('pri').value, note: txt('note') });
  }
}
function pick(id) {
  cur = id;
  try {
    localStorage.setItem('bike', id);
  } catch {}
  render();
}
$('form').onsubmit = async (e) => {
  e.preventDefault();
  const b = $('save'),
    er = $('err');
  if (b.disabled) return;
  b.disabled = true;
  er.hidden = true;
  try {
    await save();
    shut();
    toast('Saved');
  } catch (x) {
    er.textContent = x instanceof Bad ? x.message : why(x);
    er.hidden = false;
    er.scrollIntoView({ block: 'nearest' });
    b.disabled = false;
  }
};
$('form').oninput = (e) => {
  const id = e.target.id.slice(2);
  third(id);
  if (open.kind === 'bike' && ['type', 'brand', 'model'].includes(id)) vehicleLists(id);
  if (id === 'once') rep();
  // An older odometer reading tells us roughly when the job was done.
  if (id === 'date') open.dated = true;
  if (id === 'km' && open.kind !== 'fuel' && !open.rec.id && !open.dated) {
    const v = num('km'),
      d = v && String(v).length >= String(lastOdo()).length ? dateAt(v, readings(bike(), mine())) : null;
    g('date').value = d || open.at;
  }
  keep();
};

$('dlg').onclose = () => {
  open = null;
};
const shrink = async (file) => {
  const im = await createImageBitmap(file),
    k = Math.min(1, 1600 / Math.max(im.width, im.height)),
    c = document.createElement('canvas');
  c.width = im.width * k;
  c.height = im.height * k;
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
};
/* Photos of a petrol bill, pump, odometer or workshop bill fill in the right form. The rider only checks it. */
async function readPhotos(files) {
  toast('Reading your photo…');
  clearTimeout(tt);
  try {
    const ts = mine('task'),
      r = await store.readPhotos(
        await Promise.all([...files].slice(0, 4).map(shrink)),
        ts.map((t) => t.name),
      ),
      ok = (v, max) => (typeof v === 'number' && v > 0 && v < max ? v : null),
      str = (v) => (typeof v === 'string' ? v.slice(0, 100) : '');
    const amt = ok(r?.amount, 1e6),
      l = ok(r?.litres, 100),
      price = ok(r?.price, 1000),
      odo = ok(r?.odometer, 1e7),
      date = /^\d{4}-\d\d-\d\d$/.test(r?.date) && r.date <= today() ? r.date : today(),
      k = odo && Math.round(odo);
    $('toast').hidden = true;
    if (open) return toast('Finish this entry first, then add the photo again.');
    if (r?.type === 'petrol' || (l && r?.type !== 'service')) {
      const f = {
        date,
        km: k || null,
        price: price || (amt && l ? +(amt / l).toFixed(2) : undefined),
        l,
        amt: amt || (l && price ? +(l * price).toFixed(2) : null),
      };
      if (!f.price) delete f.price;
      show('fuel', f);
    } else if (r?.type === 'service')
      show('svc', {
        cost: amt,
        date,
        km: k || null,
        shop: str(r.shop),
        title: str(r.title),
        tasks: ts.filter((t) => Array.isArray(r.jobs) && r.jobs.includes(t.name)).map((t) => t.id),
      });
    else if (k) show('odo', { km: k, date });
    else return toast('Could not read that photo. Type it in the box instead.');
    $('form')
      .querySelector('h2')
      .insertAdjacentHTML('afterend', '<p class="note">Filled in from your photo. Check the numbers, then save.</p>');
  } catch (e) {
    toast(
      e?.code === 'rate_limited' ? 'Too many photos just now. Try again later.' : 'Could not read that photo. Type it in the box instead.',
    );
  }
}
const undo = (id) => ['Undo', () => del(id)],
  edit = (id, l = 'Edit') => [l, async () => show(all.get(id).kind, all.get(id))];
/* One line in, one entry out. Anything incomplete opens its form with the rest filled in. */
async function quickLog(text) {
  const ts = mine('task').filter((t) => !t.once || !mine('svc').some((s) => (s.tasks || []).includes(t.id))),
    q = parseQuick(text, { lastOdo: lastOdo(), tasks: ts }),
    id = uid();
  if (!q) return;
  const date = q.yesterday ? addTo(today(), -1, 'days') : today();
  if (q.kind === 'wish') {
    await put(id, { kind: 'wish', bike: bike().id, name: q.name.slice(0, 80), price: q.price || null, pri: 1, note: '' });
    return toast(`${q.name} added to your wishlist`, undo(id), edit(id));
  }
  if (q.kind === 'odo') {
    if (!q.km) return show('odo');
    const v = km(date, null, expandOdo(q.km, lastOdo()));
    await put(id, { kind: 'odo', bike: bike().id, date, km: v });
    return toast(`Odometer set to ${nf(v)} km`, undo(id));
  }
  if (q.kind === 'fuel') {
    let { amt, l, price } = q;
    price = price || (amt && l ? amt / l : lastPrice());
    if (!amt && l && price) amt = +(l * price).toFixed(2);
    if (amt && !l && price) l = +(amt / price).toFixed(2);
    if (!amt || !l || q.pasted || (q.full && q.km == null))
      return show('fuel', { amt, l, price: price || undefined, km: q.km, full: q.full, date });
    const k = q.km == null ? null : km(date, null, q.km);
    freeKm(k);
    await put(id, fuelRec({ amt, l, km: k, full: q.full, date }));
    return toast(`${rs(amt)} fuel, ${nf(l, 2)} l${k ? ', ' + nf(k) + ' km' : ''}${q.full ? ', full tank' : ''}`, undo(id), edit(id));
  }
  const jobs = q.tasks.length === 1 && /general service/i.test(all.get(q.tasks[0]).name) ? serviceJobs(q.tasks[0]) : q.tasks;
  if (q.cost == null || q.pasted || jobs.length > q.tasks.length)
    return show('svc', { cost: q.cost, title: q.title, tasks: jobs, km: q.km, date });
  const title = q.tasks.length ? nameOf(q.tasks) : q.title.slice(0, 100);
  await put(id, svcRec({ title, cost: q.cost, cat: catOf(title), date, km: q.km == null ? null : km(date, null, q.km), tasks: jobs }));
  return toast(`${title}, ${rs(q.cost)}`, undo(id), edit(id));
}
const guard = async (fn) => {
  try {
    await fn();
  } catch (e) {
    toast(e instanceof Bad ? e.message : why(e));
  }
};
document.addEventListener('submit', (e) => {
  if (e.target.id === 'qf') {
    e.preventDefault();
    const i = $('qt'),
      v = i.value;
    i.value = '';
    guard(async () => {
      try {
        await quickLog(v);
      } catch (x) {
        if ($('qt') && !$('qt').value) $('qt').value = v;
        throw x;
      }
    });
  }
  if (e.target.id === 'ff') {
    e.preventDefault();
    const b = e.target.querySelector('button'),
      m = $('fm').value.trim();
    if (!m || b.disabled) return;
    b.disabled = true;
    store
      .sendFeedback($('fk').value, m)
      .then(() => {
        if ($('fm')) $('fm').value = '';
        toast('Thank you. We got your feedback.');
        loadAdmin();
      })
      .catch((x) => toast(x.message || 'That did not send. Check your connection and try again.'))
      .finally(() => (b.disabled = false));
  }
  if (e.target.id === 'lf') {
    e.preventDefault();
    const er = $('l-err');
    er.hidden = true;
    store.login($('l-e').value, $('l-p').value, e.submitter?.value === 'new').catch((x) => {
      if ($('l-err')) {
        $('l-err').textContent = x.message || 'Could not sign in. Check your connection.';
        $('l-err').hidden = false;
      }
    });
  }
});
const setUpdates = (on) =>
  guard(async () => {
    try {
      await store.setUpdates(on);
      toast(on ? 'We will email you news and offers' : 'We will not send you marketing email');
    } finally {
      render();
    }
  });
document.addEventListener('change', (e) => {
  if (e.target.id === 'upd') setUpdates(e.target.checked);
  if (e.target.id === 'rpush') {
    e.target.disabled = true;
    setPush(e.target.checked);
  }
  if (e.target.id === 'rmail') {
    const on = e.target.checked;
    guard(async () => {
      try {
        await store.setRemind(on);
        toast(on ? 'We will email you when something is due' : 'No more reminder emails');
      } finally {
        render();
      }
    });
  }
  if (e.target.id === 'ph' && e.target.files.length) {
    const f = [...e.target.files];
    e.target.value = '';
    readPhotos(f);
  }
});
/* keeps a half-filled form when the page updates */
const state = () => ({
  qt: $('qt')?.value,
  open: open && { kind: open.kind, rec: open.rec },
  vals:
    open &&
    Object.fromEntries(
      [...$('form').querySelectorAll('input:not([type=file]),select')].map((e) => [e.id, e.type === 'checkbox' ? e.checked : e.value]),
    ),
});
const keep = () => window.claude?.hot?.snapshot?.(state);
let pend = null;
const resume = () => {
  if (pend?.qt && $('qt')) $('qt').value = pend.qt;
  if (pend?.open && (bike() || pend.open.kind === 'bike')) {
    const p = pend;
    pend = null;
    show(p.open.kind, p.open.rec, p.vals);
  }
};

/* A leading = or + would run as a formula in a spreadsheet. */
const csv = (v) => {
  v = String(v ?? '');
  if (/^[=+\-@]/.test(v)) v = "'" + v;
  return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
};
async function removeAll(list) {
  for (const x of list) await del(x.id);
}
let sure = null;
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a,
    r = all.get(b.dataset.id);
  if (a === 'close') shut();
  else if (a === 'add') show('bike', { type: b.dataset.type });
  else if (a === 'open') {
    pick(b.dataset.id);
    location.hash = '#due';
    // The needle sweeps once when a logbook opens, like a dash at ignition.
    $('stone').classList.remove('sweep');
    void $('stone').offsetWidth;
    $('stone').classList.add('sweep');
    scrollTo(0, 0);
  } else if (a === 'done') {
    if (/general service/i.test(r.name)) return show('svc', { tasks: serviceJobs(r.id), title: r.name });
    const id = uid();
    guard(async () => {
      await put(id, svcRec({ title: r.name, cost: 0, cat: catOf(r.name), date: today(), km: null, tasks: [r.id] }));
      toast(r.name + ' done today', edit(id, 'Add cost'), undo(id));
    });
  } else if (a === 'tap') {
    const p = lastPrice(),
      amt = +b.dataset.amt;
    if (!p) return show('fuel', { amt });
    const id = uid();
    guard(async () => {
      const l = +(amt / p).toFixed(2);
      await put(id, fuelRec({ amt, l }));
      toast(`${rs(amt)} fuel, ${nf(l, 2)} l`, edit(id, 'Add km'), undo(id));
    });
  } else if (a === 'amt') {
    g('amt').value = b.dataset.amt;
    third('amt');
  } else if (a === 'allnow') {
    const un = tasks()
        .filter((x) => x.r.state === 'unset')
        .map((x) => x.t),
      o = odoNow();
    b.disabled = true;
    guard(async () => {
      await putAll(un.map((t) => [t.id, { ...t, baseDate: today(), baseKm: o }]));
      toast('Counting from today', ['Undo', () => putAll(un.map((t) => [t.id, t]))]);
    });
  } else if (a === 'logout') guard(signOut);
  else if (a === 'google') guard(() => store.google());
  else if (a === 'updates') setUpdates(!!b.dataset.v);
  else if (a === 'delacct') {
    if (confirm('Delete your account and every entry in it? This cannot be undone.')) guard(() => store.deleteAccount());
  } else if (a === 'subs') {
    if (!adminData) return;
    try {
      await navigator.clipboard.writeText(
        [['Email', 'Name', 'Agreed on'], ...adminData.subscribers.map((s) => [s.email, s.name, s.marketing_at])]
          .map((r) => r.map(csv).join(','))
          .join('\n'),
      );
      toast('Copied. Everyone on it agreed to marketing email.');
    } catch {
      toast('Copying is blocked in this view.');
    }
  }
  else if (a === 'buy') show('svc', { wish: r.id, title: r.name, cost: r.price, cat: 'Mods' });
  else if (a === 'fromnow') {
    g('baseDate').value = today();
    g('baseKm').value = odoNow();
    keep();
  } else if (a === 'del') {
    const x = open.rec;
    if (x.kind === 'bike' && sure !== x.id) {
      sure = x.id;
      b.textContent = 'Delete vehicle and all its entries?';
      setTimeout(() => {
        sure = null;
        if (b.isConnected) b.textContent = 'Delete';
      }, 5000);
      return;
    }
    const gone = x.kind === 'bike' ? [...[...all.values()].filter((i) => i.bike === x.id), x] : [x];
    b.disabled = true;
    try {
      await removeAll(gone);
      shut();
      if (x.kind === 'bike') location.hash = '';
      toast('Deleted', ['Undo', () => putAll(gone.map((i) => [i.id, i]))]);
    } catch (z) {
      $('err').textContent = why(z);
      $('err').hidden = false;
      b.disabled = false;
    }
  } else if (a === 'backup') {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ app: 'bike-tracker', items: [...all.values()] }));
      toast('Backup copied. Paste it into Restore backup in the other copy.');
    } catch {
      toast('Copying is blocked in this view.');
    }
  } else if (a === 'copy') {
    const nm = Object.fromEntries(mine('task').map((t) => [t.id, t.name]));
    const rows = [
      ['Type', 'Date', 'Odometer km', 'Description', 'Amount', 'Litres', 'Full tank', 'Workshop', 'Notes'],
      ...mine()
        .filter((x) => /fuel|svc|odo/.test(x.kind))
        .sort(newest)
        .map((x) =>
          x.kind === 'fuel'
            ? ['Fuel', x.date, x.km, '', x.amt, x.l, x.full ? 'yes' : 'no', '', '']
            : x.kind === 'odo'
              ? ['Odometer', x.date, x.km]
              : [
                  x.cat,
                  x.date,
                  x.km,
                  [x.title, ...(x.tasks || []).map((t) => nm[t]).filter(Boolean)].join('; '),
                  x.cost,
                  '',
                  '',
                  x.shop,
                  x.note,
                ],
        ),
    ];
    try {
      await navigator.clipboard.writeText(rows.map((r) => r.map(csv).join(',')).join('\n'));
      toast('Copied. Paste it into a spreadsheet.');
    } catch {
      toast('Copying is blocked in this view.');
    }
  } else show(a, r || {});
  keep();
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') filt();
  if (e.target.id === 'qt') keep();
});
$('pick').onchange = (e) => {
  const v = e.target.value;
  if (v === '!') return guard(signOut);
  if (v === '+' || v === '~') {
    head();
    show('bike', v === '~' ? bike() : {});
  } else pick(v);
};
$('stone').onclick = () => {
  if (bike()) show('odo');
};
addEventListener('hashchange', () => {
  render();
  loadAdmin();
});

if (!inClaude())
  subscription()
    .then((s) => {
      pushOn = !!s && !blocked();
      if (pushOn && ready && !open) render();
    })
    .catch(() => {});
onBack(() => {
  if ($('dlg').open) shut();
  else if (location.hash.length > 1) location.hash = '';
  else return false;
  return true;
});
store = openStore({
  notice: (why) => toast(LOGIN[why] || LOGIN.failed),
  items(m) {
    all = m;
    ready = true;
    note = '';
    login = false;
    render();
    resume();
    if (!adminData) loadAdmin();
  },
  photos() {
    photos = true;
    if (ready && !open) render();
  },
  state(s) {
    if (s === 'login') {
      login = true;
      ready = false;
      // The next sign-in starts at the list of vehicles.
      if (location.hash) location.hash = '';
      adminData = null;
    } else if (s === 'slow') {
      $('view').innerHTML =
        '<p class="note">Your logbook is taking a while to open. Check your connection. It appears here as soon as it loads.</p>';
      return;
    } else if (s === 'stale') {
      note = 'Your logbook could not be reached, so this may be out of date.';
    } else {
      ready = true;
      note = s === 'offline' ? 'Your logbook could not be reached. Check your connection and open the page again.' : '';
    }
    render();
  },
});
window.claude?.hot?.ready?.((d) => {
  if (!d) return;
  pend = d;
  render();
  if (ready) resume();
});
