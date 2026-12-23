import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { config } from '../src/config.js';
import { db, pool, schema } from '../src/db/index.js';
import { doorReader, nfcValue, readDoor, tagUid } from '../src/lib/nfc.js';
import { applePkpass, appleNfcReady, googleClass, googleObject, type PassInfo } from '../src/integrations/wallet.js';
import { client, fakeAppleCerts, freshApp, guestToken } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', eventId = '', laterId = '';
const v = () => `/api/venues/${venueId}`;
const scan = (token: string) => api.post(`${v()}/checkin`, { token }).then((r) => r.body);
const entry = (e: string, id = eventId) => api.patch(`${v()}/events/${id}`, { entry: e });

const newEvent = async (title: string, startsAt: Date) => {
  const id = (await api.post(`${v()}/events`, { title, startsAt: startsAt.toISOString() })).body.id;
  await api.put(`${v()}/events/${id}/map`, { zones: [{ name: 'Regular', kind: 'standing', price: 0, capacity: 100, x: 0, y: 0, w: 10, h: 10 }] });
  await api.patch(`${v()}/events/${id}`, { status: 'published' });
  return id as string;
};
const invite = async (name: string, phone: string, id = eventId) => {
  const zone = (await api.get(`/api/public/events/${id}`)).body.zones[0].id;
  const r = await api.post(`${v()}/events/${id}/invites`, { zoneId: zone, firstName: name, lastName: 'Test', phone, channels: ['whatsapp'] });
  expect(r.body.message ?? '').toBe('');
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.firstName, name));
  return t;
};

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Tap Bar', owner: { name: 'Owner', email: 'o@t.eg', password: 'password1' } })).body.venue.id;
  await api.login('o@t.eg', 'password1');
  eventId = await newEvent('Tap Night', new Date());
  laterId = await newEvent('Next Week', new Date(Date.now() + 7 * 864e5));
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('what the door reads', () => {
  it('tells a QR, a wallet tap, a card and a bare phone apart', () => {
    expect(readDoor('abcDEF-123_456789012345x')).toMatchObject({ via: 'qr' });
    expect(readDoor(nfcValue('abcDEF-123_456789012345x'))).toEqual({ via: 'nfc', token: 'abcDEF-123_456789012345x' });
    expect(readDoor('N.abcDEF-123_456789012345x.AAAAAAAAAAAAAAAA')).toEqual({ via: 'bad' });
    expect(readDoor('04:a2:2b:91:c0:5e:80')).toEqual({ via: 'tag', uid: '04A22B91C05E80' });
    expect(tagUid('04A22B91C05E80')).toBe('04A22B91C05E80');
    expect(readDoor('08:1f:22:33')).toEqual({ via: 'phone' });
    expect(Buffer.byteLength(nfcValue(crypto.randomBytes(18).toString('base64url')))).toBeLessThanOrEqual(64);
  });
});

describe('entry per event', () => {
  it('starts with the QR, and a tap does not open a QR event', async () => {
    const t = await invite('Nour', '01030000001');
    expect(await scan(nfcValue(t.qrToken))).toMatchObject({ ok: false, reason: 'qr_only' });
    expect(await scan('04:11:22:33:44:55:66')).toMatchObject({ ok: false, reason: 'unknown' });
    expect((await api.post(`${v()}/checkin/tag`, { tag: '04:11:22:33:44:55:66', ticketId: t.id })).body.error ?? '').toBeTruthy();
    expect(await scan(t.qrToken)).toMatchObject({ ok: true, name: 'Nour Test' });
  });

  it('NFC only: no QR on the ticket, a scanned QR is refused, tap and name both work', async () => {
    await entry('nfc');
    const t = await invite('Omar', '01030000002');
    const guest = client(app); guest.setToken(await guestToken(app, '01030000002'));
    const page = (await guest.get(`/api/public/pass/${t.linkToken}`)).body;
    expect(page).toMatchObject({ locked: false, entry: 'nfc', qr: null });
    expect(JSON.stringify(page)).not.toContain(t.qrToken);
    await api.patch(`${v()}/events/${eventId}`, { qrDelivery: 'qr' });
    expect((await api.get(`/api/public/qr/${t.linkToken}.png`)).status).toBe(404);
    expect(await scan(t.qrToken)).toMatchObject({ ok: false, reason: 'nfc_only', name: 'Omar Test' });
    expect(await scan(nfcValue(t.qrToken))).toMatchObject({ ok: true, name: 'Omar Test' });
    expect(await scan(nfcValue(t.qrToken))).toMatchObject({ ok: false, reason: 'already_in' });
    const byName = await invite('Hana', '01030000003');
    expect((await api.post(`${v()}/checkin/manual`, { ticketId: byName.id })).body).toMatchObject({ ok: true });
  });

  it('both: the QR and the tap open the same ticket once', async () => {
    await entry('both');
    const t = await invite('Salma', '01030000004');
    expect(await scan(t.qrToken)).toMatchObject({ ok: true });
    expect(await scan(nfcValue(t.qrToken))).toMatchObject({ ok: false, reason: 'already_in' });
  });
});

describe('cards and wristbands', () => {
  const band = '04:A2:2B:91:C0:5E:80', other = '04A22B91C05E81';
  it('a new one is linked to a guest, then lets them in once', async () => {
    const a = await invite('Karim', '01030000005'), b = await invite('Laila', '01030000006');
    const un = await scan(band);
    expect(un).toMatchObject({ ok: false, reason: 'tag_unlinked' });
    expect(un.events.map((e: any) => e.id)).toEqual([eventId]);
    expect((await api.post(`${v()}/checkin/tag`, { tag: band, ticketId: a.id })).body).toMatchObject({ name: 'Karim Test', tonight: true });
    // One wristband, one guest.
    expect((await api.post(`${v()}/checkin/tag`, { tag: band, ticketId: b.id })).status).toBe(409);
    // A lost one is replaced and stops working.
    await api.post(`${v()}/checkin/tag`, { tag: other, ticketId: a.id });
    expect(await scan(band)).toMatchObject({ reason: 'tag_unlinked' });
    expect(await scan('04a22b91c05e81')).toMatchObject({ ok: true, name: 'Karim Test' });
    expect(await scan(other)).toMatchObject({ ok: false, reason: 'already_in' });
    // Undo.
    await api.post(`${v()}/checkin/tag`, { tag: band, ticketId: b.id });
    expect((await api.del(`${v()}/checkin/tag/${b.id}`)).status).toBe(200);
    expect(await scan(band)).toMatchObject({ reason: 'tag_unlinked' });
  });

  it('stops working when the ticket is sent to someone else', async () => {
    await entry('both', laterId);
    const zone = (await api.get(`/api/public/events/${laterId}`)).body.zones[0].id;
    const h = await api.post(`/api/public/events/${laterId}/hold`, { items: [{ zoneId: zone, qty: 1 }] });
    await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: { firstName: 'Youssef', lastName: 'Test', email: 'y@example.com', phone: '01030000007' } });
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.firstName, 'Youssef'));
    expect((await api.post(`${v()}/checkin/tag`, { tag: band, ticketId: t.id })).status).toBe(201);
    expect((await api.post(`${v()}/events/${laterId}/tickets/${t.id}/transfer`, { name: 'Dina Zaki', phone: '01030000008' })).body.sent).toBe(true);
    expect(await db.select().from(schema.ticketTags).where(eq(schema.ticketTags.ticketId, t.id))).toHaveLength(0);
    expect(await scan(nfcValue(t.qrToken))).toMatchObject({ reason: 'transferred' });
  });

  it('can be linked before the night, and used again at another event', async () => {
    await entry('both', laterId);
    const t = await invite('Farida', '01030000009', laterId);
    await entry('qr');
    expect((await api.post(`${v()}/checkin/tag`, { tag: other, ticketId: t.id })).body).toMatchObject({ tonight: false });
    await db.delete(schema.ticketTags).where(eq(schema.ticketTags.eventId, eventId));
    expect(await scan(other)).toMatchObject({ reason: 'wrong_night', name: 'Farida Test' });
    await entry('nfc');
    expect(await scan(other)).toMatchObject({ reason: 'tag_unlinked' });
  });

  it('refuses a phone and things that are not chips', async () => {
    const t = await invite('Ziad', '01030000010');
    expect((await api.post(`${v()}/checkin/tag`, { tag: '08112233', ticketId: t.id })).status).toBe(400);
    expect((await api.post(`${v()}/checkin/tag`, { tag: 'hello', ticketId: t.id })).status).toBe(400);
    expect(await scan('08:11:22:33')).toMatchObject({ reason: 'phone_tap' });
  });
});

describe('wallet passes', () => {
  const info: PassInfo = { id: 'x', qrToken: 'TOKEN_abc123xyz', kind: 'ticket', groupId: 'g', venueId: 'v', title: 'Tap Night', subtitle: '', holder: 'Nour', startsAt: new Date(), venueName: 'Tap Bar', place: [], ticketType: 'Ticket', passUrl: 'http://test.local/t/x' };
  const passJson = (buf: Buffer) => { const s = buf.toString('latin1'), i = s.indexOf('{"formatVersion"'); return s.slice(i, i + 6000); };

  it('carry the tap value only when the wallet is approved for it', async () => {
    const fake = fakeAppleCerts();
    Object.assign(config.appleWallet, { passTypeId: 'pass.eg.xtra.test', teamId: 'TEAM', cert: fake.cert, key: fake.key, wwdr: fake.wwdr, nfcPublicKey: '' });
    expect(appleNfcReady()).toBe(false);
    const before = passJson(await applePkpass({ ...info, entry: 'both' }));
    expect(before).not.toContain('"nfc"');
    expect(before).toContain('PKBarcodeFormatQR');
    const pub = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    config.appleWallet.nfcPublicKey = pub;
    const nfc = passJson(await applePkpass({ ...info, entry: 'nfc' }));
    expect(nfc).toContain(nfcValue(info.qrToken));
    expect(nfc).not.toContain('PKBarcodeFormatQR');
    expect(passJson(await applePkpass({ ...info, entry: 'qr' }))).not.toContain('"nfc"');
    Object.assign(config.appleWallet, { passTypeId: '', teamId: '', cert: '', key: '', wwdr: '', nfcPublicKey: '' });

    expect(googleObject({ ...info, entry: 'both' })).not.toHaveProperty('smartTapRedemptionValue');
    Object.assign(config.googleWallet, { issuerId: '338', serviceAccountEmail: 'a@b.c', privateKey: 'k', smartTapIssuerId: '339' });
    expect(googleClass({ ...info, entry: 'both' })).toMatchObject({ enableSmartTap: true, redemptionIssuers: ['339'] });
    const g = googleObject({ ...info, entry: 'nfc' });
    expect(g).toMatchObject({ smartTapRedemptionValue: nfcValue(info.qrToken) });
    expect(g).not.toHaveProperty('barcode');
    expect(googleObject({ ...info, entry: 'both', voided: true })).not.toHaveProperty('smartTapRedemptionValue');
    Object.assign(config.googleWallet, { issuerId: '', serviceAccountEmail: '', privateKey: '', smartTapIssuerId: '' });
  });
});

describe('XTRA Door app', () => {
  it('gives the reader key to door staff only, and only once it is set up', async () => {
    const url = `${v()}/door/reader`;
    expect((await api.get(url)).body).toEqual({ google: null });
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pem = privateKey.export({ type: 'sec1', format: 'pem' }).toString();
    const g = config.googleWallet;
    try {
      g.smartTapCollectorId = '12091497';
      const want = { collectorId: '12091497', keyVersion: 1, key: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') };
      for (const form of [pem, pem.replace(/\n/g, '\\n'), Buffer.from(pem).toString('base64')]) {
        g.smartTapPrivateKey = form;
        expect(doorReader()).toEqual(want);
      }
      expect((await api.get(url)).body).toEqual({ google: want });
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
      g.smartTapPrivateKey = 'not a key';
      expect(doorReader()).toBeNull();
    } finally { g.smartTapCollectorId = ''; g.smartTapPrivateKey = ''; }
  });
});
