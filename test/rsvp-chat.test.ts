import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { db, pool, schema } from '../src/db/index.js';
import { config } from '../src/config.js';
import { chatPayload, templatePayload } from '../src/integrations/notify.js';
import { finishReplies } from '../src/modules/rsvp.js';
import { resetLimits } from '../src/lib/rate.js';
import { freshApp, client } from './helpers.js';

const KEY = 'k'.repeat(32), VERIFY = 'verify-word';
let app: FastifyInstance, staff: ReturnType<typeof client>;
let venueId = '', eventId = '', floor = '', tiny = '';
/** The system that got the number's events before us. */
let other: http.Server, got: { body: string; sig?: string }[] = [], otherStatus = 200;
const ev = (p = '') => `/api/venues/${venueId}/events/${eventId}${p}`;
let n = 0;
const num = () => `010${String(30000000 + ++n)}`, intl = (p: string) => '+2' + p;

const hook = async (value: object, pn = 'PN-1', headers: Record<string, string> = {}) => app.inject({ method: 'POST', url: `/webhooks/whatsapp/${KEY}`, headers: { 'content-type': 'application/json', ...headers },
  payload: JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: pn }, ...value } }] }] }) });
const says = (phone: string, m: object, id = `wamid.${++n}`) => hook({ messages: [{ from: intl(phone).slice(1), id, timestamp: String(Math.floor(Date.now() / 1000)), ...m }] });
const type = (phone: string, body: string) => says(phone, { type: 'text', text: { body } });
const press = (phone: string, id: string) => says(phone, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } });
const sent = async (phone: string) => (await db.select().from(schema.messages).where(eq(schema.messages.to, intl(phone))).orderBy(asc(schema.messages.createdAt))).filter((m) => m.direction === 'out');
const last = async (phone: string) => (await sent(phone)).at(-1)!;
const order = async (id: string) => (await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.id, id)))[0];
const set = (rsvp: object, more: object = {}) => staff.patch(ev(), { rsvp: { on: true, plusMax: 1, ...rsvp }, ...more });
async function invite(more: object = {}) {
  const phone = num();
  const r = await staff.post(ev('/invites'), { zoneId: floor, firstName: 'Sara', lastName: 'Adel', phone, channels: ['whatsapp'], ...more });
  expect(r.status).toBe(201);
  const o = await order(r.body.id), id = (a: string) => `rsvp:${o.inviteToken}:${a}`;
  return { id: o.id, phone, yes: () => says(phone, { type: 'button', button: { text: 'Attending', payload: id('yes') } }), no: () => says(phone, { type: 'button', button: { text: 'Not attending', payload: id('no') } }), p1: () => press(phone, id('p1')), p0: () => press(phone, id('p0')) };
}

beforeAll(async () => {
  config.whatsapp.phoneNumberId = 'PN-1'; config.whatsapp.newTemplates.push('xtra_ticket_qr');
  app = await freshApp(); staff = client(app);
  await staff.login('admin@xtra.eg', 'admin1234');
  other = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { got.push({ body: b, sig: req.headers['x-hub-signature-256'] as string }); res.statusCode = otherStatus; res.end('ok'); }); });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  const forwardTo = `http://127.0.0.1:${(other.address() as { port: number }).port}/hook`;
  await db.insert(schema.platformSettings).values({ id: 1 }).onConflictDoNothing();
  await db.update(schema.platformSettings).set({ waReplies: { key: KEY, verify: VERIFY, forwardTo, connectedAt: new Date().toISOString() } });
  venueId = (await staff.post('/api/admin/venues', { name: 'Chat Hall', features: ['ticketing'], owner: { name: 'Owner', email: 'o@c.eg', password: 'password1' } })).body.venue.id;
  eventId = (await staff.post(`/api/venues/${venueId}/events`, { title: 'Chat Night', startsAt: new Date(Date.now() + 86400_000).toISOString(), inviteOnly: true })).body.id;
  const map = (await staff.put(ev('/map'), { zones: [{ name: 'Floor', kind: 'standing', capacity: 60, x: 0, y: 0, w: 10, h: 4 }, { name: 'Tiny', kind: 'standing', capacity: 1, x: 0, y: 5, w: 10, h: 4 }] })).body;
  floor = map.zones.find((z: any) => z.name === 'Floor').id; tiny = map.zones.find((z: any) => z.name === 'Tiny').id;
  await staff.patch(ev(), { status: 'published' });
  await set({}, { qrDelivery: 'qr' });
});
afterAll(async () => { config.whatsapp.phoneNumberId = ''; config.whatsapp.newTemplates.length = 0; other.close(); await app.close(); await pool.end(); });

describe('answering an invitation in WhatsApp', () => {
  it('goes from the invitation to both passes without leaving the chat', async () => {
    const i = await invite({ note: 'Black tie.' }), friend = num();
    const inv = (await last(i.phone)).payload!.whatsappTemplate!;
    expect(inv).toMatchObject({ name: 'xtra_rsvp_chat', header: 'Chat Hall' });
    expect(inv.button).toBeUndefined(); expect(inv.replies).toHaveLength(2);
    expect(inv.params.at(-1)).toBe('Black tie.');
    got = [];
    expect((await i.yes()).statusCode).toBe(200);
    let m = await last(i.phone);
    expect(m.body).toContain('plus one?'); expect(m.body).toContain('Sara');
    expect(m.payload!.chat).toMatchObject({ footer: 'Chat Night', buttons: [{ title: 'Yes' }, { title: 'No' }] });
    await i.p1();
    expect((await last(i.phone)).body).toContain('WhatsApp number');
    await type(i.phone, `his number is ${friend.replace(/(\d{3})(\d{4})/, '$1 $2 ')}`);
    const tix = await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, i.id)).orderBy(asc(schema.tickets.plusOne));
    expect(tix[1]).toMatchObject({ phone: intl(friend), plusOne: true });
    const mine = (await sent(i.phone)).slice(-2);
    // The guest's pass is a picture with the venue's words; the +1 has not written to us, so theirs is the approved template.
    expect(mine[0].payload!.chat!.image).toBe(`/api/public/qr/${tix[0].linkToken}.png`);
    expect(mine[0].payload!.whatsappTemplate).toBeNull();
    expect(mine[0].body).toContain('*Chat Night* is confirmed'); expect(mine[0].body).toContain(`/t/${tix[0].linkToken}`); expect(mine[0].body).not.toMatch(/\{\w+\}/);
    expect(mine[1].body).toContain(intl(friend));
    const theirs = await sent(friend);
    expect(theirs).toHaveLength(1);
    expect(theirs[0].payload!.whatsappTemplate).toMatchObject({ name: 'xtra_ticket_qr', params: ['there', 'Chat Night', expect.any(String), 'Floor'], headerMedia: { link: expect.stringContaining(tix[1].linkToken) } });
    // All of it was ours: nothing went to the other system, and staff have nothing unread.
    expect(got).toHaveLength(0);
    expect((await staff.get(`/api/venues/${venueId}/inbox`)).body.find((x: any) => x.phone === intl(i.phone)).unread).toBe(0);
  });

  it('"No" sends only the guest\'s pass, and "Not attending" sends none and can be undone', async () => {
    const a = await invite(); await a.yes(); await a.p0();
    expect((await sent(a.phone)).map((m) => m.kind)).toEqual(['invite_rsvp', 'rsvp_chat', 'ticket_qr']);
    const b = await invite(); await b.no();
    expect((await order(b.id)).rsvp).toBe('no');
    const m = await last(b.phone);
    expect(m.body).toContain('sorry to miss you'); expect(m.payload!.chat!.buttons).toMatchObject([{ title: 'I can make it' }]);
    await press(b.phone, m.payload!.chat!.buttons![0].id);
    expect((await order(b.id)).rsvp).toBe('yes');
    expect((await last(b.phone)).body).toContain('plus one?');
  });

  it('reads typed answers, Arabic digits and shared contacts', async () => {
    const a = await invite(), f = num(); await type(a.phone, 'Attending'); await type(a.phone, 'yes');
    await type(a.phone, f.replace(/\d/g, (d) => String.fromCharCode(0x660 + +d)));
    expect(await sent(f)).toHaveLength(1);
    const b = await invite(), g = num(); await b.yes(); await b.p1();
    await says(b.phone, { type: 'contacts', contacts: [{ name: { formatted_name: 'Omar Nabil' }, phones: [{ phone: g, wa_id: intl(g).slice(1) }] }] });
    const t = (await db.select().from(schema.tickets).where(eq(schema.tickets.phone, intl(g))))[0];
    expect(t).toMatchObject({ firstName: 'Omar', lastName: 'Nabil' });
  });

  it('explains a number it cannot use and waits for another', async () => {
    const i = await invite(), f = num(); await i.yes(); await i.p1();
    await type(i.phone, '0123');
    expect((await last(i.phone)).body).toContain('could not read');
    await type(i.phone, i.phone);
    expect((await last(i.phone)).body).toContain('your own number');
    const taken = await invite();
    await type(i.phone, taken.phone);
    const m = await last(i.phone);
    expect(m.body).toContain('already has a place'); expect(m.payload!.chat!.buttons).toMatchObject([{ title: 'No plus one' }]);
    await type(i.phone, f);
    expect(await sent(f)).toHaveLength(1);
    expect((await order(i.id)).rsvpDoneAt).toBeTruthy();
  });

  it('takes a late number after the guest\'s own pass went out', async () => {
    const i = await invite(), f = num(); await i.yes(); await i.p1();
    await finishReplies(0);
    expect((await last(i.phone)).kind).toBe('ticket_qr');
    await type(i.phone, f);
    expect(await sent(f)).toHaveLength(1);
    expect((await sent(i.phone)).filter((m) => m.kind === 'ticket_qr')).toHaveLength(1);
  });

  it('asks for the name when the venue wants it, and for more people when they may bring more', async () => {
    await set({ plusMax: 2, askName: true });
    const i = await invite(), f = num(), g = num(); await i.yes(); await i.p1(); await type(i.phone, f);
    expect((await last(i.phone)).body).toBe('What is their name?');
    await type(i.phone, 'Omar Nabil');
    expect((await last(i.phone)).body).toContain('anyone else');
    expect(await sent(f)).toHaveLength(0); // everyone's pass goes out together at the end
    await i.p1(); await type(i.phone, g); await type(i.phone, 'Laila');
    expect(await sent(f)).toHaveLength(1); expect(await sent(g)).toHaveLength(1);
    const j = await invite(), h = num(); await j.yes(); await j.p1(); await type(j.phone, h); await type(j.phone, 'Ali'); await j.p0();
    expect(await sent(h)).toHaveLength(1);
    await set({});
  });

  it('refuses a number that already has a place before asking for a name', async () => {
    await set({ askName: true });
    const taken = await invite(), i = await invite(), f = num(); await i.yes(); await i.p1();
    await type(i.phone, taken.phone);
    expect((await last(i.phone)).body).toBe('This number already has a place at this event, so they get their own pass. Please send another number, or continue without a plus one.');
    await type(i.phone, f);
    expect((await last(i.phone)).body).toBe('What is their name?');
    await type(i.phone, 'Omar');
    expect(await sent(f)).toHaveLength(1);
    await set({});
  });

  it('uses the venue\'s own words', async () => {
    await set({ chat: { plus: 'Bringing someone, {first}?', pass: 'See you at {event}\n{link}' } });
    const i = await invite(); await i.yes();
    expect((await last(i.phone)).body).toBe('Bringing someone, Sara?');
    await i.p0();
    expect((await last(i.phone)).body).toMatch(/^See you at Chat Night\nhttp/);
    await set({ plusMax: 0 });
    const j = await invite(); await j.yes(); // no +1s here: straight to the pass
    expect((await last(j.phone)).kind).toBe('ticket_qr');
    await set({});
  });

  it('says so when there is no place for a +1 or replies are closed', async () => {
    const i = await invite({ zoneId: tiny }); await i.yes(); await i.p1(); await type(i.phone, num());
    const m = await last(i.phone);
    expect(m.body).toContain('no more places'); expect(m.payload!.chat!.buttons).toMatchObject([{ title: 'No plus one' }]);
    await i.p0();
    expect((await last(i.phone)).kind).toBe('ticket_qr');
    const j = await invite();
    await set({ closesAt: new Date(Date.now() - 60_000).toISOString() });
    await j.yes();
    expect((await last(j.phone)).body).toContain('Replies are closed');
    await set({});
  });

  it('answers a repeated call from Meta once', async () => {
    const i = await invite(), o = await order(i.id);
    const m = { type: 'button', button: { text: 'Attending', payload: `rsvp:${o.inviteToken}:yes` } };
    await says(i.phone, m, 'wamid.TWICE'); await says(i.phone, m, 'wamid.TWICE');
    expect(await sent(i.phone)).toHaveLength(2);
  });

  it('leaves questions to staff after a few tries', async () => {
    resetLimits();
    const i = await invite(); await i.yes(); await i.p1();
    for (let k = 0; k < 6; k++) await type(i.phone, 'Is there parking');
    expect((await sent(i.phone)).filter((m) => m.body.includes('could not read'))).toHaveLength(3);
    expect((await staff.get(`/api/venues/${venueId}/inbox`)).body.find((x: any) => x.phone === intl(i.phone)).unread).toBe(3);
  });
});

describe('sharing the number with another system', () => {
  it('passes on what is not ours, untouched, and only XTRA admins see it', async () => {
    got = [];
    const stranger = num(), sig = { 'x-hub-signature-256': 'sha256=abc' };
    const value = { messages: [{ from: intl(stranger).slice(1), id: 'wamid.LMD', type: 'button', button: { text: 'Attending', payload: 'Attending' }, context: { id: 'wamid.THEIRS' } }] };
    expect((await hook(value, 'PN-1', sig)).statusCode).toBe(200);
    expect(got).toHaveLength(1); expect(got[0].sig).toBe('sha256=abc');
    expect(JSON.parse(got[0].body).entry[0].changes[0].value.messages[0].id).toBe('wamid.LMD');
    const seen = async (base: string) => (await staff.get(`${base}/inbox`)).body.map((c: any) => c.phone);
    expect(await seen('/api/admin')).toContain(intl(stranger));
    expect(await seen(`/api/venues/${venueId}`)).not.toContain(intl(stranger));
    await hook({ statuses: [{ id: 'wamid.THEIRS', status: 'delivered' }] });
    expect(got).toHaveLength(2);
  });
  it('a guest who moved on to the other system is not caught by ours', async () => {
    const i = await invite(); await i.yes(); await i.p1(); got = [];
    await says(i.phone, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'their-yes', title: 'Yes' } } });
    await type(i.phone, num());
    expect(got).toHaveLength(2);
    expect(await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, i.id))).toHaveLength(1);
  });
  it('asks Meta to try again when the other system is down', async () => {
    otherStatus = 503;
    expect((await hook({ statuses: [{ id: 'wamid.X', status: 'read' }] })).statusCode).toBe(502);
    otherStatus = 403;
    expect((await hook({ statuses: [{ id: 'wamid.X', status: 'read' }] })).statusCode).toBe(200);
    otherStatus = 200;
  });
  it('takes calls only on the secret address', async () => {
    expect((await app.inject({ url: `/webhooks/whatsapp/${KEY}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=77` })).body).toBe('77');
    expect((await app.inject({ url: `/webhooks/whatsapp/${KEY}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=77` })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/webhooks/whatsapp/wrong', headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(404);
    expect(JSON.stringify((await staff.get('/api/admin/settings')).body)).not.toContain(KEY);
  });
  it('connects and disconnects only our number, and remembers where replies went', async () => {
    const [was] = await db.select().from(schema.platformSettings);
    await db.update(schema.platformSettings).set({ waReplies: null });
    config.whatsapp.token = 'tok';
    const calls: { url: string; body: any }[] = []; let own = '';
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u: any, init: any) => {
      const body = init?.body ? JSON.parse(init.body) : null; calls.push({ url: String(u), body });
      if (body) {
        own = body.webhook_configuration.override_callback_uri;
        // Meta checks the address before it accepts it.
        if (own) { const p = new URL(own).pathname; const r = await app.inject({ url: `${p}?hub.mode=subscribe&hub.challenge=9&hub.verify_token=${body.webhook_configuration.verify_token}` }); if (r.body !== '9') return new Response(JSON.stringify({ error: { message: 'callback failed' } }), { status: 400 }); }
        return new Response('{"success":true}');
      }
      return new Response(JSON.stringify({ display_phone_number: '+20 12', webhook_configuration: { ...(own ? { phone_number: own } : {}), application: 'https://other.example/hook' } }));
    });
    try {
      expect((await staff.get('/api/admin/whatsapp-replies')).body).toMatchObject({ connected: false, now: 'https://other.example/hook' });
      expect((await staff.post('/api/admin/whatsapp-replies', {})).body).toMatchObject({ connected: true, forwardTo: 'https://other.example/hook' });
      // Connecting twice must not make us pass events on to ourselves.
      expect((await staff.post('/api/admin/whatsapp-replies', {})).body.forwardTo).toBe('https://other.example/hook');
      expect((await staff.del('/api/admin/whatsapp-replies')).body).toMatchObject({ connected: false, now: 'https://other.example/hook' });
      expect(new Set(calls.map((c) => new URL(c.url).pathname))).toEqual(new Set(['/v21.0/PN-1']));
      expect((await client(app).get('/api/admin/whatsapp-replies')).status).toBe(401);
    } finally { spy.mockRestore(); config.whatsapp.token = ''; await db.update(schema.platformSettings).set({ waReplies: was.waReplies }); }
  });
});

describe('what goes to Meta', () => {
  it('reply buttons, pictures and the invitation template', () => {
    expect(chatPayload('Hi', { buttons: [{ id: 'a', title: 'Yes' }], footer: 'F' })).toEqual({ type: 'interactive', interactive: { type: 'button', body: { text: 'Hi' }, footer: { text: 'F' }, action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Yes' } }] } } });
    expect(chatPayload('Cap', { image: '/x.png' })).toEqual({ type: 'image', image: { link: `${config.publicAppUrl}/x.png`, caption: 'Cap' } });
    expect(templatePayload({ name: 't', params: ['a'], replies: ['p'] }).components).toContainEqual({ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'p' }] });
  });
  it('turns sideways phone photos upright when they are uploaded', async () => {
    const jpg = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#f00' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const r = await staff.post(`/api/venues/${venueId}/media`, { data: `data:image/jpeg;base64,${jpg.toString('base64')}` });
    const [m] = await db.select().from(schema.media).where(eq(schema.media.id, r.body.url.split('/').pop()));
    const meta = await sharp(m.bytes).metadata();
    expect([meta.width, meta.height, meta.orientation ?? 1]).toEqual([20, 40, 1]);
  });
});
