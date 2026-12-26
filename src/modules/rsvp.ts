/**
 * Invitations that ask for a reply.
 *
 * The guest gets a message with two buttons, Attending and Not attending.
 * - Attending: we ask if they bring someone, take each +1's WhatsApp number,
 *   and only then send the QR codes: the guest's to the guest, each +1's to
 *   the +1.
 * - Not attending: their place goes back, and nothing is sent.
 * They can change their answer from the same link until replies close.
 *
 * The invitation holds the guest's own place from the start. A +1's place is
 * taken when the guest adds them.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, isNull, lt } from 'drizzle-orm';
import { db, schema, type Conn } from '../db/index.js';
import type { RsvpSettings } from '../db/schema.js';
import { config } from '../config.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { normalizePhone, qrToken } from '../lib/codes.js';
import { parse } from '../lib/http.js';
import { clientIp, limit } from '../lib/rate.js';
import { emailParts, send } from '../integrations/notify.js';
import { rsvpInvite } from './guest-messages.js';
import { chatReady } from './wa-replies.js';
import { maskPhone } from './pass-access.js';
import { passTokens, walletChanged } from './passes.js';
import { answerSeat, finishSeats, seatInvite, seatView } from './table-guests.js';
import { availability, byCount, expireHolds, placeOf, sendTickets } from './ticketing-service.js';
import { notifyWaitlist, waOn } from './waitlist.js';

type Order = typeof schema.ticketOrders.$inferSelect;
type Ev = typeof schema.events.$inferSelect;
type Channel = 'whatsapp' | 'email';

const words = z.string().trim().max(200).optional(), note = z.string().trim().max(800).optional();
export const rsvpInput = z.object({
  on: z.boolean(),
  plusMax: z.number().int().min(0).max(5).default(1),
  askName: z.boolean().default(false),
  closesAt: z.string().datetime({ offset: true }).nullable().default(null),
  texts: z.object({ ask: words, plus: words, yes: words, no: words }).default({}),
  /** Messages in the WhatsApp chat. A caption can hold 1024 characters, with the names filled in. */
  chat: z.object({ plus: note, number: note, pass: note, no: note }).default({}),
});
export const settingsOf = (e: Ev): RsvpSettings => e.rsvp ?? { on: false, plusMax: 1, askName: false, closesAt: null, texts: {} };

/** Can the message with the two buttons go by WhatsApp? With no WhatsApp keys (tests, development) it is only logged. */
export const rsvpWhatsapp = async () => !config.whatsapp.token || waOn('xtra_rsvp') || await chatReady();

/** How many people a guest may bring. Someone given a whole table can fill it. */
export function plusLimit(o: Pick<Order, 'plusMax'>, e: Ev, place?: { kind: string; seats?: number | null }) {
  const base = o.plusMax ?? settingsOf(e).plusMax;
  if (place?.kind !== 'table') return base;
  const room = Math.max(0, (place.seats ?? 1) - 1);
  return o.plusMax == null && base > 0 ? room : Math.min(base, room);
}

const seatOrder = (l: string) => { const [r, n] = l.split('-'); return [r.length, r, Number(n) || 0] as const; };
/** Free seats in the order they are handed out: row by row, or nearest first when `near` is given. */
export function nextSeat<T extends { label: string }>(free: T[], near?: string | null): T[] {
  const n = near ? seatOrder(near) : null;
  return [...free].sort((x, y) => {
    const a = seatOrder(x.label), b = seatOrder(y.label);
    if (n) {
      const row = Number(a[1] !== n[1]) - Number(b[1] !== n[1]);
      if (row) return row;
      if (a[1] === n[1]) return Math.abs(a[2] - n[2]) - Math.abs(b[2] - n[2]) || a[2] - b[2];
    }
    return a[0] - b[0] || a[1].localeCompare(b[1]) || a[2] - b[2];
  });
}

export const whenOf = (e: Ev, tz: string) => e.startsAt.toLocaleString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** Sends an invitation: the question while there is no answer, the tickets otherwise. */
export async function sendInvitation(o: Order, opts: { channels?: Channel[]; again?: boolean } = {}) {
  if (o.rsvp !== 'pending') return sendTickets(o, { channels: opts.channels });
  const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(eq(schema.events.id, o.eventId));
  const [t] = await db.select({ first: schema.tickets.firstName, kind: schema.eventZones.kind, seats: schema.eventSeats.seats }).from(schema.tickets)
    .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
    .where(and(eq(schema.tickets.orderId, o.id), eq(schema.tickets.plusOne, false)));
  const media = o.inviteMedia && (o.inviteMediaKind === 'image' || o.inviteMediaKind === 'video') ? { kind: o.inviteMediaKind, url: o.inviteMedia } as const : null;
  // Replies reach us: the buttons answer in the chat. Otherwise they open the reply page.
  const inChat = await chatReady();
  const m = rsvpInvite(row.v, { chat: inChat, firstName: t?.first ?? '', event: row.e.title, when: whenOf(row.e, row.v.timezone), token: o.inviteToken!, note: o.note, media, again: opts.again, askPlus: plusLimit(o, row.e, t) > 0 });
  const use = (c: Channel) => !opts.channels || opts.channels.includes(c);
  const base = { venueId: o.venueId, guestId: o.guestId, ref: `order:${o.id}`, kind: m.kind };
  if (use('whatsapp') && o.buyerPhone && await rsvpWhatsapp()) await send({ ...base, channel: 'whatsapp', to: o.buyerPhone, body: m.body, whatsappTemplate: m.wa });
  if (use('email') && o.buyerEmail) await send({ ...base, channel: 'email', to: o.buyerEmail, subject: m.subject, ...emailParts(row.v, m.mail.doc) });
}

const plusInput = z.object({
  /** A +1 already on the invitation: kept as they are. */
  id: z.string().uuid().optional(),
  phone: z.string().max(24).optional(),
  name: z.string().trim().max(80).optional(),
});
export const answerInput = z.object({
  answer: z.enum(['yes', 'no']),
  /** Everyone they bring. Left out = not asked yet; empty = coming alone. */
  plus: z.array(plusInput).max(20).optional(),
});
/** `hold`: they may add another +1, so the QR codes wait. */
type Answer = { answer: 'yes' | 'no'; plus?: z.infer<typeof plusInput>[] | null; hold?: boolean };

export function plusPhone(raw: string | undefined, self: string | null) {
  const p = normalizePhone(raw ?? '');
  if (!/^\+\d{8,15}$/.test(p) || (p.startsWith('+20') && !/^\+201[0125]\d{8}$/.test(p))) throw badRequest('Check the WhatsApp number. Egyptian mobiles are 11 digits, like 010 1234 5678.', 'phone_invalid');
  if (p === self) throw badRequest('That is your own number. Add the number of the person coming with you.', 'phone_own');
  return p;
}

/** Someone who is invited, or is another guest's +1, already gets a pass of their own. */
export async function numberFree(c: Conn, eventId: string, phone: string) {
  const [had] = await c.select({ id: schema.tickets.id }).from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .where(and(eq(schema.tickets.eventId, eventId), eq(schema.tickets.phone, phone), eq(schema.ticketOrders.status, 'paid'))).limit(1);
  if (had) throw conflict('This number already has a place at this event', 'phone_taken');
}

/**
 * Saves an answer and sends what it calls for. `plus: null` finishes without
 * touching the +1s (staff, and guests who never got to the +1 question).
 */
export async function answerInvite(orderId: string, a: Answer, opts: { staff?: boolean; /** The chat asks for the name itself. */ nameless?: boolean } = {}) {
  let freed = false, first = false;
  const added: string[] = [], gone: string[] = [];
  const [ref] = await db.select({ eventId: schema.ticketOrders.eventId }).from(schema.ticketOrders).where(eq(schema.ticketOrders.id, orderId));
  if (!ref) throw notFound('Invitation not found');
  const done = await db.transaction(async (tx) => {
    // Same lock as sales and invites, so a +1 can never take a place someone else is buying.
    const [e] = await tx.select().from(schema.events).where(eq(schema.events.id, ref.eventId)).for('update');
    const [o] = await tx.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.id, orderId)).for('update');
    if (!o.rsvp || (o.status !== 'paid' && o.rsvp !== 'no')) throw conflict('This invitation was cancelled', 'cancelled');
    const shut = closedWhy(e);
    if (shut === 'over' || (shut && !opts.staff)) throw conflict(shut === 'over' ? 'This event is over' : 'Replies are closed. Please contact the venue.', shut);
    await expireHolds(tx, e.id);
    const rows = await ticketsOf(tx, o.id);
    const me = rows.find((r) => !r.t.plusOne)!, plus = rows.filter((r) => r.t.plusOne);
    const now = new Date();

    if (a.answer === 'no') {
      if (rows.some((r) => r.t.checkedInAt)) throw conflict('Already checked in at the door', 'checked_in');
      if (o.rsvp === 'no') return o;
      freed = true;
      for (const p of plus) gone.push(p.t.qrToken);
      await dropPlus(tx, o, plus);
      const [u] = await tx.update(schema.ticketOrders).set({ rsvp: 'no', rsvpAt: now, rsvpDoneAt: null, status: 'cancelled' }).where(eq(schema.ticketOrders.id, o.id)).returning();
      return u;
    }

    // Back from a no: their place was given up, so take one again.
    if (o.rsvp === 'no') await takeBack(tx, e.id, o, me);

    if (a.plus) {
      const max = opts.staff ? Math.max(plusLimit(o, e, me), 20) : plusLimit(o, e, me);
      const room = me.kind === 'table' ? Math.max(0, (me.seats ?? 1) - 1) : 20;
      if (a.plus.length > Math.min(max, room)) throw badRequest(max && room ? `You can bring up to ${Math.min(max, room)}` : 'This invitation is for one person', 'plus_limit');
      const keep = new Set(a.plus.map((p) => p.id).filter(Boolean));
      if ([...keep].some((id) => !plus.some((p) => p.t.id === id))) throw badRequest('Refresh the page and try again', 'plus_unknown');
      const drop = plus.filter((p) => !keep.has(p.t.id));
      if (drop.some((p) => p.t.checkedInAt)) throw conflict('Your +1 is already inside', 'checked_in');
      const asked = a.plus.filter((p) => !p.id).map((p) => {
        const phone = plusPhone(p.phone, o.buyerPhone);
        if (settingsOf(e).askName && !p.name && !opts.staff && !opts.nameless) throw badRequest('Add the name of the person coming with you', 'name_needed');
        return { phone, name: p.name?.replace(/\s+/g, ' ') ?? '' };
      });
      const phones = [...plus.filter((p) => keep.has(p.t.id)).map((p) => p.t.phone), ...asked.map((p) => p.phone)];
      if (new Set(phones).size !== phones.length) throw badRequest('Each person needs their own number', 'phone_twice');
      if (drop.length) { freed = true; for (const p of drop) gone.push(p.t.qrToken); await dropPlus(tx, o, drop); }
      for (const p of asked) {
        await numberFree(tx, e.id, p.phone);
        const seatId = await placeFor(tx, e.id, o, me);
        const [fn, ...ln] = p.name.split(' ');
        const [t] = await tx.insert(schema.tickets).values({ orderId: o.id, eventId: e.id, zoneId: me.t.zoneId, seatId, plusOne: true, phone: p.phone, qrToken: qrToken(),
          firstName: fn || 'Guest', lastName: fn ? ln.join(' ') : `of ${me.t.firstName}` }).returning({ id: schema.tickets.id });
        added.push(t.id);
      }
    }
    // The QR codes wait for the +1 answer, unless there is nothing to ask.
    const finished = Boolean(o.rsvpDoneAt) || (a.plus !== undefined && !a.hold) || plusLimit(o, e, me) === 0;
    first = finished && !o.rsvpDoneAt;
    const [u] = await tx.update(schema.ticketOrders).set({ rsvp: 'yes', rsvpAt: o.rsvp === 'yes' ? o.rsvpAt : now, status: 'paid', rsvpDoneAt: o.rsvpDoneAt ?? (finished ? now : null) })
      .where(eq(schema.ticketOrders.id, o.id)).returning();
    return u;
  });
  if (gone.length) walletChanged(gone);
  if (freed) { walletChanged(passTokens.order(done.id)); await notifyWaitlist(done.eventId).catch(() => 0); }
  if (first) await sendTickets(done);
  else if (added.length && done.rsvpDoneAt) await sendTickets(done, { only: added });
  return done;
}

/** Why a guest can't answer any more, if so. */
function closedWhy(e: Ev): 'over' | 'closed' | null {
  if (e.status === 'cancelled' || e.status === 'ended' || e.startsAt.getTime() + 6 * 3600_000 < Date.now()) return 'over';
  const end = settingsOf(e).closesAt;
  return Date.now() > (end ? Math.min(new Date(end).getTime(), e.startsAt.getTime()) : e.startsAt.getTime()) ? 'closed' : null;
}

export const ticketsOf = (c: Conn, orderId: string) => c.select({ t: schema.tickets, zone: schema.eventZones.name, kind: schema.eventZones.kind, meta: schema.eventZones.meta, seat: schema.eventSeats.label, seats: schema.eventSeats.seats })
  .from(schema.tickets).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
  .where(eq(schema.tickets.orderId, orderId)).orderBy(asc(schema.tickets.plusOne), asc(schema.tickets.lastName));
type Mine = Awaited<ReturnType<typeof ticketsOf>>[number];

const lineOf = (orderId: string, zoneId: string, seatId: string | null) =>
  and(eq(schema.ticketOrderLines.orderId, orderId), eq(schema.ticketOrderLines.zoneId, zoneId), seatId ? eq(schema.ticketOrderLines.seatId, seatId) : isNull(schema.ticketOrderLines.seatId));

/** Takes +1s off: their tickets stop working and their places are free again. */
async function dropPlus(tx: Conn, o: Order, list: Mine[]) {
  for (const p of list) {
    await tx.delete(schema.tickets).where(eq(schema.tickets.id, p.t.id));
    if (byCount(p)) {
      const [l] = await tx.select().from(schema.ticketOrderLines).where(lineOf(o.id, p.t.zoneId, null));
      if (l) await tx.update(schema.ticketOrderLines).set({ qty: Math.max(1, l.qty - 1) }).where(eq(schema.ticketOrderLines.id, l.id));
    } else if (p.kind !== 'table') await tx.delete(schema.ticketOrderLines).where(lineOf(o.id, p.t.zoneId, p.t.seatId));
  }
}

/** One more place next to the guest: in the same section, the nearest free seat, or a chair at their table. */
async function placeFor(tx: Conn, eventId: string, o: Order, me: Mine) {
  if (me.kind === 'table') return me.t.seatId;
  const av = await availability(tx, eventId), zone = av.zones.find((z) => z.id === me.t.zoneId)!;
  const full = () => conflict(`Sorry, ${zone.name} has no more places. You can still come on your own.`, 'sold_out');
  if (byCount(zone)) {
    if (zone.realLeft < 1) throw full();
    const [l] = await tx.select().from(schema.ticketOrderLines).where(lineOf(o.id, zone.id, null));
    await tx.update(schema.ticketOrderLines).set({ qty: l.qty + 1 }).where(eq(schema.ticketOrderLines.id, l.id));
    return null;
  }
  const [seat] = nextSeat(av.seats.filter((s) => s.zoneId === zone.id && !s.sold && s.enabled), me.seat);
  if (!seat) throw full();
  await tx.insert(schema.ticketOrderLines).values({ orderId: o.id, zoneId: zone.id, seatId: seat.id, qty: 1, unitPrice: 0 });
  return seat.id;
}

/** "I can come after all": the same place when it is still free, else another one in the section. */
async function takeBack(tx: Conn, eventId: string, o: Order, me: Mine) {
  const av = await availability(tx, eventId), zone = av.zones.find((z) => z.id === me.t.zoneId);
  const full = () => conflict('Sorry, your place was given to someone else. Please contact the venue.', 'sold_out');
  if (!zone) throw full();
  if (byCount(zone)) { if (zone.realLeft < 1) throw full(); return; }
  const mine = av.seats.find((s) => s.id === me.t.seatId);
  if (mine && !mine.sold && mine.enabled) return;
  const [seat] = nextSeat(av.seats.filter((s) => s.zoneId === zone.id && !s.sold && s.enabled), me.seat);
  if (!seat) throw full();
  await tx.update(schema.ticketOrderLines).set({ seatId: seat.id }).where(lineOf(o.id, zone.id, me.t.seatId));
  await tx.update(schema.tickets).set({ seatId: seat.id }).where(eq(schema.tickets.id, me.t.id));
}

/** Guests who tapped Attending and left before the +1 question still get their QR. */
export async function finishReplies(olderThanMs = 10 * 60_000) {
  const waiting = await db.select({ id: schema.ticketOrders.id }).from(schema.ticketOrders)
    .where(and(eq(schema.ticketOrders.rsvp, 'yes'), eq(schema.ticketOrders.status, 'paid'), isNull(schema.ticketOrders.rsvpDoneAt), lt(schema.ticketOrders.rsvpAt, new Date(Date.now() - olderThanMs)))).limit(50);
  for (const w of waiting) await answerInvite(w.id, { answer: 'yes', plus: null }, { staff: true }).catch((err) => console.error('rsvp finish failed', w.id, err));
  return waiting.length;
}
export function startRsvpSweeper() {
  const t = setInterval(() => { finishReplies().catch(() => {}); finishSeats().catch(() => {}); }, 60_000);
  t.unref();
  return t;
}

/* ================= the guest's page ================= */

async function byToken(token: string) {
  const [r] = await db.select({ o: schema.ticketOrders, e: schema.events, v: schema.venues }).from(schema.ticketOrders)
    .innerJoin(schema.events, eq(schema.events.id, schema.ticketOrders.eventId)).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(eq(schema.ticketOrders.inviteToken, parse(z.string().min(16).max(64), token)));
  if (!r || !r.v.active) throw notFound('This invitation does not exist');
  return r;
}

export async function inviteMeta(token: string) {
  const seat = await seatInvite(token);
  if (seat) return { title: `You're invited · ${seat.title}`, color: seat.v.settings.color ?? '#12153f' };
  const { e, v } = await byToken(token);
  return { title: `You're invited · ${e.title}`, color: e.color ?? v.settings.color ?? '#12153f' };
}

async function view(token: string) {
  const { o, e, v } = await byToken(token);
  const rows = await ticketsOf(db, o.id), me = rows.find((r) => !r.t.plusOne);
  const s = settingsOf(e), shut = closedWhy(e), max = me ? plusLimit(o, e, me) : 0;
  const state = o.status !== 'paid' && o.rsvp !== 'no' ? 'cancelled' : shut === 'over' ? 'over'
    : o.rsvp === 'no' ? 'no' : o.rsvp === 'yes' ? (o.rsvpDoneAt ? 'done' : 'plus') : shut ? 'closed' : 'ask';
  return {
    state, open: !shut, name: me?.t.firstName ?? '',
    event: { title: e.title, posterUrl: e.posterUrl, startsAt: e.startsAt, lineup: e.lineup, color: e.color },
    venue: { name: v.name, logoUrl: v.logoUrl, address: v.address, mapUrl: v.mapUrl, color: v.settings.color ?? null, timezone: v.timezone },
    place: me ? placeOf(me.kind, me.zone, me.seat) : '', note: o.note,
    media: o.inviteMedia && o.inviteMediaKind === 'image' ? o.inviteMedia : null,
    texts: s.texts, askName: s.askName, plusMax: max, closesAt: s.closesAt,
    // Whoever holds the link sees enough to recognise a number, not to call it.
    plus: rows.filter((r) => r.t.plusOne).map((r) => ({ id: r.t.id, name: `${r.t.firstName} ${r.t.lastName}`.trim(), phone: r.t.phone ? maskPhone(r.t.phone) : '', in: Boolean(r.t.checkedInAt) })),
    sentTo: { phone: o.buyerPhone ? maskPhone(o.buyerPhone) : null, email: Boolean(o.buyerEmail) },
    ticketUrl: state === 'done' && me ? `/t/${me.t.linkToken}` : null, entry: e.entry,
  };
}

export default async function rsvp(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>('/public/invite/:token', async (req) => (await seatInvite(req.params.token)) ? seatView(req.params.token) : view(req.params.token));

  app.post<{ Params: { token: string } }>('/public/invite/:token/answer', async (req) => {
    // An invitation to a host's table, not to an event.
    const seat = await seatInvite(req.params.token);
    if (seat) {
      limit(`rsvp:${seat.p.id}`, 20, 3600_000);
      limit(`rsvp-ip:${clientIp(req)}`, 60, 600_000);
      await answerSeat(seat.p.id, parse(answerInput, req.body));
      return seatView(req.params.token);
    }
    const { o } = await byToken(req.params.token);
    limit(`rsvp:${o.id}`, 20, 3600_000);
    limit(`rsvp-ip:${clientIp(req)}`, 60, 600_000);
    await answerInvite(o.id, parse(answerInput, req.body));
    return view(req.params.token);
  });
}
