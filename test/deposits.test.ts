import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/index.js';
import { depositDeadline, expireDeposits } from '../src/modules/deposits.js';
import { freshApp, client, tomorrow } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', slotId = '', zoneId = '', tableId = '';
const v = () => `/api/venues/${venueId}`;
const HOUR = 3600_000;
const res = async (code: string) => (await db.select().from(schema.reservations).where(eq(schema.reservations.code, code)))[0];
const book = async (phone: string, extra: object = {}) => (await api.post('/api/public/venues/deposit-bar/bookings', { date: tomorrow(), slotId, zoneId, tableId, booker: { name: 'Sami Adel', phone, email: 'sami@example.com' }, guests: [{ name: 'Nour Hany' }], ...extra }));
const accepted = async (phone: string) => {
  const code = (await book(phone)).body.code as string;
  expect((await api.post(`${v()}/reservations/${(await res(code)).id}/accept`, {})).body.status).toBe('accepted');
  return code;
};
const expireNow = async (code: string) => expireDeposits(new Date(+(await res(code)).depositDueAt! + 1000));
const payLink = async (code: string) => (await api.post(`/api/public/bookings/${code}/pay`)).body.paymentId as string;

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Deposit Bar', owner: { name: 'Owner', email: 'o@d.eg', password: 'password1' } })).body.venue.id;
  await api.login('o@d.eg', 'password1');
  slotId = (await api.put(`${v()}/slots`, { slots: [{ startsAt: '22:00', endsAt: '01:00' }] })).body[0].id;
  const [z] = await db.insert(schema.floorItems).values({ venueId, kind: 'zone', label: 'Terrace', x: 0, y: 0, w: 500, h: 500, deposit: 100000 }).returning();
  const [t] = await db.insert(schema.floorItems).values({ venueId, kind: 'table', shape: 'round', label: 'T1', x: 100, y: 100, w: 1, h: 1, seats: 4, zoneId: z.id }).returning();
  zoneId = z.id; tableId = t.id;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('time to pay the deposit', () => {
  it('gives the venue\'s hours, an hour before the booking at the latest, and never less than 30 minutes', () => {
    const r = { date: '2026-12-05', slotLabel: '22:00 to 01:00' }; // 20:00 UTC
    const at = (iso: string, settings = {}) => depositDeadline({ settings, timezone: 'Africa/Cairo' }, r, new Date(iso))?.toISOString();
    expect(at('2026-12-04T10:00:00Z')).toBe('2026-12-04T22:00:00.000Z');
    expect(at('2026-12-04T10:00:00Z', { depositHours: 2 })).toBe('2026-12-04T12:00:00.000Z');
    expect(at('2026-12-05T10:00:00Z')).toBe('2026-12-05T19:00:00.000Z');
    expect(at('2026-12-05T19:45:00Z')).toBe('2026-12-05T20:15:00.000Z');
    expect(at('2026-12-04T10:00:00Z', { depositHours: 0 })).toBeUndefined();
  });

  it('frees the table and tells the guest when the time runs out', async () => {
    const code = await accepted('01011112222');
    expect(await expireDeposits()).toBe(0);
    expect((await book('01022223333')).body.error).toBe('table_taken');
    expect(await expireNow(code)).toBe(1);
    expect(await expireNow(code)).toBe(0);
    const pub = (await api.get(`/api/public/bookings/${code}`)).body;
    expect(pub.status).toBe('cancelled');
    expect(pub.deposit).toMatchObject({ expired: true, paid: false, due: false });
    const msgs = await db.select().from(schema.messages).where(and(eq(schema.messages.venueId, venueId), eq(schema.messages.kind, 'booking_cancelled')));
    expect(msgs.map((m) => m.channel).sort()).toEqual(['email', 'whatsapp']);
    expect(msgs[0].body).toContain('not paid in time');
    const next = await book('01022223333');
    expect(next.status).toBe(201);
    await api.post(`/api/public/bookings/${next.body.code}/cancel`);
  });

  it('waits for a guest who is on the payment page, and refuses new payments after the deadline', async () => {
    const code = await accepted('01033334444');
    const pay = await payLink(code);
    // Their payment was opened a moment before the deadline.
    await db.update(schema.reservations).set({ depositDueAt: new Date(Date.now() - 1000) }).where(eq(schema.reservations.code, code));
    expect(await expireDeposits()).toBe(0);
    expect((await api.post(`/api/public/bookings/${code}/pay`)).body.error).toBe('deposit_late');
    await api.post(`/dev/pay/${pay}`, { result: 'paid' });
    expect((await res(code)).status).toBe('confirmed');
    expect(await expireDeposits(new Date(Date.now() + 48 * HOUR))).toBe(0);
    await api.post(`${v()}/reservations/${(await res(code)).id}/cancel`);
  });

  it('a late payment brings the booking back when the table is still free, else it is a refund', async () => {
    const a = await accepted('01044445555'), payA = await payLink(a);
    await expireNow(a);
    await api.post(`/dev/pay/${payA}`, { result: 'paid' });
    expect((await res(a)).status).toBe('confirmed');
    await api.post(`${v()}/reservations/${(await res(a)).id}/cancel`);
    await api.post(`${v()}/reservations/${(await res(a)).id}/refund-deposit`);

    const b = await accepted('01055556666'), payB = await payLink(b);
    await expireNow(b);
    expect((await book('01066667777')).status).toBe(201);
    await api.post(`/dev/pay/${payB}`, { result: 'paid' });
    const r = await res(b);
    expect(r.status).toBe('cancelled');
    expect(r.depositPaidAt).not.toBeNull();
    const due = (await api.get(`${v()}/reservations?date=${r.date}&refund=due`)).body.map((x: any) => x.code);
    expect(due).toContain(b);
    expect(due).not.toContain(a);
    expect((await api.post(`${v()}/reservations/${r.id}/refund-deposit`)).status).toBe(200);
    expect((await api.get(`/api/public/bookings/${b}`)).body.deposit.refunded).toBe(true);
  });

  it('a venue can switch the limit off, and a new payment link gives the full time again', async () => {
    await db.delete(schema.reservationGuests); await db.delete(schema.reservations);
    await api.patch(v(), { settings: { depositHours: 0 } });
    const code = await accepted('01077778888');
    expect((await res(code)).depositDueAt).toBeNull();
    expect(await expireDeposits(new Date(Date.now() + 100 * HOUR))).toBe(0);
    await api.patch(v(), { settings: { depositHours: 2 } });
    await api.post(`${v()}/reservations/${(await res(code)).id}/resend`);
    expect(+(await res(code)).depositDueAt!).toBeGreaterThan(Date.now() + 25 * 60_000);
  });
});
