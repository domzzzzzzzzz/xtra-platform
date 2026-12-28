/** The new look of guest messages: the template list, the picture cards and what falls back until Meta approves. */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { config } from '../src/config.js';
import { db, pool, schema } from '../src/db/index.js';
import { renderEmail } from '../src/integrations/email-html.js';
import { inkOn } from '../src/lib/ink.js';
import * as M from '../src/modules/guest-messages.js';
import { cardUrl } from '../src/modules/message-card.js';
import { TEMPLATES } from '../src/modules/wa-templates.js';
import { freshApp } from './helpers.js';

let app: FastifyInstance;
let v: typeof schema.venues.$inferSelect, e: typeof schema.events.$inferSelect;
const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

beforeAll(async () => {
  app = await freshApp();
  [v] = await db.insert(schema.venues).values({ slug: 'look', name: 'Look Hall', address: '9 Nile St, Cairo', logoUrl: px, settings: { color: '#2e3192' }, features: ['reservations', 'ticketing'] }).returning();
  [e] = await db.insert(schema.events).values({ venueId: v.id, slug: 'n', title: 'Look Night', posterUrl: px, startsAt: new Date(Date.now() + 864e5) }).returning();
});
afterEach(() => { config.whatsapp.newTemplates = []; });
afterAll(async () => { await app.close(); await pool.end(); });

const res = { code: 'AB12CD', date: '2026-12-05', slotLabel: '22:00 to 23:30', partySize: 4, depositAmount: 100000, depositPaidAt: new Date() };
const g = { id: 'g1', firstName: 'Nour' }, when = 'Sat 5 Dec, 10:00 pm';
const every = () => {
  const art = { id: e.id, poster: e.posterUrl }, ask = { event: e.title, when, what: '2 tickets', eventId: e.id, code: 'R1' };
  return [M.bookingReceived(v, g, res), M.depositDue(v, g, res), M.bookingConfirmed(v, g, res, { name: 'Nour H', link: 'x' }), M.bookingReminder(v, g, res, 'x'), M.bookingPass(v, { name: 'Omar', link: 'x' }, res),
    M.bookingCancelled(v, g, res), M.visitThanks(v, g), M.birthday(v, g), M.winback(v, g), M.refundDone(v, g, { what: '2 tickets', amount: 100, code: 'C', method: 'manual' }),
    M.finishOrder(v, g, { event: e.title, when, path: 'e/1', art }), M.waitlistOpen(v, g, { event: e.title, when, eventId: e.id }), M.eventCancelled(v, g, { event: e.title, when, eventId: e.id, line: 'Nothing was charged.' }),
    M.eventReminder(v, g, { event: e.title, when, where: 'Cairo', path: 't/1', tickets: [{ name: 'Nour', type: 'VIP', link: 'x' }], art }), M.tableReady(v, g, { partySize: 2 }), M.tableOpen(v, g, { date: res.date, partySize: 2 }),
    M.ticketRequestApproved(v, g, ask), M.ticketRequestDeclined(v, g, ask)].map((m) => m.wa!)
    .concat(M.ticketWa(v, { firstName: 'Nour', link: 'x', type: 'VIP' }, e.title, when, art), M.ticketsWa(v, { firstName: 'Nour', code: 'O1', count: 2 }, e.title, when, art),
      M.inviteWa(v, { kind: 'image', url: '/media/x' }, { firstName: 'Nour', event: e.title, when, button: 't/x' }), M.inviteWa(v, { kind: 'video', url: '/media/x' }, { firstName: 'Nour', event: e.title, when, button: 't/x' }),
      M.qrWa({ firstName: 'Nour', qrUrl: '/x.png', event: e.title, when, type: 'VIP' }));
};

describe('Templates', () => {
  it('keep Meta\'s rules, and the values and buttons we send fit each one', () => {
    for (const t of TEMPLATES.values()) {
      const nums = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => +m[1]);
      expect(nums, t.name).toEqual(t.samples.map((_, i) => i + 1));
      expect(t.body, t.name).not.toMatch(/^\{\{|\}\}\W*$/);
      expect(t.body, t.name).not.toMatch(/invitation|QR code/i);
    }
    config.whatsapp.newTemplates = [...TEMPLATES.keys()];
    const sent = every();
    for (const w of sent) {
      const t = TEMPLATES.get(w.name)!;
      expect(t, w.name).toBeTruthy();
      expect(w.params.length, w.name).toBe(t.samples.length);
      expect(w.params.every(Boolean), w.name).toBe(true);
      expect([w.button ?? []].flat().length, w.name).toBe(t.buttons?.length ?? 0);
      expect(w.header, w.name).toBe(t.header === 'venue' ? 'Look Hall' : undefined);
      expect(Boolean(w.headerMedia), w.name).toBe(t.header !== 'venue');
    }
    // Two need a wallet or the morning report to be sent; the rest are all covered above.
    expect([...TEMPLATES.keys()].filter((n) => !sent.some((w) => w.name === n)).sort()).toEqual(['xtra2_daily_report', 'xtra2_ticket_wallet']);
  });

  it('the older template goes out until the new one is approved', () => {
    const olds = new Set([...TEMPLATES.values()].map((t) => t.replaces));
    for (const w of every()) expect(olds.has(w.name), w.name).toBe(true);
  });

  it('the document has the same texts', () => {
    const doc = readFileSync(new URL('../docs/whatsapp-templates.md', import.meta.url), 'utf8');
    for (const t of TEMPLATES.values()) {
      expect(doc).toContain(`### \`${t.name}\``);
      expect(doc, t.name).toContain(`\`\`\`\n${t.body}\n\`\`\``);
      expect(doc, t.name).toContain(t.samples.join(' · '));
    }
  });
});

describe('Pictures and links', () => {
  const path = (u: string) => u.replace('http://test.local', '');
  it('a card is drawn from its signed link, and a changed link is refused', async () => {
    const url = cardUrl({ venueId: v.id, eventId: e.id }, { label: 'Your ticket', big: 'ليلة <Look> & Night', small: when });
    const r = await app.inject({ url: path(url) });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(await sharp(r.rawPayload).metadata()).toMatchObject({ width: 1200, height: 628 });
    const [body, sig] = url.split('?k=')[1].split('.');
    const other = Buffer.from(Buffer.from(body, 'base64url').toString().replace('Your ticket', 'Pay here')).toString('base64url');
    expect((await app.inject({ url: `/api/public/card.jpg?k=${other}.${sig}` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/public/card.jpg?k=${body}` })).statusCode).toBe(404);
  });

  it('an inline logo gets a real address, because email clients block inline pictures', async () => {
    const src = /src="([^"]+\/api\/public\/logo\/[^"]+)"/.exec(M.emailParts(v, { preheader: '', title: 'x' }).html)![1];
    const r = await app.inject({ url: path(src) });
    expect(r.headers['content-type']).toBe('image/png');
    expect((await app.inject({ url: `/api/public/poster/${e.id}.jpg` })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/public/logo/nope.png' })).statusCode).toBe(404);
  });

  it('Directions opens the saved map link, or searches the address', async () => {
    expect((await app.inject({ url: '/go/look' })).headers.location).toContain(encodeURIComponent('9 Nile St, Cairo'));
    expect((await app.inject({ url: `/go/${v.id}` })).statusCode).toBe(302);
    expect((await app.inject({ url: '/go/nobody' })).statusCode).toBe(404);
  });
});

describe('Email look', () => {
  it('shows the date big, one main button for one ticket, and readable text on a pale colour', () => {
    const m = M.bookingConfirmed(v, g, res, { name: 'Nour H', link: 'x' });
    expect(m.mail.doc.hero).toEqual({ label: 'Booking confirmed', big: 'Sat 5 Dec', small: '10:00 PM' });
    const one = renderEmail({ venue: { name: 'L', color: '#ffe08a' }, preheader: '', title: 'Hi', hero: { label: 'a', big: 'b' }, passes: [{ caption: 'Nour · VIP', url: 'https://x/t/1' }] });
    expect(one).toContain('Open my ticket');
    expect(one).toContain('color:#12153f;font-size:36px');
    expect([inkOn('#ffe08a'), inkOn('#12153f')]).toEqual(['#12153f', '#ffffff']);
  });
});
