import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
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

  it("ties food to one of the venue's own events, never to another venue's", async () => {
    const mk = async (v: string) => (await db.insert(schema.events).values({ venueId: v, title: 'Night', slug: `n-${v.slice(0, 6)}`, startsAt: new Date() }).returning())[0].id;
    const [other] = await db.insert(schema.venues).values({ name: 'Other', slug: 'other-venue' }).returning();
    const theirs = await mk(other.id), ours = await mk(venueId);
    expect((await staff.patch(ef(`/${eventId}`), { eventId: theirs })).status).toBe(400);
    expect((await staff.patch(ef(`/${eventId}`), { eventId: ours })).body.eventId).toBe(ours);
    expect((await staff.patch(ef(`/${eventId}`), { eventId: null })).body.eventId).toBe(null);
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
      const m = await db.select().from(schema.messages).where(sql`${schema.messages.body} ilike '%is ready%' and ${schema.messages.body} like '%2 x Burger (Double)%'`);
      expect(m.length).toBe(1);
    });
    await move('done');
    expect((await view(first)).orders.find((x: any) => x.id === o.id)).toMatchObject({ status: 'done', paid: true });
    expect((await open.get(vd('Grill'))).body.sales.stand).toBe(50000);
    expect((await open.post(vd('Grill', `/orders/${o.id}/cancel`), {})).status).toBe(409);
  });
});

describe('order numbers', () => {
  it('counts each vendor on its own, also when orders arrive together', async () => {
    const last = async (v: string) => Math.max(0, ...(await db.select({ code: schema.foodOrders.code }).from(schema.foodOrders).innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodOrders.vendorId)).where(and(eq(schema.foodVendors.name, v), eq(schema.foodOrders.foodEventId, eventId)))).map((x) => +x.code));
    const extra = (await view((await order([line(ids.mango)])).body.token)).orders[0];
    const grill = await last('Grill'), juice = await last('Juice');
    expect(grill).not.toBe(juice);
    const r = await Promise.all([1, 2, 3].map(() => order([line(ids.fries), line(ids.mango)])));
    expect(r.map((x) => x.status)).toEqual([201, 201, 201]);
    const got = (await Promise.all(r.map((x) => view(x.body.token)))).flatMap((c: any) => c.orders);
    const of = (v: string) => got.filter((o: any) => o.vendor === v).map((o: any) => +o.code).sort((a: number, b: number) => a - b);
    expect(of('Grill')).toEqual([1, 2, 3].map((n) => grill + n));
    expect(of('Juice')).toEqual([1, 2, 3].map((n) => juice + n));
    // The vendor's screen shows the number the guest has.
    const one = got.find((o: any) => o.vendor === 'Grill');
    expect((await open.get(vd('Grill'))).body.orders.find((o: any) => o.id === one.id).code).toBe(one.code);
    for (const o of [extra, ...got]) await open.post(vd(o.vendor, `/orders/${o.id}/cancel`), { reason: 'Test' });
  });

  it('writes the whole order in the message, on one line for each value', async () => {
    const { config } = await import('../src/config.js'), { foodReceived } = await import('../src/modules/guest-messages.js');
    const x = { event: 'Fest', slug: 'fest', token: 't', code: '12', vendor: 'Grill', table: null, items: [{ qty: 2, name: 'Burger', extras: 'Double' }, { qty: 1, name: 'Fries', extras: '' }], total: 32000, paid: false };
    const v = { name: 'Sawa' } as any, was = config.whatsapp.newTemplates;
    try {
      config.whatsapp.newTemplates = ['xtra_food_received'];
      expect(foodReceived(v, { firstName: 'Nour' }, x).wa).toMatchObject({ name: 'xtra_food_received', params: ['Nour', '12 (Grill)', 'Fest'] });
      config.whatsapp.newTemplates = ['xtra_food_received', 'xtra_food_order_received'];
      expect(foodReceived(v, { firstName: 'Nour' }, x).wa).toMatchObject({ name: 'xtra_food_order_received', params: ['Nour', '12', 'Grill', '2 x Burger (Double), 1 x Fries', 'EGP 320, pay when you pick it up'] });
      const long = foodReceived(v, { firstName: 'Nour' }, { ...x, items: Array.from({ length: 40 }, (_, i) => ({ qty: 1, name: `A long dish name ${i}`, extras: '' })) }).wa!;
      expect(long.params[3].length).toBeLessThan(430);
      expect(long.params[3]).toMatch(/ and \d+ more$/);
    } finally { config.whatsapp.newTemplates = was; }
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

describe('a free event', () => {
  let free = '', fslug = '', adam: ReturnType<typeof client>;
  const it2: Record<string, string> = {};
  const ask = (who: ReturnType<typeof client>, items: object[], more: object = {}) => who.post(`/api/public/food/${fslug}/orders`, { name: 'Adam Ali', pay: 'stand', items, ...more });

  it('hides prices and asks for no money', async () => {
    const e = (await staff.post(ef(), { name: 'Staff party', startsAt: new Date().toISOString(), free: true, limits: { food: 1, drink: 2 }, feeBps: 1000 })).body;
    free = e.id; fslug = e.slug;
    const v = (await staff.post(ef(`/${free}/vendors`), { name: 'Kitchen' })).body;
    link.Kitchen = tokenOf(v.url);
    const add = async (k: string, b: object) => { it2[k] = (await open.post(vd('Kitchen', '/items'), { category: 'Menu', name: k, price: 9000, ...b })).body.id; };
    await add('wrap', { kind: 'food', options: [{ name: 'Extras', multi: true, choices: [{ name: 'Cheese', price: 2000 }] }] });
    await add('cola', { kind: 'drink' }); await add('cake', { kind: 'dessert' });
    expect((await staff.patch(ef(`/${free}`), { limits: { snack: 1 } })).status).toBe(400);
    expect((await staff.patch(ef(`/${free}`), { open: true })).status).toBe(200);
    const p = (await open.get(`/api/public/food/${fslug}`)).body;
    expect(p.event).toMatchObject({ free: true, limits: { food: 1, drink: 2 }, feeBps: 0 });
    expect(p.menu.every((m: any) => m.price === 0 && m.options.every((g: any) => g.choices.every((c: any) => c.price === 0)))).toBe(true);
    adam = client(app); adam.setToken(await guestToken(app, '+201098765432'));
    const r = await ask(adam, [line(it2.wrap, 1, { options: [{ group: 'Extras', name: 'Cheese' }] }), line(it2.cola)], { pay: 'online' });
    expect(r.status).toBe(201);
    expect(r.body.checkoutUrl).toBeNull();
    expect((await view(r.body.token)).orders[0]).toMatchObject({ status: 'new', total: 0, paid: true });
  });

  it('stops at each guest\'s limit, over all their orders', async () => {
    expect((await ask(adam, [line(it2.wrap)])).body).toMatchObject({ error: 'over_limit', message: 'You already had your food item' });
    expect((await ask(adam, [line(it2.cola, 2)])).body.message).toBe('You can have 1 more drink');
    // Dessert has no limit, and another guest has their own.
    expect((await ask(adam, [line(it2.cake, 3)])).status).toBe(201);
    const other = client(app); other.setToken(await guestToken(app, '+201055555555'));
    expect((await ask(other, [line(it2.wrap)])).status).toBe(201);
  });

  it('can\'t be beaten by ordering twice at the same moment', async () => {
    const r = await Promise.all([1, 2, 3].map(() => ask(adam, [line(it2.cola)])));
    expect(r.map((x) => x.status).sort()).toEqual([201, 409, 409]);
  });

  it('gives a cancelled order back to the guest', async () => {
    const o = (await open.get(vd('Kitchen'))).body.orders.find((x: any) => x.guest === 'Adam Ali' && x.items.some((i: any) => i.kind === 'food'));
    await open.post(vd('Kitchen', `/orders/${o.id}/cancel`), { reason: 'Something ran out' });
    expect((await ask(adam, [line(it2.wrap)])).status).toBe(201);
  });

  it('caps everything together, and counts what was served', async () => {
    await staff.patch(ef(`/${free}`), { limits: { total: 5 } });
    expect((await ask(adam, [line(it2.cake)])).body.message).toBe('You already had your 5 items');
    const d = (await staff.get(ef(`/${free}`))).body;
    expect(d.totals).toMatchObject({ guests: 2, items: 6, sales: 0 });
    expect(d.vendors[0].served).toBe(6);
    expect((await open.get(vd('Kitchen'))).body.sales.items).toBe(6);
  });

  it('limits each vendor, and each section of its menu', async () => {
    const v2 = (await staff.post(ef(`/${free}/vendors`), { name: 'Bar' })).body;
    link.Bar = tokenOf(v2.url);
    const add = async (n: string, category: string) => (await open.post(vd('Bar', '/items'), { category, kind: 'drink', name: n, price: 100 })).body.id;
    const tea = await add('Tea', 'Hot'), coffee = await add('Coffee', 'Hot'), cola = await add('Cola', 'Cold');
    const put = (b: object) => staff.put(ef(`/${free}/limits`), b);
    expect((await put({ event: {}, vendors: { [eventId]: { total: 1 } } })).status).toBe(404);
    expect((await put({ event: { total: -1 } })).status).toBe(400);
    expect((await put({ event: {}, vendors: { [v2.id]: { total: 3, categories: { Hot: 1 } } } })).status).toBe(200);
    expect((await open.get(`/api/public/food/${fslug}`)).body.vendors.find((v: any) => v.name === 'Bar').limits).toEqual({ total: 3, categories: { Hot: 1 } });
    expect((await staff.get(ef(`/${free}`))).body.vendors.find((v: any) => v.name === 'Bar')).toMatchObject({ categories: ['Hot', 'Cold'], limits: { total: 3 } });

    const sara = client(app); sara.setToken(await guestToken(app, '+201066666666'));
    expect((await ask(sara, [line(tea), line(coffee)])).body.message).toBe('You can have 1 more from Hot at Bar');
    expect((await ask(sara, [line(tea)])).status).toBe(201);
    expect((await ask(sara, [line(coffee)])).body.message).toBe('You already had your 1 from Hot at Bar');
    expect((await ask(sara, [line(cola, 3)])).body.message).toBe('You can have 2 more items from Bar');
    expect((await ask(sara, [line(cola, 2)])).status).toBe(201);
    expect((await ask(sara, [line(cola)])).body.message).toBe('You already had your 3 items from Bar');
    // Another vendor is not touched by it.
    expect((await ask(sara, [line(it2.cake)])).status).toBe(201);

    // The vendor renames the section: the limit and what was taken both stay.
    await open.patch(vd('Bar', `/items/${tea}`), { category: 'Hot drinks' });
    await open.patch(vd('Bar', `/items/${coffee}`), { category: 'Hot drinks' });
    expect((await staff.get(ef(`/${free}`))).body.vendors.find((v: any) => v.name === 'Bar').limits).toEqual({ total: 3, categories: { 'Hot drinks': 1 } });
    await put({ event: {}, vendors: { [v2.id]: { categories: { 'Hot drinks': 1 } } } });
    expect((await ask(sara, [line(coffee)])).body.error).toBe('over_limit');
    expect((await ask(sara, [line(cola)])).status).toBe(201);
  });

  it('goes back to normal prices when guests pay', async () => {
    await staff.patch(ef(`/${free}`), { free: false });
    const r = await ask(adam, [line(it2.cola)]);
    expect((await view(r.body.token)).total).toBe(9900);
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
