import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { db, pool, schema } from '../src/db/index.js';
import * as paymob from '../src/integrations/paymob.js';
import { runCancellation, runCancellations } from '../src/modules/event-cancel.js';
import { runEventReminders } from '../src/modules/event-reminders.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId: string;
const v = () => `/api/venues/${venueId}`;
const H = 3600_000;

async function makeEvent(title: string, startsAt: Date, extra: object = {}) {
  const ev = (await api.post(`${v()}/events`, { title, startsAt: startsAt.toISOString(), ...extra })).body.id as string;
  const map = await api.put(`${v()}/events/${ev}/map`, { zones: [{ name: 'Floor', kind: 'standing', price: 50000, capacity: 50, x: 0, y: 0, w: 10, h: 4 }] });
  await api.patch(`${v()}/events/${ev}`, { status: 'published' });
  return { ev, zone: map.body.zones[0].id as string };
}
type E = Awaited<ReturnType<typeof makeEvent>>;
const buyer = (n: number) => ({ firstName: 'Nour', lastName: 'Fahmy', email: `g${n}@example.com`, phone: `0106666${String(n).padStart(4, '0')}` });
async function start(e: E, n: number, qty = 1, attendees?: object[]) {
  const h = await api.post(`/api/public/events/${e.ev}/hold`, { items: [{ zoneId: e.zone, qty }] });
  expect(h.status).toBe(201);
  const out = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: buyer(n), ...(attendees ? { attendees } : {}) });
  return { code: h.body.code as string, pay: () => app.inject({ method: 'POST', url: `/dev/pay/${out.body.checkoutUrl.split('/').pop()}`, payload: { result: 'paid' } }) };
}
async function buy(e: E, n: number, qty = 1, attendees?: object[]) { const s = await start(e, n, qty, attendees); await s.pay(); return s.code; }
const order = async (code: string) => (await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, code)))[0];
const msgs = (e: E, kind: string) => db.select().from(schema.messages).where(and(eq(schema.messages.ref, `event:${e.ev}`), eq(schema.messages.kind, kind)));
const cancel = (e: E, body: object = {}) => api.post(`${v()}/events/${e.ev}/cancel`, body);

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Lumen Rooftop', owner: { name: 'Owner', email: 'owner@lumen.eg', password: 'password1' } })).body.venue.id;
  await api.login('owner@lumen.eg', 'password1');
});
afterEach(() => { vi.restoreAllMocks(); config.whatsapp.newTemplates = []; });
afterAll(async () => { await app.close(); await pool.end(); });

describe('Cancel an event', () => {
  it('refunds every order the way it was paid, tells each person once, and closes the event', async () => {
    const e = await makeEvent('Rain Night', new Date(Date.now() + 5 * 24 * H), { doorSales: true });
    const a = await buy(e, 1, 2, [buyer(1), { firstName: 'Omar', lastName: 'Ali', phone: '01055550001' }]);
    await api.post(`${v()}/events/${e.ev}/door-sales`, { items: [{ zoneId: e.zone, qty: 1 }], method: 'cash', name: 'Walk In', phone: '01055550002' });
    await api.post(`${v()}/events/${e.ev}/invites`, { zoneId: e.zone, firstName: 'Sara', phone: '01055550003', channels: ['whatsapp'] });
    const held = await start(e, 9);

    const total = (await order(a)).total;
    expect(total).toBeGreaterThan(100000); // the booking fee is in it
    const pre = (await api.get(`${v()}/events/${e.ev}/cancel`)).body;
    expect(pre).toMatchObject({ cancelled: false, tickets: 4, online: { orders: 1, amount: total }, byHand: { orders: 1, amount: 50000 }, invites: 1, inside: { orders: 0 } });
    expect((await cancel(e, { expect: 1 })).body.error).toBe('amount_changed');
    expect((await api.patch(`${v()}/events/${e.ev}`, { status: 'cancelled' })).body.error).toBe('use_cancel');

    expect((await cancel(e, { reason: 'The storm closed the roof.', expect: total + 50000 })).status).toBe(200);
    await runCancellation(e.ev);
    expect(await order(a)).toMatchObject({ status: 'refunded', refundedAmount: total });
    const s = (await api.get(`${v()}/events/${e.ev}/cancel`)).body;
    expect(s).toMatchObject({ cancelled: true, total: 3, left: 0, failed: [], inside: [], online: { orders: 1, amount: total }, byHand: { orders: 1, amount: 50000, list: [{ name: 'Walk In', amount: 50000 }] } });

    const sent = await msgs(e, 'event_cancelled');
    const wa = sent.filter((m) => m.channel === 'whatsapp');
    expect(wa.map((m) => m.to).sort()).toEqual(['+201055550001', '+201055550002', '+201055550003', '+201066660001']);
    expect(sent.filter((m) => m.channel === 'email').map((m) => m.to)).toEqual(['g1@example.com']);
    const to = (p: string) => wa.find((m) => m.to === p)!;
    expect(to('+201066660001').body).toContain('The storm closed the roof. Your full EGP');
    expect(to('+201066660001').payload!.whatsappTemplate!.name).toBe('xtra_booking_cancelled');
    expect(to('+201055550001').body).toContain('The refund goes to the guest who bought your ticket.');
    expect(to('+201055550002').body).toContain('Lumen Rooftop will give you back the EGP 500');
    expect(to('+201055550003').body).toContain('You do not need to do anything.');
    // One message says it all: no second one about the refund.
    expect((await db.select().from(schema.messages).where(eq(schema.messages.kind, 'refund'))).length).toBe(0);

    // Again: nothing more happens.
    expect((await cancel(e)).body.error).toBe('already_cancelled');
    await runCancellations();
    expect((await msgs(e, 'event_cancelled')).length).toBe(sent.length);
    expect((await db.select().from(schema.refunds)).length).toBe(2);

    // Closed everywhere, and for good.
    expect((await api.get(`/api/public/events/${e.ev}`))).toMatchObject({ status: 410, body: { error: 'event_cancelled' } });
    expect((await api.post(`/api/public/events/${e.ev}/hold`, { items: [{ zoneId: e.zone, qty: 1 }] })).status).toBe(404);
    expect((await api.post(`${v()}/events/${e.ev}/invites`, { zoneId: e.zone, firstName: 'Late', phone: '01055550009', channels: ['whatsapp'] })).body.error).toBe('event_cancelled');
    expect((await api.patch(`${v()}/events/${e.ev}`, { status: 'published' })).body.error).toBe('event_cancelled');
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, (await order(a)).id));
    expect((await api.get(`/api/public/pass/${t.linkToken}`)).status).toBe(410);
    expect((await api.post(`${v()}/checkin`, { token: t.qrToken })).body).toMatchObject({ ok: false, reason: 'event_cancelled' });
    expect((await api.get(`/api/public/orders/${a}`)).body).toMatchObject({ status: 'refunded', refunded: total, eventCancelled: true, tickets: [] });

    // Someone who was on the payment page and paid anyway gets it back too, and no ticket.
    const before = (await db.select().from(schema.messages).where(eq(schema.messages.kind, 'ticket'))).length;
    await held.pay();
    expect((await order(held.code)).status).toBe('paid');
    await runCancellations();
    expect((await order(held.code)).status).toBe('refunded');
    expect((await db.select().from(schema.messages).where(eq(schema.messages.kind, 'ticket'))).length).toBe(before);
  });

  it('a refund that fails keeps its reason, is never retried by itself, and goes through on Try again', async () => {
    const e = await makeEvent('Fail Night', new Date(Date.now() + 5 * 24 * H));
    const a = await buy(e, 11), b = await buy(e, 12);
    const bad = (await db.select().from(schema.payments).where(eq(schema.payments.refId, (await order(a)).id)))[0].providerTxnId;
    const real = paymob.refundTransaction;
    const spy = vi.spyOn(paymob, 'refundTransaction').mockImplementation(async (id, amount) => { if (id === bad) throw new Error('Paymob refused the refund: not enough balance'); return real(id, amount); });
    await cancel(e);
    await runCancellation(e.ev);
    await runCancellations();
    expect(spy).toHaveBeenCalledTimes(2);
    expect((await order(b)).status).toBe('refunded');
    const s = (await api.get(`${v()}/events/${e.ev}/cancel`)).body;
    expect(s).toMatchObject({ left: 0, online: { orders: 1 }, failed: [{ code: a, error: 'Paymob refused the refund: not enough balance' }] });
    expect((await msgs(e, 'event_cancelled')).find((m) => m.to === 'g11@example.com')!.body).toContain('is arranging your refund');
    spy.mockRestore();
    expect((await api.post(`${v()}/events/${e.ev}/cancel/retry`, {})).body).toMatchObject({ refunded: 1, failed: [] });
    expect((await order(a)).status).toBe('refunded');
    const told = await db.select().from(schema.messages).where(and(eq(schema.messages.kind, 'refund'), eq(schema.messages.to, 'g11@example.com')));
    expect(told.length).toBe(1);
  });

  it('two clicks at the same time send the money back once', async () => {
    const e = await makeEvent('Click Night', new Date(Date.now() + 5 * 24 * H));
    const a = await buy(e, 21), id = (await order(a)).id;
    const spy = vi.spyOn(paymob, 'refundTransaction');
    const r = await Promise.all([1, 2, 3].map(() => api.post(`${v()}/events/${e.ev}/orders/${id}/refund`, {})));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('guests who already came in are told, and staff decide on their money', async () => {
    const e = await makeEvent('Half Night', new Date());
    const a = await buy(e, 31), o = await order(a);
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, o.id));
    expect((await api.post(`${v()}/checkin`, { token: t.qrToken })).body.ok).toBe(true);
    await cancel(e);
    await runCancellation(e.ev);
    expect((await order(a)).status).toBe('paid');
    expect((await api.get(`${v()}/events/${e.ev}/cancel`)).body).toMatchObject({ left: 0, failed: [], inside: [{ code: a }] });
    expect((await msgs(e, 'event_cancelled'))[0].body).toContain('Please contact Lumen Rooftop');
    expect((await api.post(`${v()}/events/${e.ev}/orders/${o.id}/refund`, {})).status).toBe(200);
  });

  it('only managers, and not after the event is over', async () => {
    const old = await makeEvent('Old Night', new Date(Date.now() - 12 * H));
    expect((await cancel(old)).body.error).toBe('event_over');
    const e = await makeEvent('Staff Night', new Date(Date.now() + 5 * 24 * H));
    await api.post(`${v()}/staff`, { name: 'Door', email: 'door@lumen.eg', password: 'password1', role: 'door' });
    const door = client(app);
    await door.login('door@lumen.eg', 'password1');
    expect((await door.post(`${v()}/events/${e.ev}/cancel`, {})).status).toBe(403);
    expect((await door.get(`${v()}/events/${e.ev}/cancel`)).status).toBe(403);
  });
});

describe('Reminder before the event', () => {
  // 9 PM Cairo, a few days from now.
  const night = (() => { const d = new Date(Date.now() + 6 * 24 * H); d.setUTCHours(19, 0, 0, 0); return d; })();
  const before = (h: number) => new Date(night.getTime() - h * H);

  it('goes once, when it is due, to each person with their own ticket', async () => {
    const off = await makeEvent('Quiet Night', night);
    await buy(off, 41);
    const e = await makeEvent('Loud Night', night, { remindHours: 24 });
    await buy(e, 42, 3, [buyer(42), { firstName: 'Omar', lastName: 'Ali', phone: '01055550042' }]);
    await api.post(`${v()}/events/${e.ev}/invites`, { zoneId: e.zone, firstName: 'Sara', email: 'sara@example.com', channels: ['email'] });
    expect(await runEventReminders(before(25))).toBe(0);
    expect(await runEventReminders(before(23))).toBe(2);
    expect(await runEventReminders(before(22))).toBe(0);
    expect((await msgs(off, 'event_reminder')).length).toBe(0);
    const sent = await msgs(e, 'event_reminder');
    // Email for those who have one. Omar has only WhatsApp: until the new template is approved he gets his ticket again.
    expect(sent.map((m) => [m.channel, m.to]).sort()).toEqual([['email', 'g42@example.com'], ['email', 'sara@example.com'], ['whatsapp', '+201055550042']]);
    expect(sent.find((m) => m.to === '+201055550042')!.payload!.whatsappTemplate!.name).toBe('xtra_ticket');
    const mine = sent.find((m) => m.to === 'g42@example.com')!;
    expect(mine.body).toContain('Where: Lumen Rooftop');
    expect(mine.body.match(/\/t\//g)!.length).toBe(2); // Omar's ticket is his

    // The event moves a day: everyone hears again for the new time.
    const next = new Date(night.getTime() + 24 * H);
    await api.patch(`${v()}/events/${e.ev}`, { startsAt: next.toISOString() });
    expect(await runEventReminders(before(-16))).toBe(2);
  });

  it('uses the approved template on WhatsApp, and never goes at night, late buyers or cancelled events', async () => {
    config.whatsapp.newTemplates = ['xtra_event_reminder'];
    const e = await makeEvent('Late Night', night, { remindHours: 6 });
    const a = await buy(e, 51), late = await buy(e, 52);
    await db.update(schema.ticketOrders).set({ paidAt: before(3) }).where(eq(schema.ticketOrders.code, late));
    expect(await runEventReminders(before(2))).toBe(1);
    const sent = await msgs(e, 'event_reminder');
    expect(sent.map((m) => m.to).sort()).toEqual(['+201066660051', 'g51@example.com']);
    expect(sent.find((m) => m.channel === 'whatsapp')!.payload!.whatsappTemplate).toMatchObject({ name: 'xtra_event_reminder', params: ['Nour', 'Late Night', expect.any(String), 'Lumen Rooftop'] });
    expect((await order(a)).remindedFor).toEqual(night);

    const n = await makeEvent('Dawn Night', night, { remindHours: 24 });
    await buy(n, 53);
    expect(await runEventReminders(before(16))).toBe(0); // 5 AM
    expect(await runEventReminders(before(10))).toBe(1); // 11 AM

    const c = await makeEvent('Off Night', night, { remindHours: 24 });
    await buy(c, 54);
    await cancel(c);
    await runCancellation(c.ev);
    expect(await runEventReminders(before(5))).toBe(0);
  });
});
