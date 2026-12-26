import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/index.js';
import { computeBill } from '../src/lib/pricing.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', dish = '', owner = '', waiter = '';
const v = () => `/api/venues/${venueId}`;
const open = async (guestName = 'Walk-in', qty = 1) => {
  const id = (await api.post(`${v()}/tabs`, { guestName, partySize: 2 })).body.id;
  await api.post(`${v()}/tabs/${id}/items`, { items: [{ menuItemId: dish, qty }] });
  await api.post(`${v()}/tabs/${id}/send`);
  return id as string;
};
const give = (id: string, body: object) => api.put(`${v()}/tabs/${id}/discount`, body);

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Lumen Rooftop', owner: { name: 'Mona', email: 'o@l.eg', password: 'password1' } })).body.venue.id;
  owner = (await api.login('o@l.eg', 'password1')).body.token;
  await api.patch(v(), { serviceBps: 1200, vatBps: 1400 });
  dish = (await api.post(`${v()}/menu`, { category: 'Food', name: 'Sea bass', price: 100000 })).body.id;
  await api.post(`${v()}/staff`, { name: 'Ali', email: 'w@l.eg', password: 'password1', role: 'waiter' });
  waiter = (await api.login('w@l.eg', 'password1')).body.token;
  api.setToken(owner);
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('discount maths', () => {
  const base = { items: [{ unitPrice: 100000, qty: 1 }], minSpend: 0, serviceBps: 1200, vatBps: 1400, depositPaid: 0 };
  it('comes off before service and VAT', () => {
    expect(computeBill({ ...base, off: { percent: 10 } })).toMatchObject({ subtotal: 100000, discount: 10000, service: 10800, vat: 14112, total: 114912 });
    expect(computeBill({ ...base, off: { amount: 25000 } })).toMatchObject({ discount: 25000, discountPercent: null, service: 9000, vat: 11760, total: 95760 });
  });
  it('covers the minimum spend too, and never goes below zero', () => {
    expect(computeBill({ ...base, minSpend: 300000, off: { percent: 50 } })).toMatchObject({ minSpendTopUp: 200000, discount: 150000 });
    expect(computeBill({ ...base, minSpend: 300000, off: { percent: 100 } }).total).toBe(0);
    expect(computeBill({ ...base, off: { amount: 900000 } })).toMatchObject({ discount: 100000, total: 0 });
  });
});

describe('giving a discount', () => {
  it('needs a manager and a reason', async () => {
    const id = await open();
    expect((await give(id, { percent: 10 })).body.error).toBe('reason_required');
    expect((await give(id, { percent: 101, reason: 'x' })).status).toBe(400);
    expect((await give(id, { percent: 10, amount: 500, reason: 'x' })).status).toBe(400);
    api.setToken(waiter);
    expect((await give(id, { percent: 10, reason: 'My friend' })).status).toBe(403);
    api.setToken(owner);
    const r = await give(id, { percent: 10, reason: 'Regular guest' });
    expect(r.body.off).toMatchObject({ percent: 10, reason: 'Regular guest', by: 'Mona' });
    expect(r.body.bill).toMatchObject({ discount: 10000, total: 114912, remaining: 114912 });
    expect((await give(id, {})).body).toMatchObject({ off: null, bill: { discount: 0, total: 127680 } });
  });

  it('follows the order when it grows, and is frozen, printed and counted once paid', async () => {
    const id = await open('Nour');
    await give(id, { percent: 20, reason: 'Complaint' });
    const more = await api.post(`${v()}/tabs/${id}/items`, { items: [{ menuItemId: dish, qty: 1 }] });
    expect(more.body.bill.discount).toBe(40000);
    const paid = await api.post(`${v()}/tabs/${id}/pay`, { method: 'cash' });
    expect(paid.body.tab).toMatchObject({ discount: 40000, total: 204288 });
    expect((await give(id, { percent: 50, reason: 'Late' })).body.error).toBe('tab_closed');
    const rc = (await api.get(`${v()}/tabs/${id}/receipt`)).body;
    expect(rc).toMatchObject({ discount: 40000, discountPercent: 20, total: 204288 });
    expect(JSON.stringify(rc)).not.toContain('Complaint'); // the guest never sees why
    const { discounts } = (await api.get(`${v()}/shift`)).body;
    expect(discounts).toMatchObject({ bills: 1, total: 40000, list: [{ percent: 20, reason: 'Complaint', by: 'Mona', guest: 'Nour', total: 40000 }] });
  });

  it('a free bill closes with nothing to pay', async () => {
    const id = await open('Critic');
    await give(id, { percent: 100, reason: 'Press' });
    const r = await api.post(`${v()}/tabs/${id}/pay`, { method: 'card' });
    expect(r.body.tab).toMatchObject({ status: 'paid', total: 0, payMethod: 'free' });
    expect(await db.select().from(schema.tabPayments).where(eq(schema.tabPayments.tabId, id))).toEqual([]);
  });

  it('cannot go below what is already paid, and closes when it meets it', async () => {
    const id = await open('Split');
    await api.post(`${v()}/tabs/${id}/payments`, { method: 'cash', amount: 63840 });
    expect((await give(id, { percent: 60, reason: 'Complaint' })).body.error).toBe('below_paid');
    expect((await api.get(`${v()}/tabs/${id}`)).body).toMatchObject({ off: null, bill: { discount: 0 } });
    expect((await give(id, { percent: 50, reason: 'Complaint' })).body.bill.remaining).toBe(0);
    expect((await api.post(`${v()}/tabs/${id}/pay`, { method: 'cash' })).body.tab).toMatchObject({ status: 'paid', total: 63840, payMethod: 'cash' });
  });

  it('only managers void an item that was sent', async () => {
    const id = await open();
    const item = (await api.get(`${v()}/tabs/${id}`)).body.items[0].id;
    api.setToken(waiter);
    expect((await api.post(`${v()}/tabs/${id}/items/${item}/void`)).status).toBe(403);
    api.setToken(owner);
    expect((await api.post(`${v()}/tabs/${id}/items/${item}/void`)).status).toBe(200);
  });
});
