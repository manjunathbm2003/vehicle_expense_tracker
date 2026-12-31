import test from 'node:test';
import assert from 'node:assert/strict';
import { addTo, dateAt, due, expandOdo, kmOn, mileage, rate, readings } from '../../frontend/js/calc.js';
import { parseQuick } from '../../frontend/js/quick.js';

const f = (date, km, l, full = false, missed = false) => ({ id: date, date, km, l, full, missed });
test('mileage', () => {
  // A part fill with no odometer reading still counts as petrol used.
  assert.equal(mileage([f('2026-01-01', 1000, 9, true), f('2026-01-05', null, 4), f('2026-01-09', 1500, 6, true)]).avg, 50);
  assert.equal(mileage([f('2026-01-01', 1000, 9, true), f('2026-01-05', 1500, 5, true, true), f('2026-01-09', 1900, 8, true)]).avg, 50);
  const e = mileage([f('2026-01-01', 1000, 2), f('2026-01-05', null, 2), f('2026-01-09', 1200, 9)]);
  assert.equal(e.avg, null);
  assert.equal(e.est.kmpl, 50);
});
test('odometer guesses', () => {
  const rs = readings({ odo: 9110, odoDate: '2026-12-31' }, [
    { kind: 'svc', km: 5449, date: '2026-10-14' },
    { kind: 'svc', km: 99999, kmEst: true, date: '2026-12-30' },
  ]);
  assert.equal(Math.round(rate(rs, '2026-12-31')), 47);
  assert.equal(dateAt(8600, rs), '2026-12-20');
  assert.equal(dateAt(9500, rs), null);
  assert.equal(kmOn('2027-01-10', rs, 47), 9580);
  assert.equal(kmOn('2026-10-14', rs, 47), 5449);
  assert.equal(rate([{ km: 5, date: '2026-12-31' }], '2026-12-31', 600), 20);
});
test('short odometer entry', () => {
  for (const [v, last, want] of [
    [840, 21560, 21840],
    [120, 21560, 22120],
    [1840, 21560, 21840],
    [21840, 21560, 21840],
    [84, 21560, 84],
    [500, 950, 500],
    [50, 9110, 50],
  ])
    assert.equal(expandOdo(v, last), want);
});
test('reminders', () => {
  const chain = { id: 'c', everyKm: 500, every: 15, unit: 'days', baseKm: 1000, baseDate: '2026-01-01' };
  assert.equal(due(chain, [], 1400, '2026-01-17', 10).state, 'over');
  assert.equal(due(chain, [{ tasks: ['c'], km: 1400, date: '2026-01-17' }], 1400, '2026-01-17', 10).kl, 500);
  assert.equal(due({ id: 'n', everyKm: 5 }, [], 1, '2026-01-01', 1).state, 'unset');
  assert.equal(addTo('2026-01-31', 1, 'months'), '2026-02-28');
});
test('one line entry', () => {
  const tasks = [
    'Engine oil change',
    'General service',
    'Chain wash and lube',
    'Brake pads check',
    'Brake fluid change',
    'Bike wash',
    'Tyre tread check',
  ].map((name, i) => ({ id: i, name }));
  const p = (s) => parseQuick(s, { lastOdo: 21560, tasks });
  const has = (s, want) => {
    const r = p(s);
    for (const k in want) assert.deepEqual(r[k], want[k], s + ': ' + k);
  };
  has('500', { kind: 'fuel', amt: 500, km: null, full: false });
  has('500 840 full', { kind: 'fuel', amt: 500, km: 21840, full: true });
  has('petrol ₹1,050 at 21,900 km full tank', { kind: 'fuel', amt: 1050, km: 21900, full: true });
  has('4.64 l petrol @ 109.9', { kind: 'fuel', l: 4.64, price: 109.9, amt: null });
  has('chain lube 120', { kind: 'svc', cost: 120, tasks: [2] });
  has('wash 130 yesterday', { kind: 'svc', cost: 130, tasks: [5], yesterday: true });
  has('brake fluid 300 22000 km', { kind: 'svc', cost: 300, km: 22000, tasks: [4] });
  has('puncture 100', { kind: 'svc', cost: 100, tasks: [], title: 'Puncture' });
  has('wish crash guard 1800', { kind: 'wish', name: 'crash guard', price: 1800 });
  has('Rs.510.00 debited from A/c XX1234 on 31-12-26 to INDIAN OIL ref 636512345678', { kind: 'fuel', amt: 510, km: null, pasted: true });
  has('odo 21900', { kind: 'odo', km: 21900 });
  assert.equal(p('  '), null);
});
