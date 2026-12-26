import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { client, freshApp } from './helpers.js';
import { db, pool, schema } from '../src/db/index.js';
import { nightOf } from '../src/lib/dates.js';
import { finishSeats } from '../src/modules/table-guests.js';
import { tableReply } from '../src/modules/table-guests-chat.js';
import { doorCount } from '../src/modules/door.js';

let app: FastifyInstance, api: ReturnType<typeof client>, pub: ReturnType<typeof client>;
let venueId = '', iftar = '', suhoor = '', dish = '';
const T: Record<string, string> = {};
const day = (n: number) => new Date(Date.parse(`${nightOf()}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const NIGHT = day(3);
const v = (p = '') => `/api/venues/${venueId}${p}`;
let n = 0;
const num = () => `010${30000000 + ++n}`, intl = (p: string) => `+2${p}`;
const G = schema.reservationGuests;

/** A confirmed booking for a company, on the given tables. */
async function company(partySize: number, tables: string[], over: Record<string, unknown> = {}) {
  const phone = num();
  const r = await api.post(v('/reservations'), { date: NIGHT, slotId: iftar, partySize, booker: { name: 'Nile Trading', phone }, depositMode: 'none', ...over });
  expect(r.status).toBe(201);
  if (tables.length) expect((await api.put(v(`/reservations/${r.body.id}/tables`), { tableIds: tables })).status).toBe(200);
  return { id: r.body.id as string, code: r.body.code as string, phone, at: (p = '') => v(`/reservations/${r.body.id}${p}`) };
}
const list = async (c: { at: (p?: string) => string }) => (await api.get(c.at('/guests'))).body;
const row = async (phone: string) => (await db.select().from(G).where(and(eq(G.phone, intl(phone)))).orderBy(desc(G.createdAt)))[0];
const sentTo = (phone: string) => db.select().from(schema.messages).where(eq(schema.messages.to, intl(phone))).orderBy(desc(schema.messages.createdAt));
const reply = (t: string, body: object) => pub.post(`/api/public/invite/${t}/answer`, body);
const invite = async (c: { at: (p?: string) => string }, name: string, more: object = {}) => {
  const phone = num(), r = await api.post(c.at('/guests'), { people: [{ name, phone }], ...more });
  expect(r.body.skipped).toEqual([]);
  return { ...(await row(phone)), local: phone, token: (await row(phone)).inviteToken! };
};
const cancel = (c: { at: (p?: string) => string }) => api.post(c.at('/cancel'));

beforeAll(async () => {
  app = await freshApp(); api = client(app); pub = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Tent Hall', owner: { name: 'Owner', email: 'owner@hall.eg', password: 'password1' } })).body.venue.id;
  const floor = (await api.put(v('/floor'), { items: [
    { ref: 'z', kind: 'zone', label: 'Main tent', x: 0, y: 0, w: 900, h: 600 },
    ...[['T1', 4], ['T2', 4], ['T3', 6], ['T4', 4]].map(([label, seats], i) => ({ kind: 'table', shape: 'round', label, x: 100 + i * 150, y: 100, w: 1, h: 1, seats, zoneRef: 'z' })),
  ] })).body;
  for (const t of floor) if (t.kind === 'table') T[t.label] = t.id;
  iftar = (await api.post(v('/sittings'), { name: 'Iftar', startsAt: '17:15', endsAt: '20:30', fromDate: day(0), toDate: day(20) })).body.id;
  suhoor = (await api.post(v('/sittings'), { name: 'Suhoor', startsAt: '22:00', endsAt: '03:00', fromDate: day(0), toDate: day(20) })).body.id;
  dish = (await api.post(v('/menu'), { category: 'Drinks', name: 'Tamarind', price: 5000, station: 'bar' })).body.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('one booking on several tables', () => {
  it('holds every table for its sitting, and only that sitting', async () => {
    const c = await company(8, [T.T1, T.T2]);
    const other = { date: NIGHT, slotId: iftar, partySize: 2, tableId: T.T2, booker: { name: 'Mona Adel', phone: num() }, depositMode: 'none' };
    expect((await api.post(v('/reservations'), other)).body.error).toBe('table_taken');
    const late = await api.post(v('/reservations'), { ...other, slotId: suhoor });
    expect(late.status).toBe(201);
    const slots = (await pub.get(`/api/public/venues/tent-hall/slots?date=${NIGHT}`)).body.slots;
    expect(slots.find((s: any) => s.id === iftar).takenTables.sort()).toEqual([T.T1, T.T2].sort());
    const one = (await api.post(v('/reservations'), { ...other, tableId: undefined })).body;
    expect((await api.post(v(`/reservations/${one.id}/table`), { tableId: T.T2 })).body.error).toBe('table_taken');
    expect((await api.put(v(`/reservations/${one.id}/tables`), { tableIds: [T.T3, T.T1] })).body.error).toBe('table_taken');
    const map = (await api.get(v('/floor'))).body;
    expect((await api.put(v('/floor'), { items: map.filter((i: any) => i.label !== 'T2') })).body.error).toBe('table_in_use');
    for (const id of [one.id, late.body.id]) await api.post(v(`/reservations/${id}/cancel`));
    await cancel(c);
  });

  it('has one bill: every table opens it, and the kitchen sees which table ordered', async () => {
    await api.patch(v(), { settings: { tableOrdering: { on: true, pay: false } } });
    const c = await company(8, [T.T1, T.T2], { date: day(0) });
    expect((await api.post(c.at('/seat'))).status).toBe(200);
    const qr = (await api.get(v('/table-qr'))).body, link = (id: string) => qr.find((t: any) => t.tableId === id).url.split('/q/')[1];
    expect((await pub.post(`/api/public/table/${link(T.T2)}/order`, { items: [{ menuItemId: dish, qty: 2 }] })).status).toBe(200);
    expect((await pub.get(`/api/public/table/${link(T.T1)}/live`)).body.bill.lines).toMatchObject([{ name: 'Tamarind', qty: 2 }]);
    expect((await pub.get(`/api/public/table/${link(T.T4)}/live`)).body.seated).toBe(false);
    expect((await api.get(v('/kitchen'))).body.open[0].table).toBe('T2');
    expect((await api.post(v('/tabs'), { tableId: T.T2, guestName: 'Walk in' })).body.error).toBe('tab_exists');
    const now = (await api.get(v(`/tonight?sitting=${iftar}`))).body.tables.filter((t: any) => t.state === 'seated').map((t: any) => t.table.label);
    expect(now.sort()).toEqual(['T1', 'T2']);
    const tab = (await api.get(v('/tabs'))).body.find((t: any) => t.reservationId === c.id);
    await api.post(v(`/tabs/${tab.id}/pay`), { method: 'cash' });
  });
});

describe('inviting guests to the host\'s tables', () => {
  it('asks first, then sends a pass that says the table', async () => {
    const c = await company(8, [T.T1, T.T2]);
    const s = await invite(c, 'Sara Hassan');
    const [ask] = await sentTo(s.local);
    expect(ask).toMatchObject({ kind: 'invite_rsvp', ref: `seat:${s.id}` });
    expect(ask.payload!.whatsappTemplate!.params).toContain('Iftar with Nile Trading');
    expect((await pub.get(`/api/public/invite/${s.token}`)).body).toMatchObject({ kind: 'table', state: 'ask', name: 'Sara', place: 'Table T1', plusMax: 1, ticketUrl: null });
    // No pass before a yes: not at the door, not by link.
    expect((await pub.get(`/api/public/pass/${s.linkToken}`)).status).toBe(404);

    const friend = num();
    expect((await reply(s.token, { answer: 'yes' })).body.state).toBe('plus');
    expect(await sentTo(s.local)).toHaveLength(1);
    expect((await reply(s.token, { answer: 'yes', plus: [{ phone: s.local }] })).body.error).toBe('phone_own');
    const r = (await reply(s.token, { answer: 'yes', plus: [{ phone: friend }] })).body;
    expect(r).toMatchObject({ state: 'done', place: 'Table T1', plus: [{ name: 'Guest of Sara', table: 'T1' }] });
    expect(JSON.stringify(r)).not.toContain(friend.slice(1));
    for (const p of [s.local, friend]) {
      const [m] = await sentTo(p);
      expect(m.kind).toBe('booking_pass');
      expect(m.payload!.whatsappTemplate).toMatchObject({ name: 'xtra_booking_pass' });
      expect(m.payload!.whatsappTemplate!.params![2]).toMatch(/, table T1$/);
    }
    // Their pass opens on their own number, with their table on the map.
    const me = client(app), code = (await pub.post('/api/guest/otp', { phone: friend })).body.code;
    me.setToken((await pub.post('/api/guest/verify', { phone: friend, code })).body.token);
    const link = (await row(friend)).linkToken;
    expect((await pub.get(`/api/public/pass/${link}`)).body.locked).toBe(true);
    expect((await me.get(`/api/public/pass/${link}`)).body).toMatchObject({ type: 'booking', title: 'Iftar with Nile Trading', map: { table: 'T1', tableId: T.T1 } });
    expect((await me.get('/api/guest/me')).body.passes).toHaveLength(1);
    await cancel(c);
  });

  it('keeps a guest and their +1 together, and never overfills a table', async () => {
    const c = await company(8, [T.T1, T.T2]); // the booker sits at T1, so 3 chairs are left there
    const a = await invite(c, 'Ali'), b = await invite(c, 'Basma'), d = await invite(c, 'Dina');
    expect([a, b, d].map((x) => x.tableId)).toEqual([T.T1, T.T1, T.T1]);
    const p = num();
    await reply(a.token, { answer: 'yes', plus: [{ phone: p }] });
    expect((await row(a.local)).tableId).toBe(T.T2);
    expect((await row(p)).tableId).toBe(T.T2);
    const L = await list(c);
    expect(L.tables.map((t: any) => t.used)).toEqual([3, 2]);
    expect(L.places).toMatchObject({ booked: 8, left: 3 });
    // A no gives the chair back, a second thought takes one again.
    expect((await reply(a.token, { answer: 'no' })).body.state).toBe('no');
    expect(await row(p)).toBeUndefined();
    expect((await list(c)).places.left).toBe(5);
    expect((await reply(a.token, { answer: 'yes', plus: [] })).body).toMatchObject({ state: 'done', place: 'Table T2' });
    await cancel(c);
  });

  it('stops at the size of the booking, and says why each line was left out', async () => {
    const c = await company(3, [T.T3]);
    const one = num();
    const r = (await api.post(c.at('/guests'), { people: [{ name: 'One', phone: one }, { name: 'Again', phone: one }, { name: 'Bad', phone: '0123' }, { name: 'Nobody' }, { name: 'Two', email: 'Two@x.eg' }, { name: 'Three', phone: num() }] })).body;
    expect(r.invited).toBe(2);
    expect(r.skipped.map((s: any) => [s.row, s.why])).toEqual([[1, 'Already on the list'], [2, 'Check the number'], [3, 'No WhatsApp number or email'], [5, 'The booking is for 3, and every place is given']]);
    // Nobody is asked for a +1 there is no place for.
    const t = (await row(one)).inviteToken!;
    expect((await reply(t, { answer: 'yes' })).body).toMatchObject({ state: 'done', plusMax: 0 });
    expect((await reply(t, { answer: 'yes', plus: [{ phone: num() }] })).body.error).toBe('plus_limit');
    await cancel(c);
  });

  it('two people can not take the last chair at once', async () => {
    const c = await company(4, [T.T1]); // booker + 3
    const a = await invite(c, 'Ali'), b = await invite(c, 'Basma');
    const out = await Promise.all([a, b].map((x) => reply(x.token, { answer: 'yes', plus: [{ phone: num() }] })));
    expect(out.map((o) => o.status).sort()).toEqual([200, 400]);
    expect((await list(c)).tables[0].used).toBe(4);
    await cancel(c);
  });

  it('follows the host when tables change', async () => {
    const c = await company(10, [T.T1, T.T2]);
    const a = await invite(c, 'Ali', { tableId: T.T2 }), b = await invite(c, 'Basma');
    expect(a.tableId).toBe(T.T2);
    // The main table is swapped: its guests move with it.
    await api.post(c.at('/table'), { tableId: T.T3 });
    expect((await row(b.local)).tableId).toBe(T.T3);
    expect((await row(a.local)).tableId).toBe(T.T2);
    // T2 goes: Ali gets a chair at what is left.
    const L = (await api.put(c.at('/tables'), { tableIds: [T.T3] })).body;
    expect(L.tables).toHaveLength(1);
    expect((await row(a.local)).tableId).toBe(T.T3);
    await cancel(c);
  });

  it('gives everyone a chair once a booking without a table gets one', async () => {
    const c = await company(4, []);
    const a = await invite(c, 'Ali');
    expect(a.tableId).toBeNull();
    expect((await reply(a.token, { answer: 'yes', plus: [] })).body.place).toBe('');
    await api.put(c.at('/tables'), { tableIds: [T.T4] });
    expect((await row(a.local)).tableId).toBe(T.T4);
    await cancel(c);
  });

  it('staff seat, answer for and remove guests; settings decide what is asked', async () => {
    const c = await company(8, [T.T1, T.T2]);
    let L = (await api.patch(c.at('/hosting'), { title: 'Nile Trading iftar', ask: false, plusMax: 0 })).body;
    expect(L.hosting).toMatchObject({ title: 'Nile Trading iftar', ask: false, plusMax: 0, host: false });
    const a = await invite(c, 'Ali');
    expect(a.rsvp).toBe('yes');
    expect((await sentTo(a.local))[0].kind).toBe('booking_pass'); // straight away
    await api.patch(c.at('/hosting'), { ask: true });
    const b = await invite(c, 'Basma');
    L = (await api.patch(c.at(`/guests/${b.id}`), { tableId: T.T2, answer: 'yes' })).body;
    expect(L.guests.find((g: any) => g.id === b.id)).toMatchObject({ rsvp: 'yes', done: true, tableId: T.T2 });
    expect((await api.patch(c.at(`/guests/${b.id}`), { tableId: T.T3 })).body.error).toBe('table_unknown');
    expect((await api.del(c.at(`/guests/${b.id}`))).body.guests).toHaveLength(1);
    expect((await pub.get(`/api/public/invite/${b.token}`)).status).toBe(404);
    // The booking list never shows a link that answers for a guest.
    const raw = JSON.stringify((await api.get(v(`/reservations?date=${NIGHT}`))).body);
    expect(raw).not.toContain(a.token);
    await cancel(c);
    // Everyone invited hears that it is off, with nothing about the host's money.
    expect((await sentTo(a.local))[0]).toMatchObject({ kind: 'booking_cancelled' });
    expect((await pub.get(`/api/public/invite/${a.token}`)).body.state).toBe('cancelled');
  });

  it('a guest who leaves before the +1 question still gets a pass', async () => {
    const c = await company(6, [T.T3]), a = await invite(c, 'Ali');
    await reply(a.token, { answer: 'yes' });
    expect(await finishSeats()).toBe(0);
    expect(await finishSeats(-1000)).toBe(1);
    expect((await sentTo(a.local))[0].kind).toBe('booking_pass');
    await cancel(c);
  });

  it('only for confirmed bookings, and only for staff who manage bookings', async () => {
    const r = await pub.post('/api/public/venues/tent-hall/bookings', { date: NIGHT, slotId: iftar, partySize: 4, booker: { name: 'Mona Adel', phone: num(), email: 'm@x.eg' } });
    const [b] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, r.body.code));
    expect((await api.post(v(`/reservations/${b.id}/guests`), { people: [{ name: 'Ali', phone: num() }] })).body.error).toBe('not_confirmed');
    expect((await pub.get(v(`/reservations/${b.id}/guests`))).status).toBe(401);
  });
});

describe('at the door', () => {
  it('shows each guest\'s own table, and counts who really came', async () => {
    const c = await company(8, [T.T3, T.T4], { date: day(0) });
    await db.update(schema.reservations).set({ slotLabel: '05:59 to 06:00' }).where(eq(schema.reservations.id, c.id));
    const a = await invite(c, 'Ali Samir', { tableId: T.T4 }), b = await invite(c, 'Basma');
    const scan = (token: string) => api.post(v('/checkin'), { token });
    expect((await scan(a.qrToken)).body).toMatchObject({ ok: false, reason: 'not_confirmed' });
    await reply(a.token, { answer: 'yes', plus: [] });
    const before = (await doorCount(venueId)).byType.bookings;
    expect((await scan(a.qrToken)).body).toMatchObject({ ok: true, name: 'Ali Samir', table: 'T4', host: 'Iftar with Nile Trading' });
    expect((await scan(a.qrToken)).body.reason).toBe('already_in');
    expect((await doorCount(venueId)).byType.bookings).toBe(before + 1);
    expect((await reply(a.token, { answer: 'no' })).body.error).toBe('checked_in');
    // Checking in the host's party does not check in guests who are still on their way.
    await reply(b.token, { answer: 'yes', plus: [] });
    await api.post(v('/checkin/manual'), { reservationId: c.id });
    expect((await row(b.local)).checkedInAt).toBeNull();
    expect((await api.post(v('/checkin/manual'), { passId: b.id })).body).toMatchObject({ ok: true, table: 'T3' });
  });
});

describe('the host, from their booking page', () => {
  it('invites after a sign in, when staff turned it on', async () => {
    const c = await company(6, [T.T1, T.T2]), url = `/api/public/bookings/${c.code}/guests`;
    expect((await pub.get(url)).status).toBe(403);
    expect((await pub.get(`/api/public/bookings/${c.code}`)).body.hosting).toBe(false);
    await api.patch(c.at('/hosting'), { host: true });
    expect((await pub.get(`/api/public/bookings/${c.code}`)).body.hosting).toBe(true);
    expect((await pub.get(url)).body.error).toBe('sign_in');
    const sign = async (phone: string) => { const me = client(app), code = (await pub.post('/api/guest/otp', { phone })).body.code; me.setToken((await pub.post('/api/guest/verify', { phone, code })).body.token); return me; };
    expect((await (await sign(num())).get(url)).body.error).toBe('sign_in');
    const host = await sign(c.phone), guest = num(), plus = num();
    expect((await host.post(url, { people: [{ name: 'Sara Hassan', phone: guest }] })).body).toMatchObject({ invited: 1, skipped: [] });
    const s = await row(guest);
    await reply(s.inviteToken!, { answer: 'yes', plus: [{ phone: plus }] });
    const L = (await host.get(url)).body;
    expect(L.guests).toHaveLength(2);
    expect(JSON.stringify(L)).not.toContain(plus.slice(1)); // a +1's number is between them and the venue
    expect((await host.patch(`${url}/${s.id}`, { tableId: T.T2 })).body.guests.find((g: any) => g.id === s.id).tableId).toBe(T.T2);
    // The page itself, open to anyone with the link, lists none of them.
    expect(JSON.stringify((await pub.get(`/api/public/bookings/${c.code}`)).body)).not.toContain('Sara');
    await cancel(c);
  });
});

describe('answering in WhatsApp', () => {
  const say = (phone: string, more: object) => tableReply({ from: intl(phone).slice(1), id: `wamid.${++n}`, type: 'text', ...more } as any);
  const tap = (phone: string, id: string) => say(phone, { type: 'interactive', interactive: { button_reply: { id, title: 'x' } } });
  it('yes, a +1 by number, and both get their table', async () => {
    const c = await company(8, [T.T1, T.T2]), a = await invite(c, 'Ali Samir'), friend = num();
    expect(await tap(a.local, `rsvp:${a.token}:yes`)).toEqual({ ref: `seat:${a.id}`, venueId });
    expect((await sentTo(a.local))[0].body).toContain('Do you have a plus one?');
    await say(a.local, { text: { body: 'yes' } });
    await say(a.local, { text: { body: 'call me' } });
    expect((await sentTo(a.local))[0].body).toContain('could not read a number');
    await say(a.local, { text: { body: friend } });
    const mine = await sentTo(a.local);
    expect(mine[0].body).toContain('gets their own pass');
    expect(mine[1].body).toContain('Your table: *T1*');
    expect((await row(friend))).toMatchObject({ plusOf: a.id, tableId: T.T1 });
    // Not about an invitation any more: left for staff.
    expect(await say(a.local, { text: { body: 'is there parking?' } })).toBeNull();
    await tap(a.local, `rsvp:${a.token}:no`);
    expect((await row(a.local)).rsvp).toBe('no');
    expect(await row(friend)).toBeUndefined();
    await cancel(c);
  });
  it('leaves other people\'s buttons alone', async () => {
    expect(await tap(num(), 'rsvp:0123456789abcdef0123:yes')).toBeNull();
    expect(await say(num(), { text: { body: 'yes' } })).toBeNull();
  });
});
