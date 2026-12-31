import { z } from 'zod';
import { pushAddress } from './push.js';

// Postgres cannot store a NUL character.
const text = (max) =>
  z
    .string()
    .max(max)
    .regex(/^[^\0]*$/);
const id = z.string().regex(/^[\w-]{1,80}$/);
const date = z.iso.date();
const km = z.number().min(0).max(1e7);
const money = z.number().min(0).max(1e8);
const maybe = (t) => t.nullish();

export const itemId = id;
export const item = z.discriminatedUnion('kind', [
  // "bike" means any vehicle. Entries from before cars were supported have no type.
  z.object({
    kind: z.literal('bike'),
    type: maybe(z.enum(['bike', 'car'])),
    brand: maybe(text(30)),
    model: maybe(text(40)),
    name: text(60).min(1),
    odo: km,
    odoDate: date,
    monthly: maybe(km),
  }),
  z.object({ kind: z.literal('odo'), bike: id, date, km }),
  z.object({
    kind: z.literal('fuel'),
    bike: id,
    date,
    km: maybe(km),
    amt: money.positive(),
    l: z.number().positive().max(1000),
    full: z.boolean(),
    missed: z.boolean(),
    at: maybe(z.number()),
  }),
  z.object({
    kind: z.literal('svc'),
    bike: id,
    date,
    km: maybe(km),
    kmEst: maybe(z.boolean()),
    title: text(200).min(1),
    cost: money,
    cat: text(40),
    tasks: z.array(id).max(100),
    shop: text(100),
    note: text(300),
    wish: maybe(id),
  }),
  z.object({
    kind: z.literal('task'),
    bike: id,
    name: text(80).min(1),
    note: maybe(text(200)),
    everyKm: maybe(km),
    every: maybe(z.number().int().positive().max(10000)),
    unit: maybe(z.enum(['days', 'months'])),
    baseDate: maybe(date),
    baseKm: maybe(km),
    once: maybe(z.boolean()),
    dueKm: maybe(km),
    dueDate: maybe(date),
  }),
  z.object({
    kind: z.literal('wish'),
    bike: id,
    name: text(80).min(1),
    price: maybe(money),
    pri: z.number().int().min(1).max(3),
    note: maybe(text(200)),
  }),
]);

export const login = z.object({
  email: z
    .email()
    .max(200)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(10).max(200),
});
export const feedback = z.object({ kind: z.enum(['idea', 'bug', 'other']), message: text(2000).trim().min(1) });
export const settings = z
  .object({ updates: z.boolean().optional(), remind: z.boolean().optional() })
  .refine((s) => s.updates !== undefined || s.remind !== undefined);
export const device = z.object({
  endpoint: z.string().max(1000).refine(pushAddress),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}=?$/), auth: z.string().regex(/^[\w-]{22}={0,2}$/) }),
});
export const appLogin = z.object({ code: z.string().regex(/^[0-9a-f]{64}$/), key: z.string().regex(/^[0-9a-f]{64}$/) });
export const deviceAddress = z.object({ endpoint: text(1000) });
export const unsubscribe = z.object({ u: z.uuid() });
export const photos = z.object({ jobs: z.array(text(80)).max(100), images: z.array(z.base64().max(3_000_000)).min(1).max(4) });
