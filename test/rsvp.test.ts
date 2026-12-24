import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { db, pool, schema } from '../src/db/index.js';
import { config } from '../src/config.js';
import { finishReplies } from '../src/modules/rsvp.js';
import { freshApp, client } from './helpers.js';

// The door's own QR reader, as the browser loads it.
const box: any = {}; box.self = box; vm.runInNewContext(`(function(){${readFileSync(new URL('../web/vendor/jsQR.js', import.meta.url), 'utf8')}}).call(self)`, box);
const jsQR = box.jsQR;
let app: FastifyInstance;
let staff: ReturnType<typeof client>, guest: ReturnType<typeof client>;
let venueId = '', eventId = '';
const zone: Record<string, string> = {}, seat: Record<string, string> = {};
const ev = (p = '') => `/api/venues/${venueId}/events/${eventId}${p}`;
let n = 0;
const num = () => `010${String(20000000 + ++n)}`;
const intl = (p: string) => '+2' + p;
/** Invites one guest and gives back their link token and order. */
async function invite(more: object = {}, phone = num()) {
  const r = await staff.post(ev('/invites'), { zoneId: zone.Floor, firstName: 'Sara', lastName: 'Adel', phone, channels: ['whatsapp'], ...more });
  expect(r.status).toBe(201);
  const [o] = await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.id, r.body.id));
  return { id: o.id, token: o.inviteToken!, phone };
}
const reply = (t: string, body: object) => guest.post(`/api/public/invite/${t}/answer`, body);
const sentTo = (phone: string) => db.select().from(schema.messages).where(eq(schema.messages.to, intl(phone))).orderBy(desc(schema.messages.createdAt));
const tickets = (orderId: string) => db.select().from(schema.tickets).where(eq(schema.tickets.orderId, orderId)).orderBy(schema.tickets.plusOne);
const left = async (name: string) => (await staff.get(ev())).body.zones.find((z: any) => z.name === name).realLeft;

beforeAll(async () => {
  config.whatsapp.newTemplates.push('xtra_ticket_qr');
  app = await freshApp();
  staff = client(app); guest = client(app);
  await staff.login('admin@xtra.eg', 'admin1234');
  venueId = (await staff.post('/api/admin/venues', { name: 'Reply Hall', features: ['ticketing'], owner: { name: 'Owner', email: 'o@r.eg', password: 'password1' } })).body.venue.id;
  eventId = (await staff.post(`/api/venues/${venueId}/events`, { title: 'Reply Night', startsAt: new Date(Date.now() + 10 * 60_000).toISOString(), inviteOnly: true })).body.id;
  const map = (await staff.put(ev('/map'), { zones: [
    { name: 'Floor', kind: 'standing', capacity: 12, x: 0, y: 0, w: 10, h: 4 },
    { name: 'Tiny', kind: 'standing', capacity: 1, x: 0, y: 5, w: 10, h: 4 },
    { name: 'Stalls', kind: 'seated', x: 0, y: 9, w: 10, h: 4, seats: ['A-1', 'A-2', 'A-3', 'B-1'].map((label) => ({ label })) },
    { name: 'VIP', kind: 'table', x: 0, y: 15, w: 10, h: 4, seats: [{ label: 'V1', seats: 4 }] },
  ] })).body;
  await staff.patch(ev(), { status: 'published' });
  for (const z of map.zones) zone[z.name] = z.id;
  for (const s of map.seats) seat[s.label] = s.id;
});
afterAll(async () => { config.whatsapp.newTemplates.length = 0; await app.close(); await pool.end(); });

describe('invitations that ask for a reply', () => {
  it('without it, an invitation sends the ticket straight away as before', async () => {
    const i = await invite({ qty: 2 });
    expect(i.token).toBeNull();
    expect((await tickets(i.id)).length).toBe(2);
    expect((await sentTo(i.phone))[0].kind).toBe('ticket_order');
    await staff.del(ev(`/invites/${i.id}`));
  });

  it('asks first with two buttons, and sends no ticket', async () => {
    expect((await staff.patch(ev(), { rsvp: { on: true, plusMax: 1, askName: true }, qrDelivery: 'qr' })).status).toBe(200);
    const i = await invite();
    const m = await sentTo(i.phone);
    expect(m).toHaveLength(1);
    expect(m[0].payload!.whatsappTemplate).toMatchObject({ name: 'xtra_rsvp', header: 'Reply Hall', button: [`i/${i.token}/yes`, `i/${i.token}/no`] });
    const v = await guest.get(`/api/public/invite/${i.token}`);
    expect(v.body).toMatchObject({ state: 'ask', name: 'Sara', plusMax: 1, ticketUrl: null });
    // Not a ticket in their account yet.
    const code = (await guest.post('/api/guest/otp', { phone: i.phone })).body.code;
    const me = client(app); me.setToken((await guest.post('/api/guest/verify', { phone: i.phone, code })).body.token);
    expect((await me.get('/api/guest/me')).body.tickets).toHaveLength(0);
    await reply(i.token, { answer: 'yes', plus: [] });
    expect((await me.get('/api/guest/me')).body.tickets).toHaveLength(1);
  });

  it('attending, then a +1: each gets their own QR on their own number', async () => {
    const i = await invite(), friend = num(), before = await left('Floor');
    expect((await reply(i.token, { answer: 'yes' })).body.state).toBe('plus');
    expect(await sentTo(i.phone)).toHaveLength(1); // nothing more until the +1 question is answered
    expect((await reply(i.token, { answer: 'yes', plus: [{ phone: friend }] })).body.error).toBe('name_needed');
    expect((await reply(i.token, { answer: 'yes', plus: [{ phone: '0123', name: 'Omar' }] })).body.error).toBe('phone_invalid');
    expect((await reply(i.token, { answer: 'yes', plus: [{ phone: i.phone, name: 'Omar' }] })).body.error).toBe('phone_own');
    const r = await reply(i.token, { answer: 'yes', plus: [{ phone: friend, name: 'Omar Nabil' }] });
    expect(r.body).toMatchObject({ state: 'done', plus: [{ name: 'Omar Nabil' }] });
    expect(JSON.stringify(r.body)).not.toContain(friend.slice(1)); // a forwarded link does not show the number
    const [mine, theirs] = await tickets(i.id);
    expect(theirs).toMatchObject({ plusOne: true, phone: intl(friend), firstName: 'Omar', lastName: 'Nabil' });
    const a = await sentTo(i.phone), b = await sentTo(friend);
    expect(a.map((m) => m.kind)).toEqual(['ticket_qr', 'invite_rsvp']);
    expect(b.map((m) => m.kind)).toEqual(['ticket_qr']);
    expect(a[0].body).toContain(mine.linkToken); expect(a[0].body).not.toContain(theirs.linkToken);
    expect(b[0].body).toContain(theirs.linkToken); expect(b[0].body).not.toContain(mine.linkToken);
    expect(await left('Floor')).toBe(before - 1);
    // One +1 only, and nobody twice.
    expect((await reply(i.token, { answer: 'yes', plus: [{ id: theirs.id }, { phone: num(), name: 'X Y' }] })).body.error).toBe('plus_limit');
    const other = await invite();
    expect((await reply(other.token, { answer: 'yes', plus: [{ phone: friend, name: 'Omar' }] })).body.error).toBe('phone_taken');
    // Swapping the +1 stops the old QR and tells only the new one.
    const second = num();
    expect((await reply(i.token, { answer: 'yes', plus: [{ phone: second, name: 'Laila' }] })).status).toBe(200);
    expect(await sentTo(second)).toHaveLength(1);
    expect(await sentTo(i.phone)).toHaveLength(2);
    expect((await staff.post(`/api/venues/${venueId}/checkin`, { token: theirs.qrToken })).body.ok).not.toBe(true);
    expect((await staff.post(`/api/venues/${venueId}/checkin`, { token: mine.qrToken })).body.ok).toBe(true);
    // Already inside: too late to say no.
    expect((await reply(i.token, { answer: 'no' })).body.error).toBe('checked_in');
    const row = (await staff.get(ev('/invites'))).body.find((x: any) => x.id === i.id);
    expect(row).toMatchObject({ rsvp: 'yes', name: 'Sara Adel', tickets: 2, plus: [{ name: 'Laila', phone: intl(second) }] });
  });

  it('not attending gives the place back, and they can still change their mind', async () => {
    const i = await invite({ zoneId: zone.Tiny });
    expect(await left('Tiny')).toBe(0);
    // No room for a +1, but the guest keeps their own place.
    expect((await reply(i.token, { answer: 'yes', plus: [{ phone: num(), name: 'Omar' }] })).body.error).toBe('sold_out');
    expect((await reply(i.token, { answer: 'no' })).body.state).toBe('no');
    expect(await left('Tiny')).toBe(1);
    const [t] = await tickets(i.id);
    expect((await staff.post(`/api/venues/${venueId}/checkin`, { token: t.qrToken })).body.ok).not.toBe(true);
    // The same sheet again must not ask them twice.
    expect((await staff.post(ev('/invites/bulk'), { zoneId: zone.Floor, people: [{ firstName: 'Sara', phone: i.phone }], channels: ['whatsapp'], skipInvited: true })).body).toMatchObject({ invited: 0, skipped: 1 });
    const other = await invite({ zoneId: zone.Tiny });
    expect((await reply(i.token, { answer: 'yes' })).body.error).toBe('sold_out');
    await reply(other.token, { answer: 'no' });
    expect((await reply(i.token, { answer: 'yes', plus: [] })).body.state).toBe('done');
    expect(await left('Tiny')).toBe(0);
  });

  it('own seats: the +1 sits next to the guest; a whole table can be filled', async () => {
    const i = await invite({ zoneId: zone.Stalls, seatId: seat['A-2'] });
    await reply(i.token, { answer: 'yes', plus: [{ phone: num(), name: 'Omar' }] });
    const [, p] = await tickets(i.id);
    expect(p.seatId).toBe(seat['A-1']);
    expect(await left('Stalls')).toBe(2);
    await reply(i.token, { answer: 'no' });
    expect(await left('Stalls')).toBe(4);
    const t = await invite({ zoneId: zone.VIP, seatId: seat.V1 });
    expect((await guest.get(`/api/public/invite/${t.token}`)).body.plusMax).toBe(3);
    const three = [1, 2, 3].map((k) => ({ phone: num(), name: `Guest ${k}` }));
    expect((await reply(t.token, { answer: 'yes', plus: three })).body.plus).toHaveLength(3);
    expect((await tickets(t.id)).every((x) => x.seatId === seat.V1)).toBe(true);
  });

  it('a guest who stops before the +1 question still gets the QR', async () => {
    const i = await invite();
    await reply(i.token, { answer: 'yes' });
    await finishReplies();
    expect(await sentTo(i.phone)).toHaveLength(1);
    await db.update(schema.ticketOrders).set({ rsvpAt: new Date(Date.now() - 11 * 60_000) }).where(eq(schema.ticketOrders.id, i.id));
    expect(await finishReplies()).toBe(1);
    expect((await sentTo(i.phone))[0].kind).toBe('ticket_qr');
    expect(await finishReplies()).toBe(0);
    await reply(i.token, { answer: 'no' });
  });

  it('staff can answer for a guest, ask again, and give one guest their own number of +1s', async () => {
    const i = await invite({ plusMax: 0 }), quiet = await invite();
    expect((await reply(i.token, { answer: 'yes' })).body.state).toBe('done'); // nothing to ask, so the QR goes at once
    const r = await staff.post(ev('/invites/remind'));
    expect(r.body.sent).toBeGreaterThan(0);
    expect((await sentTo(quiet.phone)).map((m) => m.kind)).toEqual(['invite_rsvp', 'invite_rsvp']);
    expect(await sentTo(i.phone)).toHaveLength(2);
    expect((await staff.post(ev(`/invites/${quiet.id}/reply`), { answer: 'yes', plus: [{ phone: num() }] })).body.rsvp).toBe('yes');
    expect((await tickets(quiet.id))[1]).toMatchObject({ firstName: 'Guest', lastName: 'of Sara' });
    await staff.post(ev(`/invites/${quiet.id}/reply`), { answer: 'no' });
  });

  it('closes on the reply-by time and when the invitation is cancelled', async () => {
    const i = await invite();
    await staff.patch(ev(), { rsvp: { on: true, plusMax: 1, closesAt: new Date(Date.now() - 1000).toISOString() } });
    expect((await guest.get(`/api/public/invite/${i.token}`)).body.state).toBe('closed');
    expect((await reply(i.token, { answer: 'yes' })).body.error).toBe('closed');
    await staff.patch(ev(), { rsvp: { on: true, plusMax: 1, closesAt: null } });
    await staff.del(ev(`/invites/${i.id}`));
    expect((await guest.get(`/api/public/invite/${i.token}`)).body.state).toBe('cancelled');
    expect((await reply(i.token, { answer: 'yes' })).status).toBe(409);
    expect((await guest.get('/api/public/invite/aaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
  });

  it('until WhatsApp approves the buttons, it goes by email only and says so', async () => {
    config.whatsapp.token = 'x';
    try {
      const r = await staff.post(ev('/invites'), { zoneId: zone.Floor, firstName: 'Ali', phone: num(), channels: ['whatsapp'] });
      expect(r.body.error).toBe('whatsapp_waiting');
      const phone = num();
      expect((await staff.post(ev('/invites'), { zoneId: zone.Floor, firstName: 'Ali', phone, email: 'ali@example.com', channels: ['whatsapp', 'email'] })).status).toBe(201);
      expect(await sentTo(phone)).toHaveLength(0);
      const [mail] = await db.select().from(schema.messages).where(and(eq(schema.messages.to, 'ali@example.com'), eq(schema.messages.kind, 'invite_rsvp')));
      expect(mail.payload!.html).toContain('/yes?m=1'); expect(mail.payload!.html).toContain('/no?m=1');
    } finally { config.whatsapp.token = ''; }
  });
});

describe('QR design', () => {
  it('puts a QR that scans, and the name in Arabic or English, on the venue\'s picture', async () => {
    const pic = await sharp({ create: { width: 900, height: 1400, channels: 3, background: '#20304f' } }).jpeg().toBuffer();
    const { url } = (await staff.post(`/api/venues/${venueId}/media`, { data: `data:image/jpeg;base64,${pic.toString('base64')}` })).body;
    const text = { on: true, x: 0.5, y: 0.9, size: 0.06, color: '#ffffff' };
    const design = { image: url, qr: { x: 0.95, y: 0.5, size: 0.4 }, name: text, type: { ...text, y: 0.96 } };
    expect((await staff.patch(ev(), { ticketDesign: { ...design, image: 'https://evil.example/x.jpg' } })).status).toBe(400);
    expect((await staff.patch(ev(), { ticketDesign: { ...design, qr: { ...design.qr, size: 0.05 } } })).status).toBe(400);
    expect((await staff.patch(ev(), { ticketDesign: design })).status).toBe(200);
    for (const name of ['سارة <b> & حسن', 'A very long guest name that would never fit on one line of a picture']) {
      const i = await invite({ firstName: name.slice(0, 60), lastName: '' });
      await reply(i.token, { answer: 'yes', plus: [] });
      const link = (await sentTo(i.phone))[0].payload!.whatsappTemplate!.headerMedia!.link;
      expect(link).toMatch(/\.jpg$/);
      const res = await app.inject({ url: link.replace('http://test.local', '') });
      expect(res.headers['content-type']).toBe('image/jpeg');
      const { data, info } = await sharp(res.rawPayload).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([1080, 1680]);
      const [t] = await tickets(i.id);
      expect(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data).toBe(t.qrToken);
      await reply(i.token, { answer: 'no' });
      expect((await app.inject({ url: link.replace('http://test.local', '') })).statusCode).toBe(404);
    }
  });

  it('the ticket page hands the picture only to the ticket\'s owner', async () => {
    await staff.patch(ev(), { qrDelivery: 'link' });
    const i = await invite();
    await reply(i.token, { answer: 'yes', plus: [] });
    const [t] = await tickets(i.id);
    expect((await guest.get(`/api/public/pass/${t.linkToken}`)).body.card).toBeUndefined();
    expect((await app.inject({ url: `/api/public/pass/${t.linkToken}/card.jpg` })).statusCode).toBe(404);
    const code = (await guest.post('/api/guest/otp', { phone: i.phone })).body.code;
    const me = client(app); me.setToken((await guest.post('/api/guest/verify', { phone: i.phone, code })).body.token);
    const { card } = (await me.get(`/api/public/pass/${t.linkToken}`)).body;
    expect((await app.inject({ url: card })).headers['content-type']).toBe('image/jpeg');
  });
});
