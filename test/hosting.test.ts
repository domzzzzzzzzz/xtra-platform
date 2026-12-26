import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { and, eq, like } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/index.js';
import { nightOf } from '../src/lib/dates.js';
import { resetLimits } from '../src/lib/rate.js';
import { freshApp, client, tomorrow, guestToken, openPass } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', slotId = '', fullSlot = '', tableId = '';
const v = () => `/api/venues/${venueId}`;
const tonight = () => nightOf(new Date());

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Host Bar', owner: { name: 'Owner', email: 'o@h.eg', password: 'password1' } })).body.venue.id;
  await api.login('o@h.eg', 'password1');
  // The first one lasts to the end of the night, so booking "tonight" works at any hour the tests run.
  const slots = (await api.put(`${v()}/slots`, { slots: [{ startsAt: '22:00', endsAt: '06:00' }, { startsAt: '23:00', endsAt: '02:00', maxBookings: 1 }] })).body;
  slotId = slots.find((s: any) => s.startsAt === '22:00').id;
  fullSlot = slots.find((s: any) => s.startsAt === '23:00').id;
  const floor = await api.put(`${v()}/floor`, { items: [
    { ref: 'z', kind: 'zone', label: 'Main', x: 0, y: 0, w: 100, h: 100 },
    { kind: 'table', label: 'T1', zoneRef: 'z', x: 10, y: 10, w: 5, h: 5, seats: 4 },
  ] });
  tableId = floor.body.find((i: any) => i.kind === 'table').id;
  await api.patch(v(), { settings: { approval: 'auto' } });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const book = (phone: string, date = tomorrow(), name = 'Lina Adel', slot = slotId) =>
  api.post('/api/public/venues/host-bar/bookings', { date, slotId: slot, partySize: 2, booker: { name, phone, email: `${phone}@example.com` } });

describe('guest profiles and automatic VIP', () => {
  it('tags a guest VIP once they reach the rule, and never again after staff take it off', async () => {
    await api.patch(v(), { settings: { vip: { on: true, visits: 2, spend: 0 } } });
    const code = (await book('01020000001', tonight())).body.code;
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, code));
    await api.post(`${v()}/checkin/manual`, { reservationId: r.id });
    let g = (await api.get(`${v()}/guests/${r.guestId}`)).body;
    expect(g.visits).toBe(1);
    expect(g.tags).not.toContain('VIP');
    // Second visit: a walk-in bill with the same phone.
    const tab = await api.post(`${v()}/tabs`, { tableId, guestName: 'Lina Adel', phone: '01020000001', partySize: 2 });
    expect(tab.status).toBe(201);
    g = (await api.get(`${v()}/guests/${r.guestId}`)).body;
    expect(g.visits).toBe(2);
    expect(g.tags).toContain('VIP');
    expect(g.profile.vipAuto).toBe(true);
    await api.patch(`${v()}/guests/${r.guestId}`, { tags: [] });
    await api.post(`${v()}/tabs/${tab.body.id}/pay`, { method: 'cash' });
    g = (await api.get(`${v()}/guests/${r.guestId}`)).body;
    expect(g.tags).not.toContain('VIP');
    expect(g.profile).toMatchObject({ visits: 2, bills: 1, cameIn: 1, noShows: 0 });
  });

  it('a new rule tags guests who already reach it', async () => {
    await api.patch(v(), { settings: { vip: { on: false, visits: 1, spend: 0 } } });
    const code = (await book('01020000002', tonight(), 'Omar Samy')).body.code;
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, code));
    await api.post(`${v()}/reservations/${r.id}/cancel`);
    const code2 = (await book('01020000002', tonight(), 'Omar Samy')).body.code;
    const [r2] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, code2));
    await api.post(`${v()}/checkin/manual`, { reservationId: r2.id });
    expect((await api.get(`${v()}/guests/${r.guestId}`)).body.tags).not.toContain('VIP');
    await api.patch(v(), { settings: { vip: { on: true, visits: 1, spend: 0 } } });
    const g = (await api.get(`${v()}/guests/${r.guestId}`)).body;
    expect(g.tags).toContain('VIP');
    expect(g.profile.cancelled).toBe(1);
  });
});

describe('door: ID check and the live count', () => {
  it('with ID check on, the first scan only shows who it is; the second lets them in', async () => {
    await api.patch(v(), { settings: { door: { idCheck: true, minAge: 21, capacity: 100 } } });
    const code = (await book('01020000003', tonight(), 'Nour Hany')).body.code;
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, code));
    const [p] = await db.select().from(schema.reservationGuests).where(eq(schema.reservationGuests.reservationId, r.id));
    const before = (await api.get(`${v()}/door`)).body.inside;
    const first = await api.post(`${v()}/checkin`, { token: p.qrToken });
    expect(first.body).toMatchObject({ ok: true, needsId: true, minAge: 21, name: 'Nour Hany' });
    expect((await api.get(`${v()}/door`)).body.inside).toBe(before);
    const second = await api.post(`${v()}/checkin`, { token: p.qrToken, idOk: true });
    expect(second.body.ok).toBe(true);
    expect(second.body.needsId).toBeUndefined();
    // One pass for a party of two: both count.
    expect((await api.get(`${v()}/door`)).body.inside).toBe(before + 2);
    expect((await api.post(`${v()}/checkin`, { token: p.qrToken, idOk: true })).body.reason).toBe('already_in');
  });

  it('counts walk-ins in, people out and guests turned away, for every door device', async () => {
    const start = (await api.get(`${v()}/door`)).body;
    const a = await api.post(`${v()}/door/log`, { kind: 'in', qty: 3 });
    expect(a.body.inside).toBe(start.inside + 3);
    const b = await api.post(`${v()}/door/log`, { kind: 'out' });
    expect(b.body.inside).toBe(start.inside + 2);
    const c = await api.post(`${v()}/door/log`, { kind: 'turned_away', name: 'Karim', reason: 'No ID' });
    expect(c.body).toMatchObject({ inside: start.inside + 2, turnedAway: 1, capacity: 100 });
    expect(c.body.recent[0]).toMatchObject({ kind: 'turned_away', reason: 'No ID' });
    const undo = await api.del(`${v()}/door/log/${c.body.recent[0].id}`);
    expect(undo.body.turnedAway).toBe(0);
    expect((await api.post(`${v()}/door/log`, { kind: 'out', qty: 999 })).status).toBe(400);
    await api.patch(v(), { settings: { door: { idCheck: false, minAge: 21, capacity: 0 } } });
  });
});

describe('table waitlist', () => {
  it('is off by default', async () => {
    expect((await api.get('/api/public/venues/host-bar')).body.waitlist).toBe(false);
    expect((await api.post('/api/public/venues/host-bar/waitlist', { date: tomorrow(), name: 'Sara', phone: '01020000010', partySize: 2 })).status).toBe(404);
  });

  it('tells the first guest who fits when a booking is cancelled', async () => {
    await api.patch(v(), { settings: { tableWaitlist: { on: true } } });
    const date = tomorrow();
    const first = await book('01020000011', date, 'Hana Fathy', fullSlot);
    expect(first.status).toBe(201);
    expect((await book('01020000012', date, 'Mai Ali', fullSlot)).body.error).toBe('slot_full');
    const big = await api.post('/api/public/venues/host-bar/waitlist', { date, slotId: fullSlot, name: 'Big Group', phone: '01020000013', email: 'big@example.com', partySize: 8 });
    expect(big.body.position).toBe(1);
    const small = await api.post('/api/public/venues/host-bar/waitlist', { date, slotId: fullSlot, name: 'Mai Ali', phone: '01020000012', email: 'mai@example.com', partySize: 2 });
    expect(small.body.position).toBe(2);
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, first.body.code));
    await api.post(`${v()}/reservations/${r.id}/cancel`);
    await new Promise((ok) => setTimeout(ok, 150));
    const list = (await api.get(`${v()}/waitlist?date=${date}`)).body;
    expect(list.entries.find((e: any) => e.name === 'Mai Ali').status).toBe('notified');
    expect(list.entries.find((e: any) => e.name === 'Big Group').status).toBe('waiting');
    const sent = await db.select().from(schema.messages).where(and(eq(schema.messages.to, 'mai@example.com'), like(schema.messages.kind, 'table_open')));
    expect(sent[0].body).toContain(`date=${date}`);
    // Mai books: she leaves the list.
    expect((await book('01020000012', date, 'Mai Ali', fullSlot)).status).toBe(201);
    expect((await api.get(`${v()}/waitlist?date=${date}`)).body.entries.find((e: any) => e.name === 'Mai Ali').status).toBe('booked');
  });

  it('a walk-in hears their table is ready when a bill is paid', async () => {
    const w = await api.post(`${v()}/waitlist`, { name: 'Walk In', phone: '01020000014', email: 'walk@example.com', partySize: 3 });
    expect(w.status).toBe(201);
    const tab = await api.post(`${v()}/tabs`, { tableId, guestName: 'Someone', partySize: 2 });
    await api.post(`${v()}/tabs/${tab.body.id}/pay`, { method: 'cash' });
    await new Promise((ok) => setTimeout(ok, 150));
    const e = (await api.get(`${v()}/waitlist`)).body.entries.find((x: any) => x.id === w.body.id);
    expect(e.status).toBe('notified');
    const msg = await db.select().from(schema.messages).where(eq(schema.messages.to, 'walk@example.com'));
    expect(msg[0].kind).toBe('table_ready');
    expect((await api.post(`${v()}/waitlist/${w.body.id}/status`, { status: 'seated' })).body.status).toBe('seated');
  });
});

describe('official ticket transfer', () => {
  let eventId = '', token = '';
  it('sends a ticket to a friend with a code; the old QR stops working', async () => {
    const e = await api.post(`${v()}/events`, { title: 'Late Show', startsAt: new Date(Date.now() + 30 * 60_000).toISOString() });
    eventId = e.body.id;
    const map = await api.put(`${v()}/events/${eventId}/map`, { zones: [{ name: 'Floor', kind: 'standing', price: 0, capacity: 10, x: 0, y: 0, w: 10, h: 4 }] });
    await api.patch(`${v()}/events/${eventId}`, { status: 'published' });
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId: map.body.zones[0].id, qty: 1 }] });
    const out = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: { firstName: 'Ali', lastName: 'Hassan', email: 'ali@example.com', phone: '01020000020' } });
    expect(out.body.status).toBe('paid');
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.eventId, eventId));
    token = t.qrToken;
    expect((await api.get(`/api/public/tickets/${token}/transfer`)).body).toMatchObject({ allowed: true, codeTo: '+2010 ••• 020', signedIn: false });
    const c = await api.post(`/api/public/tickets/${token}/transfer/code`);
    expect(c.body.code).toHaveLength(6);
    expect((await api.post(`/api/public/tickets/${token}/transfer`, { code: '000000', name: 'Friend', phone: '01020000021' })).body.error).toBe('bad_code');
    const done = await api.post(`/api/public/tickets/${token}/transfer`, { code: c.body.code, name: 'Youssef Kamal', phone: '01020000021', email: 'yk@example.com' });
    expect(done.body).toMatchObject({ sent: true, to: 'Youssef Kamal' });
    const [t2] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, t.id));
    expect(t2.qrToken).not.toBe(token);
    expect(t2).toMatchObject({ firstName: 'Youssef', lastName: 'Kamal', phone: '+201020000021', transfers: 1 });
    // Old QR: the door says it was sent on; the old link says so too.
    expect((await api.post(`${v()}/checkin`, { token })).body).toMatchObject({ ok: false, reason: 'transferred', to: 'Youssef Kamal' });
    expect((await api.get(`/api/public/pass/${token}`)).body).toMatchObject({ transferred: true, transferredTo: 'Youssef Kamal' });
    // The buyer's order page no longer shows the ticket's QR.
    const order = (await api.get(`/api/public/orders/${h.body.code}`)).body;
    expect(order.tickets[0]).toMatchObject({ url: null, transferred: true });
    // The friend got it on the approved ticket template and by email.
    const msgs = await db.select().from(schema.messages).where(eq(schema.messages.kind, 'ticket_transfer'));
    expect(msgs.map((m) => m.channel).sort()).toEqual(['email', 'whatsapp']);
    // Once only.
    expect((await api.get(`/api/public/tickets/${t2.qrToken}/transfer`)).body.allowed).toBe(false);
    expect((await api.post(`/api/public/tickets/${t2.qrToken}/transfer/code`)).status).toBe(409);
    // New QR works, with the new name.
    const scan = await api.post(`${v()}/checkin`, { token: t2.qrToken });
    expect(scan.body).toMatchObject({ ok: true, type: 'ticket', name: 'Youssef Kamal' });
  });

  it('tickets open only on their own WhatsApp number; the owner sends one on without a second code', async () => {
    const zone = (await api.get(`/api/public/events/${eventId}`)).body.zones.find((z: any) => z.kind === 'standing').id;
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId: zone, qty: 2 }] });
    // Two tickets: one for the buyer, one for a friend whose number the buyer typed.
    await api.post(`/api/public/orders/${h.body.code}/checkout`, {
      buyer: { firstName: 'Hana', lastName: 'Saleh', email: 'hana@example.com', phone: '01020000030' },
      attendees: [{ firstName: 'Hana', lastName: 'Saleh' }, { firstName: 'Karim', lastName: 'Nabil', phone: '01020000031' }],
    });
    const order = (await api.get(`/api/public/orders/${h.body.code}`)).body;
    // The friend's ticket is theirs: no link on the buyer's order page.
    expect(order.tickets.find((t: any) => t.name === 'Karim Nabil')).toMatchObject({ url: null, sentTo: '+2010 ••• 031' });
    const mine = order.tickets.find((t: any) => t.name === 'Hana Saleh').url.split('/t/')[1];
    const [karim] = await db.select().from(schema.tickets).where(eq(schema.tickets.firstName, 'Karim'));
    // The WhatsApp message carries the link, not the QR.
    const wa = (await db.select().from(schema.messages).where(eq(schema.messages.to, '+201020000031')))[0];
    expect(wa.body).toContain(karim.linkToken);
    expect(wa.body).not.toContain(karim.qrToken);
    // Karim's link: locked for the buyer, open for Karim.
    expect(await openPass(app, karim.linkToken, '01020000030')).toMatchObject({ locked: true, phoneHint: '+2010 ••• 031' });
    expect(await openPass(app, karim.linkToken, '01020000031')).toMatchObject({ locked: false, name: 'Karim Nabil', qr: karim.qrToken });
    // My account lists the tickets on my number.
    const me = await app.inject({ url: '/api/guest/me', headers: { authorization: `Bearer ${await guestToken(app, '01020000031')}` } });
    expect(me.json().tickets).toEqual([expect.objectContaining({ url: `http://test.local/t/${karim.linkToken}`, event: 'Late Show' })]);

    // Hana sends her own ticket, logged in: no code needed.
    const hana = { authorization: `Bearer ${await guestToken(app, '01020000030')}` };
    expect((await app.inject({ url: `/api/public/tickets/${mine}/transfer`, headers: hana })).json()).toMatchObject({ allowed: true, signedIn: true });
    expect((await api.post(`/api/public/tickets/${mine}/transfer`, { name: 'Laila Omar', phone: '01020000032' })).body.error).toBe('bad_code');
    const sent = await app.inject({ method: 'POST', url: `/api/public/tickets/${mine}/transfer`, headers: hana, payload: { name: 'Laila Omar', phone: '01020000032' } });
    expect(sent.json()).toMatchObject({ sent: true, to: 'Laila Omar' });
    // Same link: Hana is told it is Laila's now, Laila opens it.
    expect(await openPass(app, mine, '01020000030')).toMatchObject({ transferred: true, transferredTo: 'Laila Omar' });
    expect(await openPass(app, mine, '01020000032')).toMatchObject({ locked: false, name: 'Laila Omar' });
  });

  it('with "Send each ticket to its guest" off, every ticket stays on the buyer', async () => {
    await api.patch(`${v()}/events/${eventId}`, { sendEach: false });
    const zone = (await api.get(`/api/public/events/${eventId}`)).body;
    expect(zone.event.sendEach).toBe(false);
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId: zone.zones.find((z: any) => z.kind === 'standing').id, qty: 2 }] });
    await api.post(`/api/public/orders/${h.body.code}/checkout`, {
      buyer: { firstName: 'Rana', lastName: 'Fouad', email: 'rana@example.com', phone: '01020000050' },
      attendees: [{ firstName: 'Rana', lastName: 'Fouad' }, { firstName: 'Sami', lastName: 'Adel', phone: '01020000051' }],
    });
    const order = (await api.get(`/api/public/orders/${h.body.code}`)).body;
    expect(order.tickets.every((t: any) => t.url)).toBe(true);
    await api.patch(`${v()}/events/${eventId}`, { sendEach: true });
  });

  it('limits WhatsApp codes per number', async () => {
    resetLimits();
    for (let i = 0; i < 5; i++) expect((await api.post('/api/guest/otp', { phone: '01020000040' })).status).toBe(200);
    expect((await api.post('/api/guest/otp', { phone: '01020000040' })).status).toBe(429);
  });

  it('venues can switch transfers off per event', async () => {
    await api.patch(`${v()}/events/${eventId}`, { allowTransfer: false });
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId: (await api.get(`/api/public/events/${eventId}`)).body.zones.find((z: any) => z.kind === 'standing').id, qty: 1 }] });
    await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: { firstName: 'Mona', lastName: 'Zaki', email: 'mona@example.com', phone: '01020000022' } });
    const [o] = await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, h.body.code));
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, o.id));
    const r = (await api.get(`/api/public/tickets/${t.qrToken}/transfer`)).body;
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain('does not allow');
    // Staff can still change the name at the venue.
    const s = await api.post(`${v()}/events/${eventId}/tickets/${t.id}/transfer`, { name: 'Dina Zaki', phone: '01020000023' });
    expect(s.body.sent).toBe(true);
    expect((await api.get(`${v()}/events/${eventId}/transfers`)).body[0]).toMatchObject({ from: 'Mona Zaki', to: 'Dina Zaki', by: 'staff' });
  });
});
