// All the maths. No page code here, so the backend tests can import it too.
const DAY = 864e5,
  pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const today = () => iso(new Date());
export const dt = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const days = (a, b) => Math.round((dt(b) - dt(a)) / DAY);
export const addTo = (s, n, unit) => {
  const d = dt(s);
  if (unit === 'months') {
    const k = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(k, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  } else d.setDate(d.getDate() + n);
  return iso(d);
};

// Exact mileage is measured between two full tanks. Fills in between, with or without
// an odometer reading, count as petrol used. A forgotten fill breaks the chain.
export function mileage(fuel) {
  const f = [...fuel].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.km != null && b.km != null ? a.km - b.km : (a.at || 0) - (b.at || 0),
  );
  const segs = [];
  let anchor = null,
    acc = 0,
    run = [];
  for (const x of f) {
    if (x.missed) {
      anchor = null;
      acc = 0;
      run = [];
    }
    run.push(x);
    if (anchor) acc += x.l;
    if (x.full && x.km != null) {
      if (anchor && x.km > anchor.km) segs.push({ id: x.id, date: x.date, km: x.km - anchor.km, l: acc, kmpl: (x.km - anchor.km) / acc });
      anchor = x;
      acc = 0;
    }
  }
  const km = segs.reduce((a, s) => a + s.km, 0),
    l = segs.reduce((a, s) => a + s.l, 0);
  // Without full tanks: distance between the first and last known readings, over petrol bought between them.
  let est = null;
  const i = run.findIndex((x) => x.km != null),
    j = run.findLastIndex((x) => x.km != null);
  if (j - i >= 2) {
    const used = run.slice(i, j).reduce((a, x) => a + x.l, 0),
      d = run[j].km - run[i].km;
    if (d > 0) est = { kmpl: d / used, l: used, fills: j - i + 1 };
  }
  return { segs, avg: l ? km / l : null, est };
}

const byDate = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.km - y.km);
// Real readings only. Entries whose odometer the app worked out (kmEst) are not evidence.
export const readings = (bike, items) =>
  [
    { km: bike.odo, date: bike.odoDate },
    ...items.filter((x) => x.km != null && !x.kmEst && /^(fuel|svc|odo)$/.test(x.kind)).map((x) => ({ km: x.km, date: x.date, id: x.id })),
  ].sort(byDate);

// Km per day over the last 90 days, else what the rider said at setup.
export function rate(rs, now, monthly) {
  const said = monthly ? monthly / 30 : null,
    w = rs.filter((r) => days(r.date, now) <= 90);
  const use = w.length > 1 ? w : rs,
    d = days(use[0].date, use.at(-1).date);
  return d >= 7 ? (use.at(-1).km - use[0].km) / d : said;
}
// Odometer on any date: between readings by proportion, after the last one by the usual km per day.
export function kmOn(date, rs, perDay) {
  const a = rs.findLast((r) => r.date <= date),
    b = rs.find((r) => r.date > date);
  if (a && b) return Math.round(a.km + ((b.km - a.km) * days(a.date, date)) / days(a.date, b.date));
  if (a) return Math.round(a.km + (perDay || 0) * Math.min(60, days(a.date, date)));
  return Math.max(0, Math.round(b.km - (perDay || 0) * days(date, b.date)));
}
// The date the bike passed a given km, when it lies between two readings.
export function dateAt(km, rs) {
  const s = [...rs].sort((x, y) => x.km - y.km),
    a = s.findLast((r) => r.km <= km),
    b = s.find((r) => r.km > km);
  if (!a || !b || b.date < a.date) return null;
  return addTo(a.date, Math.round((days(a.date, b.date) * (km - a.km)) / (b.km - a.km)), 'days');
}
// "840" after 21,560 means 21,840: type only the last three or four digits.
export function expandOdo(v, last) {
  const n = String(v).length,
    m = 10 ** n;
  if (!Number.isInteger(v) || v >= last || n < 3 || n >= String(Math.floor(last)).length) return v;
  const c = Math.floor(last / m) * m + v;
  return c < last ? c + m : c;
}

export function due(t, svcs, odo, now, perDay) {
  const recs = svcs.filter((s) => (s.tasks || []).includes(t.id));
  const fin = (r) => {
    const byKm = r.kl != null && r.kl > 0 && perDay > 0 ? Math.ceil(r.kl / perDay) : null;
    const c = [byKm, r.dl].filter((x) => x != null && x > 0);
    if (r.state !== 'over' && byKm != null && c.length) r.when = addTo(now, Math.min(...c), 'days');
    return r;
  };
  if (t.once) {
    if (recs.length) return { state: 'done' };
    const kl = t.dueKm ? t.dueKm - odo : null,
      dl = t.dueDate ? days(now, t.dueDate) : null;
    const over = (kl != null && kl <= 0) || (dl != null && dl <= 0),
      soon = (kl != null && kl <= 500) || (dl != null && dl <= 15);
    const f = Math.max(
      t.dueKm ? (odo - t.baseKm) / Math.max(1, t.dueKm - t.baseKm) : 0,
      t.dueDate ? days(t.baseDate, now) / Math.max(1, days(t.baseDate, t.dueDate)) : 0,
    );
    return fin({ kl, dl, f: Math.max(0, f), state: over ? 'over' : soon ? 'soon' : 'ok' });
  }
  // "Last done" comes from the service log, so editing or deleting an entry corrects the reminder.
  const last = [...recs.map((r) => ({ km: r.km, date: r.date })), ...(t.baseDate ? [{ km: t.baseKm, date: t.baseDate }] : [])].sort(
    (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.km || 0) - (a.km || 0)),
  )[0];
  if (!last) return { state: 'unset' };
  const kl = t.everyKm && last.km != null ? last.km + t.everyKm - odo : null,
    nd = t.every ? addTo(last.date, t.every, t.unit) : null,
    dl = nd ? days(now, nd) : null;
  const f = Math.max(kl != null ? 1 - kl / t.everyKm : 0, nd ? days(last.date, now) / Math.max(1, days(last.date, nd)) : 0);
  return fin({
    last,
    kl,
    dl,
    f: Math.max(0, f),
    state: (kl != null && kl <= 0) || (dl != null && dl <= 0) ? 'over' : f >= 0.85 ? 'soon' : 'ok',
  });
}
/** A vehicle's reminders that are not finished, most urgent first: [{ t: the reminder, r: how it stands }] */
export function jobs(vehicle, items, now) {
  const rs = readings(vehicle, items),
    perDay = rate(rs, now, vehicle.monthly),
    odo = Math.max(...rs.map((r) => r.km), kmOn(now, rs, perDay)),
    svcs = items.filter((x) => x.kind === 'svc');
  return items
    .filter((x) => x.kind === 'task')
    .map((t) => ({ t, r: due(t, svcs, odo, now, perDay) }))
    .filter((x) => x.r.state !== 'done')
    .sort((a, b) => (b.r.f ?? -1) - (a.r.f ?? -1));
}
export function leftText(r) {
  // For an overdue job, name only the limit that has passed.
  if (r.state === 'over') r = { kl: r.kl <= 0 ? r.kl : null, dl: r.dl <= 0 ? r.dl : null };
  const nf = (n) => n.toLocaleString('en-IN'),
    p = [];
  if (r.kl != null) p.push(r.kl > 0 ? nf(r.kl) + ' km left' : r.kl === 0 ? 'due at this km' : nf(-r.kl) + ' km over');
  if (r.dl != null)
    p.push(
      r.dl > 0
        ? r.dl + (r.dl === 1 ? ' day left' : ' days left')
        : r.dl === 0
          ? 'due today'
          : -r.dl + (r.dl === -1 ? ' day over' : ' days over'),
    );
  return p.join(' or ');
}
