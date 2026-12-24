import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/index.js';
import { config } from '../src/config.js';
import { expireFood } from '../src/modules/event-food.js';
import { freshApp, client, guestToken } from './helpers.js';

let app: FastifyInstance;
let staff: ReturnType<typeof client>, nour: ReturnType<typeof client>, open: ReturnType<typeof client>;
let venueId = '', slug = '', eventId = '';
const ids: Record<string, string> = {}, link: Record<string, string> = {};
const ef = (p = '') => `/api/venues/${venueId}/food-events${p}`;
const g = (p = '') => `/api/public/food/${slug}${p}`;
const vd = (v: string, p = '') => `/api/vendor/${link[v]}${p}`;
const tokenOf = (url: string) => url.split('/v/')[1];
const line = (itemId: string, qty = 1, more: object = {}) => ({ itemId, qty, ...more });
const order = (items: object[], more: object = {}) => nour.post(g('/orders'), { name: 'Nour Adel', pay: 'stand', items, ...more });
const view = async (token: string) => (await open.get(`/api/public/food-order/${token}`)).body;
const paid = (url: string) => app.inject({ method: 'POST', url: `/dev/pay/${url.split('/dev/pay/')[1]}`, payload: { result: 'paid' } });
const stock = async (v: string, id: string) => (await open.get(vd(v))).body.items.find((i: any) => i.id === id).stock;

beforeAll(async () => {
  app = await freshApp();
  staff = client(app); nour = client(app); open = client(app);
  await staff.login('admin@xtra.eg', 'admin1234');
  const made = (await staff.post('/api/admin/venues', { name: 'Sahel Park', features: ['reservations'], owner: { name: 'Owner', email: 'owner@s.eg', password: 'password1' } })).body.venue;
  venueId = made.id;
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => { await app.close(); await pool.end(); });

describe('setting an event up', () => {
  it('is off until the venue has it in its package', async () => {
    expect((await staff.get(ef())).body.error).toBe('feature_off');
    const r = await staff.patch(`/api/admin/venues/${venueId}`, { features: ['reservations', 'event_food'] });
    expect(r.status).toBe(200);
    await staff.login('owner@s.eg', 'password1');
    expect((await staff.get(ef())).body).toEqual([]);
  });

  it('opens only once a vendor has a menu', async () => {
    const e = (await staff.post(ef(), { name: 'Food Festival', startsAt: new Date().toISOString() })).body;
    eventId = e.id; slug = e.slug;
    expect((await staff.patch(ef(`/${eventId}`), { open: true })).body.error).toBe('no_menu');
    for (const n of ['Grill', 'Juice']) {
      const v = (await staff.post(ef(`/${eventId}/vendors`), { name: n })).body;
      ids[n] = v.id; link[n] = tokenOf(v.url);
    }
    // The vendor adds its own menu, with no account.
    ids.burger = (await open.post(vd('Grill', '/items'), { category: 'Burgers', name: 'Burger', price: 20000, stock: 5, options: [{ name: 'Size', required: true, choices: [{ name: 'Single' }, { name: 'Double', price: 5000 }] }] })).body.id;
    ids.fries = (await open.post(vd('Grill', '/items'), { category: 'Sides', name: 'Fries', price: 5000 })).body.id;
    ids.mango = (await open.post(vd('Juice', '/items'), { category: 'Juice', name: 'Mango', price: 6000 })).body.id;
    expect((await staff.patch(ef(`/${eventId}`), { open: true, payOnline: true, feeBps: 1000, toTable: true })).body.open).toBe(true);
    expect((await staff.patch(ef(`/${eventId}`), { payOnline: false, payStand: false })).status).toBe(400);
  });

  it('keeps each vendor to its own stand', async () => {
    expect((await open.patch(vd('Juice', `/items/${ids.burger}`), { price: 1 })).status).toBe(404);
    expect((await open.get('/api/vendor/nope')).status).toBe(404);
    expect((await open.get(ef())).status).toBe(401);
  });

  it('serves the guest page and the vendor page', async () => {
    const p = await open.get(`/f/${slug}`);
    expect(p.body).toContain('Order food · Food Festival');
    expect((await open.get(`/v/${link.Grill}`)).body).toContain('/web/vendor.js');
  });
});

describe('ordering', () => {
  let first = '';

  it('needs the guest\'s number first', async () => {
    expect((await open.post(g('/orders'), { name: 'X', pay: 'stand', items: [line(ids.fries)] })).status).toBe(401);
    nour.setToken(await guestToken(app, '+201012345678'));
  });

  it('splits one order between vendors, each with its own number', async () => {
    const r = await order([line(ids.burger, 2, { options: [{ group: 'Size', name: 'Double' }], note: 'No onions' }), line(ids.mango)], { table: '12' });
    expect(r.status).toBe(201);
    expect(r.body.checkoutUrl).toBeNull();
    first = r.body.token;
    const c = await view(first);
    expect(c.orders).toHaveLength(2);
    expect(new Set(c.orders.map((o: any) => o.code)).size).toBe(2);
    expect(c.orders.find((o: any) => o.vendor === 'Grill')).toMatchObject({ status: 'new', subtotal: 50000, fee: 5000, total: 55000, table: '12', paid: false });
    expect(c.total).toBe(55000 + 6600);
    const grill = (await open.get(vd('Grill'))).body;
    expect(grill.orders).toHaveLength(1);
    expect(grill.orders[0]).toMatchObject({ guest: 'Nour Adel', phone: '+201012345678' });
    expect(grill.orders[0].items[0]).toMatchObject({ name: 'Burger', extras: 'Double', note: 'No onions', qty: 2 });
    expect(await stock('Grill', ids.burger)).toBe(3);
  });

  it('refuses what it can\'t serve', async () => {
    expect((await order([line(ids.burger)])).status).toBe(400); // no size picked
    const big = { options: [{ group: 'Size', name: 'Single' }] };
    expect((await order([line(ids.burger, 4, big)])).body.error).toBe('low_stock');
    await open.post(vd('Juice', '/status'), { status: 'closed' });
    expect((await order([line(ids.mango)])).body.error).toBe('vendor_closed');
    await open.post(vd('Juice', '/status'), { status: 'open' });
    await open.patch(vd('Grill', `/items/${ids.fries}`), { active: false });
    expect((await order([line(ids.fries)])).body.error).toBe('sold_out');
    await open.patch(vd('Grill', `/items/${ids.fries}`), { active: true });
    await staff.patch(ef(`/${eventId}`), { open: false });
    expect((await order([line(ids.fries)])).body.error).toBe('closed');
    await staff.patch(ef(`/${eventId}`), { open: true });
  });

  it('never orders twice for one tap, even at the same moment', async () => {
    const send = () => app.inject({ method: 'POST', url: g('/orders'), headers: { authorization: `Bearer ${tok}`, 'idempotency-key': 'same-tap-123' }, payload: { name: 'Nour', pay: 'stand', items: [line(ids.fries)] } });
    const tok = await guestToken(app, '+201012345678');
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.statusCode).toBe(201);
    expect(b.json().token).toBe(a.json().token);
    expect((await view(a.json().token)).orders).toHaveLength(1);
  });

  it('never sells the last one twice', async () => {
    const one = (await open.post(vd('Juice', '/items'), { category: 'Juice', name: 'Last one', price: 1000, stock: 1 })).body.id;
    const r = await Promise.all([order([line(one)]), order([line(one)])]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await stock('Juice', one)).toBe(0);
  });

  it('tells the guest once when it is ready, and counts the cash when it is handed over', async () => {
    const o = (await view(first)).orders.find((x: any) => x.vendor === 'Grill');
    const move = (to: string, v = 'Grill') => open.post(vd(v, `/orders/${o.id}/move`), { to });
    expect((await move('preparing', 'Juice')).status).toBe(404);
    await db.update(schema.guests).set({ email: 'nour@example.com' });
    for (const to of ['preparing', 'ready', 'preparing', 'ready']) expect((await move(to)).status).toBe(200);
    await vi.waitFor(async () => {
      const m = await db.select().from(schema.messages).where(sql`${schema.messages.body} like ${`%${o.code}%`} and ${schema.messages.body} ilike '%ready%'`);
      expect(m.length).toBe(1);
    });
    await move('done');
    expect((await view(first)).orders.find((x: any) => x.id === o.id)).toMatchObject({ status: 'done', paid: true });
    expect((await open.get(vd('Grill'))).body.sales.stand).toBe(50000);
    expect((await open.post(vd('Grill', `/orders/${o.id}/cancel`), {})).status).toBe(409);
  });
});

describe('paying online', () => {
  const single = { options: [{ group: 'Size', name: 'Single' }] };

  it('reaches the vendor only once it is paid', async () => {
    const before = (await open.get(vd('Juice'))).body.orders.length;
    const r = (await order([line(ids.mango)], { pay: 'online' })).body;
    expect(r.checkoutUrl).toContain('/dev/pay/');
    expect((await view(r.token)).orders[0].status).toBe('unpaid');
    expect((await open.get(vd('Juice'))).body.orders).toHaveLength(before);
    // Asking to pay again opens the same page, so nobody pays twice.
    expect((await open.post(`/api/public/food-order/${r.token}/pay`)).body.checkoutUrl).toBe(r.checkoutUrl);
    await paid(r.checkoutUrl);
    expect((await view(r.token)).orders[0]).toMatchObject({ status: 'new', paid: true });
    expect((await open.get(vd('Juice'))).body.orders).toHaveLength(before + 1);
    expect((await open.post(`/api/public/food-order/${r.token}/pay`)).status).toBe(409);
  });

  it('gives the stock back when nobody pays, and still honours a late payment', async () => {
    const had = await stock('Grill', ids.burger);
    const r = (await order([line(ids.burger, 1, single)], { pay: 'online' })).body;
    expect(await stock('Grill', ids.burger)).toBe(had - 1);
    expect(await expireFood()).toBe(0);
    await expireFood(new Date(Date.now() + 21 * 60_000));
    expect(await stock('Grill', ids.burger)).toBe(had);
    expect((await view(r.token)).orders[0]).toMatchObject({ status: 'cancelled', expired: true, refundDue: false });
    await paid(r.checkoutUrl);
    expect((await view(r.token)).orders[0]).toMatchObject({ status: 'new', paid: true, expired: false });
    expect(await stock('Grill', ids.burger)).toBe(had - 1);
  });

  it('sends the money of a cancelled order back, that vendor\'s part only', async () => {
    const r = (await order([line(ids.fries), line(ids.mango)], { pay: 'online' })).body;
    await paid(r.checkoutUrl);
    const f = (await view(r.token)).orders.find((o: any) => o.vendor === 'Grill');
    expect((await open.post(vd('Grill', `/orders/${f.id}/cancel`), { reason: 'Something ran out' })).body).toEqual({ cancelled: true, refunded: true, refundFailed: false });
    const c = await view(r.token);
    expect(c.orders.find((o: any) => o.vendor === 'Grill')).toMatchObject({ status: 'cancelled', refunded: true, refundDue: false });
    expect(c.orders.find((o: any) => o.vendor === 'Juice').status).toBe('new');
    const rows = await db.select().from(schema.refunds).where(eq(schema.refunds.refId, f.id));
    expect(rows.map((x) => x.amount)).toEqual([5500]);
  });

  it('keeps a refund that failed for staff to try again', async () => {
    const r = (await order([line(ids.fries)], { pay: 'online' })).body;
    await paid(r.checkoutUrl);
    const o = (await view(r.token)).orders[0];
    const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, r.checkoutUrl.split('/dev/pay/')[1]));
    await db.update(schema.payments).set({ providerTxnId: '777' }).where(eq(schema.payments.id, p.id));
    const keys = { ...config.paymob };
    Object.assign(config.paymob, { secretKey: 'sk', publicKey: 'pk' });
    try {
      vi.stubGlobal('fetch', async () => new Response('no', { status: 400 }));
      expect((await staff.post(ef(`/${eventId}/orders/${o.id}/cancel`), { reason: 'Rain' })).body).toMatchObject({ refunded: false, refundFailed: true });
      expect((await staff.get(ef(`/${eventId}`))).body.orders.find((x: any) => x.id === o.id).refundDue).toBe(true);
      expect((await staff.post(ef(`/${eventId}/orders/${o.id}/refund`))).status).toBe(502);
      vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 9, success: true }), { status: 200 }));
      expect((await staff.post(ef(`/${eventId}/orders/${o.id}/refund`))).body).toEqual({ refunded: true });
      expect((await staff.post(ef(`/${eventId}/orders/${o.id}/refund`))).status).toBe(409);
    } finally { Object.assign(config.paymob, keys); }
  });

  it('counts online food in what XTRA owes the venue', async () => {
    const t = (await staff.get(`/api/venues/${venueId}/billing`)).body.settlement;
    // mango 66, burger 220, fries + mango 121, fries 55
    expect(t.food).toBe(6600 + 22000 + 12100 + 5500);
    expect(t.refunds).toBe(5500 + 5500);
    expect(t.owed).toBe(t.food - t.refunds);
  });
});

describe('running it', () => {
  it('adds up what each vendor sold', async () => {
    const d = (await staff.get(ef(`/${eventId}`))).body;
    const juice = d.vendors.find((v: any) => v.name === 'Juice');
    expect(juice).toMatchObject({ orders: 4, sales: 6000 * 3 + 1000, online: 12000 });
    expect(d.totals.sales).toBe(d.vendors.reduce((s: number, v: any) => s + v.sales, 0));
  });

  it('stops an old vendor link', async () => {
    const old = link.Grill;
    link.Grill = tokenOf((await staff.post(ef(`/${eventId}/vendors/${ids.Grill}/new-link`))).body.url);
    expect((await open.get(`/api/vendor/${old}`)).status).toBe(404);
    expect((await open.get(vd('Grill'))).status).toBe(200);
  });

  it('copies vendors and menus to the next event, with new links', async () => {
    const e = (await staff.post(ef(), { name: 'Next one', startsAt: new Date().toISOString(), copyFrom: eventId })).body;
    const d = (await staff.get(ef(`/${e.id}`))).body;
    expect(d.vendors.map((v: any) => [v.name, v.items])).toEqual([['Grill', 2], ['Juice', 2]]);
    expect(tokenOf(d.vendors[0].url)).not.toBe(link.Grill);
    expect((await open.get(`/api/vendor/${tokenOf(d.vendors[0].url)}`)).body.items.every((i: any) => i.active && i.stock === null)).toBe(true);
    expect((await staff.del(ef(`/${e.id}`))).status).toBe(200);
    expect((await staff.del(ef(`/${eventId}`))).body.error).toBe('has_orders');
  });

  it('closes everything when the package is switched off', async () => {
    const admin = client(app);
    await admin.login('admin@xtra.eg', 'admin1234');
    await admin.patch(`/api/admin/venues/${venueId}`, { features: ['reservations'] });
    expect((await open.get(g())).status).toBe(404);
    expect((await open.get(vd('Grill'))).status).toBe(404);
  });
});
