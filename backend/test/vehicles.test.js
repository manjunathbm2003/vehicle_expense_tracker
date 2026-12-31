import test from 'node:test';
import assert from 'node:assert/strict';
import { item } from '../src/schemas.js';
import { MODELS, START, TYPES } from '../../frontend/js/vehicles.js';

const base = { kind: 'bike', name: 'Swift', odo: 100, odoDate: '2026-01-01', monthly: 600 };
test('vehicles keep their type, brand and model, and old ones still pass', () => {
  const car = { ...base, type: 'car', brand: 'Maruti Suzuki', model: 'Swift' };
  assert.deepEqual(item.parse(car), car);
  assert.deepEqual(item.parse(base), base);
  assert.equal(item.safeParse({ ...base, type: 'boat' }).success, false);
});
test('every listed vehicle and starting reminder can be saved', () => {
  for (const [type] of TYPES) {
    for (const [brand, models] of Object.entries(MODELS[type])) {
      assert.ok(models.length, brand);
      assert.equal(new Set(models).size, models.length, brand + ' has a duplicate');
      for (const model of models) item.parse({ ...base, type, brand, model, name: `${brand} ${model}` });
    }
    for (const t of START[type]) assert.ok(t.name && (t.km || t.every), t.name);
  }
  assert.ok(!START.car.some((t) => /chain/i.test(t.name)));
});
