// Turns one typed, spoken or pasted line into an entry. Runs on the device, no AI needed.
//   "500"  "500 840 full"  "petrol 510 at 9089 km"  "chain lube 120"  "wish crash guard 1800"
import { expandOdo } from './calc.js';
const FUEL = /\b(petrol|diesel|fuel|filled|fill|full tank|tank|hpcl|iocl|bpcl|indian ?oil|bharat petroleum|hindustan petroleum|nayara|shell)\b/;
const DULL = new Set(['change', 'check', 'replacement', 'renewal', 'and', 'bike', 'car', 'general', 'the', 'certificate']);
const words = (s) => (s.toLowerCase().match(/[a-z]+/g) || []).map((w) => (w.length > 3 && !w.endsWith('ss') ? w.replace(/s$/, '') : w));

export function matchTasks(text, tasks) {
  let left = new Set(words(text).filter((w) => !DULL.has(w)));
  const out = [];
  for (;;) {
    let best = null;
    for (const t of tasks) {
      if (out.includes(t.id)) continue;
      const k = words(t.name).filter((w) => !DULL.has(w)),
        hit = k.filter((w) => left.has(w));
      if (hit.length && (!best || hit.length > best.hit.length || (hit.length === best.hit.length && hit.length / k.length > best.f)))
        best = { id: t.id, hit, f: hit.length / k.length };
    }
    if (!best) return out;
    out.push(best.id);
    best.hit.forEach((w) => left.delete(w));
  }
}

export function parseQuick(input, { lastOdo = 0, tasks = [] } = {}) {
  const raw = input.trim();
  if (!raw) return null;
  let s = raw.toLowerCase().replace(/(\d),(?=\d)/g, '$1');
  const r = { amt: null, l: null, price: null, km: null, full: /\bfull\b/.test(s), yesterday: /\byesterday\b/.test(s) };
  const take = (re, key) => {
    const m = s.match(re);
    if (m) {
      r[key] = +m[1];
      s = s.replace(m[0], ' ');
    }
  };
  take(/(?:@|\bat)\s*(\d+(?:\.\d+)?)\s*(?:\/|per)\s*(?:l|lt|ltr|litre|liter)\b/, 'price');
  take(/@\s*(\d+(?:\.\d+)?)/, 'price');
  take(/(\d+(?:\.\d+)?)\s*(?:\/|per)\s*(?:l|lt|ltr|litre|liter)\b/, 'price');
  take(/(\d+(?:\.\d+)?)\s*(?:l|lt|ltrs?|litres?|liters?)\b/, 'l');
  take(/(\d+)\s*(?:kms?|kilomet(?:er|re)s?)\b/, 'km');
  take(/(?:₹|\brs\.?|\binr\.?)\s*(\d+(?:\.\d+)?)/, 'amt');
  take(/(\d+(?:\.\d+)?)\s*(?:rupees|rs|\/-)/, 'amt');
  // A pasted bank or UPI message is full of other numbers, so only a marked amount counts there.
  r.pasted = raw.length > 60;
  if (!r.pasted)
    for (const n of (s.match(/\d+(?:\.\d+)?/g) || []).map(Number)) {
      if (r.km == null && lastOdo >= 1000 && Number.isInteger(n) && n >= lastOdo) r.km = n;
      else if (r.amt == null) r.amt = n;
      else if (r.km == null && Number.isInteger(n) && n >= 100) r.km = n;
    }
  if (r.km != null) r.km = expandOdo(r.km, lastOdo);
  const label = raw
    .replace(/[₹@]|\b(rs|inr|km|kms|yesterday|rupees)\b\.?|\/-|\d[\d,.]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const w = label.match(/^(?:wish(?:list)?|want|buy)\b\s*(?:to buy|for)?\s*(.+)$/i);
  if (w) return { kind: 'wish', name: w[1], price: r.amt };
  if (FUEL.test(s) || !label || /^full$/i.test(label)) return { kind: 'fuel', ...r };
  if (/^(odo|odometer|reading)$/i.test(label) || (r.km != null && r.amt == null && !label))
    return { kind: 'odo', km: r.km ?? r.amt, yesterday: r.yesterday };
  if (r.pasted) return { kind: 'svc', cost: r.amt, title: '', tasks: [], pasted: true };
  return {
    kind: 'svc',
    cost: r.amt,
    km: r.km,
    title: label[0].toUpperCase() + label.slice(1),
    tasks: matchTasks(label, tasks),
    yesterday: r.yesterday,
  };
}
