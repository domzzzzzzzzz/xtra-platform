import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, like } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db, pool, schema } from '../src/db/index.js';
import { priceNow, priceRuns } from '../src/lib/pricing.js';
import { runUnfinished } from '../src/modules/unfinished.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId: string, ev: string, floor: string, tables: string, seatIds: string[];
let parking: string, drinks: string;
const v = () => `/api/venues/${venueId}`;
const buyer = (n: number, opt = false) => ({ firstName: 'Nour', lastName: 'Fahmy', email: `g${n}@example.com`, phone: `0106666${String(n).padStart(4, '0')}`, whatsappOptIn: opt, emailOptIn: opt });
const hold = (items: unknown[]) => api.post(`/api/public/events/${ev}/hold`, { items });
const checkout = async (code: string, n: number, opt = false) => (await api.post(`/api/public/orders/${code}/checkout`, { buyer: buyer(n, opt) })).body;
const pay = (url: string) => app.inject({ method: 'POST', url: `/dev/pay/${url.split('/').pop()}`, payload: { result: 'paid' } });
const order = async (code: string) => (await api.get(`/api/public/orders/${code}`)).body;
const early = { name: 'Early bird', price: 30000, until: null, qty: 3 };
const zones = (phases?: unknown[]) => [
  { ...(floor ? { id: floor } : {}), name: 'Floor', kind: 'standing', price: 50000, capacity: 40, x: 0, y: 0, w: 10, h: 4, ...(phases ? { phases } : {}) },
  { ...(tables ? { id: tables } : {}), name: 'VIP', kind: 'table', price: 100000, x: 0, y: 0, w: 10, h: 4, phases: [{ name: 'First table', price: 80000, until: null, qty: 1 }],
    seats: [1, 2].map((n, i) => ({ ...(seatIds ? { id: seatIds[i] } : {}), label: `T${n}`, seats: 4 })) },
];

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Lumen Rooftop', owner: { name: 'Owner', email: 'owner@lumen.eg', password: 'password1' } })).body.venue.id;
  await api.login('owner@lumen.eg', 'password1');
  // Tonight, so the door can let people in.
  ev = (await api.post(`${v()}/events`, { title: 'Big Night', startsAt: new Date().toISOString(), maxPerOrder: 20 })).body.id;
  const map = await api.put(`${v()}/events/${ev}/map`, { zones: zones([early]) });
  expect(map.status).toBe(200);
  floor = map.body.zones.find((z: any) => z.name === 'Floor').id;
  tables = map.body.zones.find((z: any) => z.name === 'VIP').id;
  seatIds = map.body.seats.map((s: any) => s.id);
  await api.patch(`${v()}/events/${ev}`, { status: 'published' });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Price steps', () => {
  const z = { price: 50000, phases: [{ name: 'Early', price: 30000, until: '2027-01-01T00:00:00Z', qty: 10 }, { name: 'Second', price: 40000, until: null, qty: 20 }] };
  it('moves on when the date passes or the number is sold', () => {
    const before = new Date('2026-12-30T00:00:00Z'), after = new Date('2027-01-02T00:00:00Z');
    expect(priceNow(z, 0, before)).toEqual({ price: 30000, phase: { name: 'Early', until: '2027-01-01T00:00:00Z', left: 10, next: 40000 } });
    expect(priceNow(z, 10, before).price).toBe(40000);
    expect(priceNow(z, 0, after)).toMatchObject({ price: 40000, phase: { name: 'Second', left: 20, next: 50000 } });
    expect(priceNow(z, 20, after)).toEqual({ price: 50000, phase: null });
    expect(priceRuns(z, 8, 15, before)).toEqual([{ qty: 2, unitPrice: 30000 }, { qty: 10, unitPrice: 40000 }, { qty: 3, unitPrice: 50000 }]);
  });

  it('guests see and pay the price of the moment, split when an order crosses a step', async () => {
    const pub = (await api.get(`/api/public/events/${ev}`)).body;
    const z0 = pub.zones.find((x: any) => x.id === floor);
    expect(z0).toMatchObject({ price: 30000, phase: { name: 'Early bird', left: 3, next: 50000 } });
    expect(z0.phases).toBeUndefined();
    expect(pub.priceFrom).toBe(30000);

    const a = await hold([{ zoneId: floor, qty: 2 }]);
    expect(a.body.totals.tickets).toBe(60000);
    // One early ticket left: the second one of this order is at the regular price.
    const b = await hold([{ zoneId: floor, qty: 2 }]);
    expect(b.body.totals.tickets).toBe(80000);
    expect(b.body.lines.map((l: any) => [l.qty, l.unitPrice]).sort()).toEqual([[1, 30000], [1, 50000]]);
    // Changing your own pick does not push you out of your own step.
    const a2 = await api.put(`/api/public/orders/${a.body.code}/items`, { items: [{ zoneId: floor, qty: 1 }] });
    expect(a2.body.totals.tickets).toBe(30000);
    for (const x of [a, b]) await api.post(`/api/public/orders/${x.body.code}/release`);

    // Tables: a step counts tables, the price is per seat.
    const t = await hold([{ zoneId: tables, seatId: seatIds[0] }, { zoneId: tables, seatId: seatIds[1] }]);
    expect(t.body.totals.tickets).toBe(4 * 80000 + 4 * 100000);
    await api.post(`/api/public/orders/${t.body.code}/release`);
  });

  it('invitations do not use up the early price, and a map saved without steps keeps them', async () => {
    await api.post(`${v()}/events/${ev}/invites`, { zoneId: floor, qty: 3, firstName: 'Mona', email: 'mona@example.com', channels: ['email'] });
    expect((await api.put(`${v()}/events/${ev}/map`, { zones: zones() })).status).toBe(200);
    const z0 = (await api.get(`/api/public/events/${ev}`)).body.zones.find((x: any) => x.id === floor);
    expect(z0).toMatchObject({ price: 30000, phase: { left: 3 } });
    // Staff still see the regular price and the steps.
    const mine = (await api.get(`${v()}/events`)).body[0].zones.find((x: any) => x.id === floor);
    expect(mine).toMatchObject({ price: 50000, nowPrice: 30000, phases: [early] });
    expect((await api.put(`${v()}/events/${ev}/map`, { zones: zones([{ name: 'Endless', price: 100 }]) })).status).toBe(400);
  });
});

describe('Add-ons', () => {
  it('are sold with the ticket, once each, up to the stock; a promo code leaves them alone', async () => {
    const saved = await api.put(`${v()}/events/${ev}/addons`, { addons: [{ name: 'Parking', price: 10000, stock: 2 }, { name: 'Drinks package', price: 20000, maxPerOrder: 4 }] });
    [parking, drinks] = saved.body.map((a: any) => a.id);
    await api.post(`${v()}/promos`, { code: 'HALF', percentOff: 50 });
    const h = (await hold([{ zoneId: floor, qty: 1 }])).body;
    const put = (items: unknown[]) => api.put(`/api/public/orders/${h.code}/addons`, { items });
    expect((await put([{ addonId: parking, qty: 3 }])).body.message).toContain('Only 2 left');
    expect((await put([{ addonId: drinks, qty: 5 }])).status).toBe(400);
    await api.post(`/api/public/orders/${h.code}/promo`, { code: 'HALF' });
    const o = (await put([{ addonId: parking, qty: 2 }, { addonId: drinks, qty: 1 }])).body;
    // 300 ticket at half price + 400 of add-ons; 5% fee and 14% VAT on the fee.
    expect(o.totals).toMatchObject({ tickets: 30000, addons: 40000, discount: 15000, fee: 2750, feeVat: 385, total: 58135 });
    // Held by this guest: nobody else can take the parking.
    expect((await api.get(`/api/public/events/${ev}`)).body.addons[0]).toMatchObject({ name: 'Parking', left: 0, max: 0 });
    // Changing seats keeps the add-ons (and drops the code, as before).
    const moved = await api.put(`/api/public/orders/${h.code}/items`, { items: [{ zoneId: floor, qty: 2 }] });
    expect(moved.body.totals).toMatchObject({ tickets: 60000, addons: 40000, discount: 0 });

    // Opens the payment page, then takes the drinks off and pays the page that was already open.
    const c = await checkout(h.code, 1);
    expect(c.order.totals.total).toBe(100000 + 5000 + 700);
    await put([{ addonId: parking, qty: 1 }]);
    await pay(c.checkoutUrl);
    const done = await order(h.code);
    expect(done.status).toBe('paid');
    expect(done.addons.map((a: any) => [a.name, a.qty])).toEqual([['Drinks package', 1], ['Parking', 2]]);
    expect(done.totals.total).toBe(105700);
    const [mail] = await db.select().from(schema.messages).where(eq(schema.messages.to, 'g1@example.com'));
    expect(mail.body).toContain('2 × Parking');
  });

  it('an add-on slipped in after the payment page opened is not given for free', async () => {
    const h = (await hold([{ zoneId: floor, qty: 1 }])).body;
    const c = await checkout(h.code, 2);
    await api.put(`/api/public/orders/${h.code}/addons`, { items: [{ addonId: drinks, qty: 4 }] });
    await pay(c.checkoutUrl);
    const done = await order(h.code);
    expect(done).toMatchObject({ status: 'paid', addons: [] });
    expect(done.totals.total).toBe(c.order.totals.total);
  });

  it('show at the door until they are handed over', async () => {
    const [t] = await db.select({ qr: schema.tickets.qrToken }).from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId)).where(eq(schema.ticketOrders.buyerEmail, 'g1@example.com'));
    const scan = await api.post(`${v()}/checkin`, { token: t.qr });
    expect(scan.body).toMatchObject({ ok: true, extras: [{ name: 'Drinks package', qty: 1, givenAt: null }, { name: 'Parking', qty: 2 }] });
    const id = scan.body.extras[0].id;
    expect((await api.post(`${v()}/checkin/extras/${id}`, { given: true })).body.before).toBe(false);
    expect((await api.post(`${v()}/checkin/extras/${id}`, { given: true })).body.before).toBe(true);
    const row = (await api.get(`${v()}/events/${ev}/orders`)).body.find((o: any) => o.email === 'g1@example.com');
    expect(row.addons).toContainEqual({ name: 'Drinks package', qty: 1, given: true });
  });
});

describe('Door sales', () => {
  it('door staff sell on the spot: no fee, tickets in, money apart from what XTRA owes', async () => {
    await api.post(`${v()}/staff`, { name: 'Door', email: 'door@lumen.eg', password: 'password1', role: 'door' });
    const before = (await api.get(`${v()}/events/${ev}/sales`)).body;
    const door = client(app);
    await door.login('door@lumen.eg', 'password1');
    const sell = (b: object) => door.post(`${v()}/events/${ev}/door-sales`, { items: [{ zoneId: floor, qty: 2 }], method: 'cash', ...b });
    expect((await sell({})).body.error).toBe('door_sales_off');
    expect((await door.patch(`${v()}/events/${ev}`, { doorSales: true })).status).toBe(403);
    await api.patch(`${v()}/events/${ev}`, { doorSales: true });

    const s = await sell({ name: 'Omar Hany', phone: '01055554444', letIn: true, addons: [{ addonId: drinks, qty: 1 }] });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ total: 2 * 50000 + 20000, method: 'cash' });
    expect(s.body.tickets.map((t: any) => [t.name, t.in])).toEqual(expect.arrayContaining([['Omar Hany', true], ['Omar Hany +1', true]]));
    // No name, no number: the QR on the screen is the ticket.
    const quick = await sell({ items: [{ zoneId: floor, qty: 1 }], method: 'card' });
    expect(quick.body.tickets[0]).toMatchObject({ name: 'Guest', in: false });
    expect((await door.post(`${v()}/checkin`, { token: quick.body.tickets[0].qr })).body.ok).toBe(true);

    expect((await door.get(`${v()}/events/${ev}/door-sales`)).body).toMatchObject({ orders: 2, tickets: 3, total: 170000, cash: 120000, card: 50000, instapay: 0 });
    const after = (await api.get(`${v()}/events/${ev}/sales`)).body;
    expect(after.door).toBe(170000);
    expect(after.venuePayout).toBe(before.venuePayout);
    expect(after.fees).toBe(before.fees);
    // Too many: the count is shared with online.
    expect((await sell({ items: [{ zoneId: floor, qty: 19 }, { zoneId: floor, qty: 19 }] })).status).not.toBe(201);
    // The same sale sent twice is saved once.
    const again = () => app.inject({ method: 'POST', url: `${v()}/events/${ev}/door-sales`, headers: { 'idempotency-key': 'sale-1-abcdef', authorization: `Bearer ${tok}` }, payload: { items: [{ zoneId: floor, qty: 1 }], method: 'cash' } });
    const tok = (await door.login('door@lumen.eg', 'password1')).body.token;
    expect([(await again()).statusCode, (await again()).statusCode]).toEqual([201, 409]);
  });
});

describe('Finish your order', () => {
  it('reminds once, only guests who agreed, and only when nothing was bought', async () => {
    await api.patch(`${v()}/events/${ev}`, { startsAt: new Date(Date.now() + 5 * 86400_000).toISOString() });
    const leave = async (n: number, opt: boolean) => { const h = (await hold([{ zoneId: floor, qty: 1 }])).body; await checkout(h.code, n, opt); await api.post(`/api/public/orders/${h.code}/release`); };
    await leave(11, true);
    await leave(12, false);
    await leave(13, true);
    const back = (await hold([{ zoneId: floor, qty: 1 }])).body;
    await pay((await checkout(back.code, 13, true)).checkoutUrl);

    // The next 2 PM in Cairo within reach of those orders.
    const at = (h: number) => { const d = new Date(); d.setUTCHours(h, 0, 0, 0); return d; };
    const noon = at(12);
    await db.update(schema.ticketOrders).set({ holdExpiresAt: new Date(noon.getTime() - 3600_000) }).where(eq(schema.ticketOrders.status, 'expired'));
    expect(await runUnfinished(noon)).toBe(0); // off for the event
    await api.patch(`${v()}/events/${ev}`, { finishReminder: true });
    expect(await runUnfinished(new Date(noon.getTime() - 3000_000))).toBe(0); // too soon
    expect(await runUnfinished(at(23))).toBe(0); // the middle of the night in Cairo
    expect(await runUnfinished(noon)).toBe(1);
    expect(await runUnfinished(noon)).toBe(0);
    const msgs = await db.select().from(schema.messages).where(like(schema.messages.kind, 'auto:finish:%'));
    expect(msgs.map((m) => [m.channel, m.to])).toEqual([['email', 'g11@example.com']]);
  });
});

describe('Ad pixels', () => {
  it('are checked, and reach the ticket page', async () => {
    expect((await api.patch(v(), { settings: { pixels: { meta: '<script>' } } })).status).toBe(400);
    await api.patch(v(), { settings: { pixels: { meta: '1234567890123456', tiktok: '' } } });
    expect((await api.get(`/api/public/events/${ev}`)).body.venue.pixels).toEqual({ meta: '1234567890123456', tiktok: '' });
  });
});
