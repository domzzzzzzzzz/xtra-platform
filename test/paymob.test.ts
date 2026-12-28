import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { db, pool, schema } from '../src/db/index.js';
import { config } from '../src/config.js';
import { createCheckout, paymobHmac, paymobLive, returnUrl } from '../src/integrations/paymob.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let eventId: string;
let zoneId: string;
let venueId: string;
let txnNo = 9000;

async function order() {
  const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 1 }] });
  const out = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: { firstName: 'Nour', lastName: 'Fahmy', email: 'nour@example.com', phone: '01066666666' } });
  const id = out.body.checkoutUrl.split('/').pop() as string;
  return { id, code: h.body.code as string, pay: await payment(id) };
}
const payment = async (id: string) => (await db.select().from(schema.payments).where(eq(schema.payments.id, id)))[0];
const orderStatus = async (code: string) => (await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, code)))[0].status;
const txn = (p: { id: string; amount: number }, over: object = {}) => ({
  amount_cents: p.amount, created_at: '2026-12-28T10:00:00', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: ++txnNo, integration_id: 1,
  is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false,
  order: { id: 55, merchant_order_id: p.id }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, ...over,
});
const hook = (t: any) => app.inject({ method: 'POST', url: `/webhooks/paymob?hmac=${paymobHmac(t, 'test-hmac')}`, payload: { type: 'TRANSACTION', obj: t } });
/** What Paymob adds to the address when it sends the guest back. */
const back = (t: any, paymentId: string, to: string, over: Record<string, string> = {}) => {
  const { order: o, source_data: s, ...flat } = t;
  const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, String(v)])), order: String(o.id), merchant_order_id: o.merchant_order_id,
    'source_data.pan': s.pan, 'source_data.sub_type': s.sub_type, 'source_data.type': s.type, hmac: paymobHmac(t, 'test-hmac'), ...over });
  return app.inject({ url: `${returnUrl(paymentId, to).replace(config.publicAppUrl, '')}?${q}` });
};

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Lumen Rooftop', owner: { name: 'Owner', email: 'owner@lumen.eg', password: 'password1' } })).body.venue.id;
  await api.login('owner@lumen.eg', 'password1');
  eventId = (await api.post(`/api/venues/${venueId}/events`, { title: 'Paymob Night', startsAt: new Date(Date.now() + 3 * 86400_000).toISOString() })).body.id;
  zoneId = (await api.put(`/api/venues/${venueId}/events/${eventId}/map`, { zones: [{ name: 'Floor', kind: 'standing', price: 50000, capacity: 50, x: 0, y: 0, w: 10, h: 4 }] })).body.zones[0].id;
  await api.patch(`/api/venues/${venueId}/events/${eventId}`, { status: 'published' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(config.paymob, { secretKey: '', publicKey: '', hmacSecret: 'test-hmac', integrationIds: [] });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Paymob results', () => {
  it('a refund callback does not open a refunded payment again', async () => {
    const o = await order();
    const t = txn(o.pay);
    await hook(t);
    expect(await orderStatus(o.code)).toBe('paid');
    const [row] = await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, o.code));
    expect((await api.post(`/api/venues/${venueId}/events/${eventId}/orders/${row.id}/refund`, {})).status).toBe(200);
    await hook({ ...t, is_refunded: true });
    await hook(txn(o.pay, { has_parent_transaction: true }));
    expect((await payment(o.id)).status).toBe('refunded');
    expect(await orderStatus(o.code)).toBe('refunded');
  });

  it('a failed try after the payment went through changes nothing; before it, the guest can pay again', async () => {
    const o = await order();
    await hook(txn(o.pay, { success: false }));
    expect((await payment(o.id)).status).toBe('failed');
    await hook(txn(o.pay));
    await hook(txn(o.pay, { success: false }));
    expect((await payment(o.id)).status).toBe('paid');
  });

  it('one transaction pays for one order only', async () => {
    const a = await order(), b = await order();
    const t = txn(a.pay);
    await hook(t);
    // The signature does not cover our payment id, so this still verifies.
    expect((await hook({ ...t, order: { ...t.order, merchant_order_id: b.id } })).statusCode).toBe(200);
    await back({ ...t, order: { ...t.order, merchant_order_id: b.id } }, b.id, `${config.publicAppUrl}/o/${b.code}`);
    expect((await payment(b.id)).status).toBe('pending');
    expect(await orderStatus(b.code)).toBe('held');
  });

  it('the guest coming back is enough when the callback is lost, and only with a good signature', async () => {
    const o = await order(), t = txn(o.pay), to = `${config.publicAppUrl}/o/${o.code}`;
    const bad = await back(t, o.id, to, { hmac: 'nope' });
    expect(bad.headers.location).toBe(`${to}?success=true`);
    expect((await payment(o.id)).status).toBe('pending');
    await back(t, o.id, to);
    expect((await payment(o.id)).status).toBe('paid');
    expect(await orderStatus(o.code)).toBe('paid');
  });

  it('never sends the guest to another site', async () => {
    for (const to of ['https://evil.example/x', '//evil.example', '/\\evil.example']) {
      const r = await app.inject({ url: `/pay/return/x/${Buffer.from(to).toString('base64url')}` });
      expect(new URL(r.headers.location as string).origin).toBe(new URL(config.publicAppUrl).origin);
    }
  });
});

describe('Paymob setup', () => {
  const req = { paymentId: 'p1', amount: 1000, description: 'Tickets', customer: { firstName: 'Nour', lastName: 'Fahmy', phone: '+201066666666' }, redirectUrl: `${config.publicAppUrl}/q/abc?paid=1` };

  it('a half-filled setup refuses payments and never falls back to the free test checkout', async () => {
    const o = await order();
    config.paymob.secretKey = 'egy_sk_live_x';
    await expect(createCheckout(req)).rejects.toMatchObject({ statusCode: 503 });
    expect((await app.inject({ method: 'POST', url: `/dev/pay/${o.id}`, payload: { result: 'paid' } })).statusCode).toBe(404);
    expect(paymobLive()).toBe(false);
  });

  it('sends what the Intention API needs, and test keys are not called live', async () => {
    Object.assign(config.paymob, { secretKey: 'egy_sk_test_x', publicKey: 'egy_pk_test_x', integrationIds: [11, 22] });
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ id: 'pi_1', client_secret: 'cs_1' }), { status: 201 }));
    vi.stubGlobal('fetch', f);
    const c = await createCheckout(req);
    expect(c.checkoutUrl).toBe('https://accept.paymob.com/unifiedcheckout/?publicKey=egy_pk_test_x&clientSecret=cs_1');
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://accept.paymob.com/v1/intention/');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ amount: 1000, currency: 'EGP', payment_methods: [11, 22], special_reference: 'p1', notification_url: `${config.publicAppUrl}/webhooks/paymob` });
    expect(Buffer.from(body.redirection_url.split('/').pop(), 'base64url').toString()).toBe('/q/abc?paid=1');
    expect(paymobLive()).toBe(false);
    config.paymob.secretKey = 'egy_sk_live_x';
    expect(paymobLive()).toBe(true);
  });
});
