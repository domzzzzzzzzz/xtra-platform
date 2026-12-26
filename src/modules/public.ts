/** Guest-facing endpoints: venue booking page, booking status, passes, guest account. */
import { sourceOf } from './share.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ticketCard } from './ticket-design.js';
import { z } from 'zod';
import { and, asc, desc, eq, gt, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { placeOf } from './ticketing-service.js';
import { db, schema } from '../db/index.js';
import { guestUser, parse } from '../lib/http.js';
import { conflict, notFound } from '../lib/errors.js';
import { nightOf } from '../lib/dates.js';
import { appleWalletLink, applePkpass, appleNfcReady, googleNfcReady, appleWalletReady, googleWalletLink, googleWalletReady } from '../integrations/wallet.js';
import { findPass, maskPhone, mayOpen, samePhone, viewerPhone, walletKey, walletKeyOk } from './pass-access.js';
import { appleImages, livePass, loadPass } from './passes.js';

const passLink = (link?: string | null) => (link ? `${config.publicAppUrl}/p/${link}` : null);
const movedView = (v: Record<string, unknown>) => ({ type: 'ticket', transferred: true, transferredTo: v.transferredTo, name: v.name, event: v.event, venue: v.venue, startsAt: v.startsAt, ticketType: v.ticketType });
import { config } from '../config.js';
import { eventOff } from '../lib/errors.js';
import { qrPng } from '../integrations/qr.js';
import { acceptReservation, bookingInput, createBooking, statusUrl } from './reservations.js';
import { tablesOf } from './booking-tables.js';
import { startPayment } from './payments.js';
import { bookableNights, menusFor, menusOf, openSlots } from './sittings.js';
import { tierFor } from './guests-service.js';

async function venueBySlug(slug: string, feature?: string) {
  const [v] = await db.select().from(schema.venues).where(and(eq(schema.venues.slug, slug), eq(schema.venues.active, true)));
  if (!v) throw notFound('Venue not found');
  if (feature && !v.features.includes(feature)) throw notFound('This venue does not take bookings online');
  return v;
}

export default async function publicRoutes(app: FastifyInstance) {
  /**
   * A ticket's QR as a picture, for events that send the QR in WhatsApp (qr or both).
   * Asked by the ticket's link token, never the door token; locked events answer 404.
   */
  const qrPicture = async (req: { params: { token: string } }, reply: FastifyReply) => {
    const token = parse(z.string().min(8).max(64), req.params.token);
    const [t] = await db.select({ qr: schema.tickets.qrToken, id: schema.tickets.id }).from(schema.tickets)
      .innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
      .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId))
      .where(and(eq(schema.tickets.linkToken, token), eq(schema.ticketOrders.status, 'paid'), ne(schema.events.qrDelivery, 'link'), ne(schema.events.entry, 'nfc')));
    if (!t) throw notFound('QR not found');
    const card = await ticketCard(t.id);
    return reply.header('Cache-Control', 'private, max-age=3600').type(card ? 'image/jpeg' : 'image/png').send(card ?? await qrPng(t.qr));
  };
  app.get<{ Params: { token: string } }>('/public/qr/:token.png', qrPicture);
  app.get<{ Params: { token: string } }>('/public/qr/:token.jpg', qrPicture);

  /** The same picture for the ticket page, with the key that page hands out once the guest is signed in. */
  app.get<{ Params: { token: string }; Querystring: { k?: string } }>('/public/pass/:token/card.jpg', async (req, reply) => {
    const ref = await findPass(req.params.token);
    const p = ref?.kind === 'ticket' && walletKeyOk(req.params.token, req.query.k) ? await loadPass(ref.qrToken) : null;
    const card = p && !p.info.voided && p.info.entry !== 'nfc' ? await ticketCard(ref!.id) : null;
    if (!card) throw notFound('Picture not found');
    return reply.header('Cache-Control', 'private, max-age=600').type('image/jpeg').send(card);
  });

  /* The venue's white-label booking page. */
  app.get<{ Params: { slug: string } }>('/public/venues/:slug', async (req) => {
    const v = await venueBySlug(req.params.slug, 'reservations');
    const items = await db.select().from(schema.floorItems).where(and(eq(schema.floorItems.venueId, v.id), eq(schema.floorItems.enabled, true)))
      .orderBy(asc(schema.floorItems.sort));
    const s = v.settings;
    return {
      venue: { name: v.name, slug: v.slug, logoUrl: v.logoUrl, address: v.address, mapUrl: v.mapUrl, lat: v.mapLat, lng: v.mapLng, photoUrl: v.photoUrl, instagram: v.instagram, tiktok: v.tiktok, phone: v.phone, where: s.where ?? v.address ?? '', color: s.color ?? null },
      depositPerPerson: v.depositPerPerson,
      notifyChannel: 'both',
      askNames: s.askNames ?? true,
      fields: { email: 'must', instagram: 'must', gender: 'must', ...s.bookingFields },
      mapPick: s.mapPick ?? false,
      ...(await bookableNights(v)),
      /** Requests are accepted on their own, with no review by the venue. */
      instant: s.approval === 'auto',
      /** Full nights offer "Join the waitlist". */
      waitlist: s.tableWaitlist?.on === true,
      socials: s.socials ?? {},
      areas: items.filter((i) => i.kind === 'zone').map((z) => ({ id: z.id, name: z.label, minSpend: z.minSpend, deposit: z.deposit, color: z.color })),
      /** The floor map, for venues that let guests pick their table. */
      layout: s.mapPick ? items.filter((i) => i.kind !== 'chair').map((i) => ({ id: i.id, kind: i.kind, shape: i.shape, label: i.label, x: i.x, y: i.y, w: i.w, h: i.h, rotation: i.rotation, seats: i.seats, zoneId: i.zoneId })) : [],
      room: s.room ?? null,
    };
  });

  /* Time slots for one night and whether each still has room. */
  app.get<{ Params: { slug: string }; Querystring: { date?: string } }>('/public/venues/:slug/slots', async (req) => {
    const v = await venueBySlug(req.params.slug, 'reservations');
    const date = parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), req.query.date ?? nightOf(new Date(), v.timezone));
    const slots = await openSlots(v, date);
    const menus = slots.some((s) => s.name) ? await menusOf(v.id) : [];
    const taken = slots.length ? await db.select({ slotId: schema.reservations.slotId, n: sql<number>`sum(${schema.reservations.partySize})::int` })
      .from(schema.reservations).where(and(
        eq(schema.reservations.date, date), inArray(schema.reservations.slotId, slots.map((s) => s.id)),
        inArray(schema.reservations.status, ['in_review', 'accepted', 'confirmed', 'arrived']),
      )).groupBy(schema.reservations.slotId) : [];
    const takenRows = await db.select({ t: schema.reservations.tableId, extra: schema.reservations.extraTables, slotId: schema.reservations.slotId, sitting: schema.reservations.sitting }).from(schema.reservations).where(and(
      eq(schema.reservations.venueId, v.id), eq(schema.reservations.date, date), sql`${schema.reservations.tableId} is not null`,
      inArray(schema.reservations.status, ['in_review', 'accepted', 'confirmed', 'arrived']),
    ));
    const takenTables = takenRows.flatMap((r) => [r.t, ...r.extra]);
    /** What a sitting adds to its slot: its own free tables, prices per guest and set menus. */
    const sitting = (s: (typeof slots)[number]) => !s.name ? {} : {
      name: s.name, minPerPerson: s.minPerPerson, depositPerPerson: s.depositPerPerson, menuRequired: s.menuRequired,
      takenTables: takenRows.filter((r) => !r.sitting || r.slotId === s.id).flatMap((r) => [r.t, ...r.extra]),
      menus: menusFor(menus, s.id).map((m) => ({ id: m.id, name: m.name, description: m.description, price: m.price })),
    };
    const counts = slots.length ? await db.select({ slotId: schema.reservations.slotId, n: sql<number>`count(*)::int` })
      .from(schema.reservations).where(and(
        eq(schema.reservations.date, date), inArray(schema.reservations.slotId, slots.map((s) => s.id)),
        inArray(schema.reservations.status, ['in_review', 'accepted', 'confirmed', 'arrived']),
      )).groupBy(schema.reservations.slotId) : [];
    return {
      date,
      takenTables,
      slots: slots.map((s) => {
        const bookings = counts.find((t) => t.slotId === s.id)?.n ?? 0;
        if (s.maxBookings > 0 && bookings >= s.maxBookings) return { id: s.id, from: s.startsAt, to: s.endsAt, full: true, placesLeft: 0, ...sitting(s) };
        const used = taken.find((t) => t.slotId === s.id)?.n ?? 0;
        return { id: s.id, from: s.startsAt, to: s.endsAt, full: s.capacity > 0 && used >= s.capacity, placesLeft: s.capacity > 0 ? Math.max(0, s.capacity - used) : null, ...sitting(s) };
      }),
    };
  });

  /* Guest sends a booking request. It goes to the venue "In review". */
  app.post<{ Params: { slug: string } }>('/public/venues/:slug/bookings', async (req, reply) => {
    const v = await venueBySlug(req.params.slug, 'reservations');
    const b = parse(bookingInput.extend({ src: z.string().max(20).optional() }), req.body);
    let r = await createBooking(v, b, sourceOf(b.src));
    if (v.settings.approval === 'auto') r = await acceptReservation(v, r, {});
    reply.code(201);
    return { code: r.code, status: r.status, statusUrl: statusUrl(r.code) };
  });

  /* Booking status page: xtra.eg/b/CODE */
  app.get<{ Params: { code: string } }>('/public/bookings/:code', async (req) => {
    const [row] = await db.select({ r: schema.reservations, v: schema.venues }).from(schema.reservations)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.reservations.venueId)).where(eq(schema.reservations.code, req.params.code.toUpperCase()));
    if (!row) throw notFound('Booking not found');
    const { r, v } = row;
    const party = await db.select({ name: schema.reservationGuests.name, isBooker: schema.reservationGuests.isBooker, link: schema.reservationGuests.linkToken, checkedInAt: schema.reservationGuests.checkedInAt })
      // Invited guests are the host's to see, after a sign in.
      .from(schema.reservationGuests).where(and(eq(schema.reservationGuests.reservationId, r.id), isNull(schema.reservationGuests.rsvp))).orderBy(desc(schema.reservationGuests.isBooker));
    const label = async (id: string | null) => id ? (await db.select({ l: schema.floorItems.label }).from(schema.floorItems).where(eq(schema.floorItems.id, id)))[0]?.l ?? null : null;
    const area = await label(r.zoneId);
    const table = (await Promise.all(tablesOf(r).map(label))).filter(Boolean).join(', ') || null;
    const showPasses = ['confirmed', 'arrived'].includes(r.status);
    return {
      code: r.code, status: r.status, date: r.date, time: r.slotLabel, sitting: r.sitting, menus: r.menus, partySize: r.partySize, area, table, minSpend: r.minSpend,
      // Links only: each pass opens for its own guest after a WhatsApp sign in.
      passUrl: showPasses ? passLink(party.find((p) => p.isBooker)?.link) : null,
      deposit: { amount: r.depositAmount, paid: Boolean(r.depositPaidAt), due: r.status === 'accepted' && r.depositAmount > 0, dueAt: r.status === 'accepted' ? r.depositDueAt : null, expired: r.status === 'cancelled' && Boolean(r.depositExpiredAt), refunded: Boolean(r.depositRefundedAt) },
      declineReason: r.status === 'declined' ? r.declineReason : null,
      venue: { name: v.name, slug: v.slug, logoUrl: v.logoUrl, address: v.address, mapUrl: v.mapUrl, lat: v.mapLat, lng: v.mapLng, photoUrl: v.photoUrl, phone: v.phone, instagram: v.instagram, where: v.settings.where ?? v.address ?? '', color: v.settings.color ?? null },
      hosting: Boolean(r.hosting?.host) && showPasses,
      notifyChannel: 'both',
      party: party.map((p) => ({ name: p.name, isBooker: p.isBooker, arrived: Boolean(p.checkedInAt), passUrl: showPasses ? passLink(p.link) : null })),
    };
  });

  /* Pay the deposit for an accepted booking. */
  app.post<{ Params: { code: string } }>('/public/bookings/:code/pay', async (req) => {
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.code, req.params.code.toUpperCase()));
    if (!r) throw notFound('Booking not found');
    if (r.status !== 'accepted' || r.depositAmount === 0) throw conflict('Nothing to pay for this booking', 'nothing_due');
    if (r.depositDueAt && r.depositDueAt <= new Date()) throw conflict('The time to pay this deposit has passed. Please book again.', 'deposit_late');
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, r.guestId));
    return startPayment({
      venueId: r.venueId, purpose: 'deposit', refId: r.id, amount: r.depositAmount, description: 'Booking deposit',
      customer: { firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone }, redirectUrl: statusUrl(r.code),
    });
  });

  /*
   * A ticket or booking pass. The QR shows only to the guest it belongs to,
   * signed in with a WhatsApp code on that number. Everyone else gets what it
   * is and which number to sign in with.
   */
  app.get<{ Params: { token: string } }>('/public/pass/:token', async (req) => {
    const token = req.params.token;
    const ref = await findPass(token);
    if (!ref) {
      // An old link of a ticket that was sent to someone else: say so, without a QR.
      const old = await loadPass(token);
      if (old?.view.transferredTo) return movedView(old.view);
      throw notFound('Pass not found');
    }
    const p = await loadPass(ref.qrToken);
    if (p?.off) throw eventOff(p.off, p.view.venue);
    if (!p || p.info.voided) throw notFound('Pass not found');
    const viewer = await viewerPhone(req);
    if (!mayOpen(ref, viewer)) {
      // The guest who sent this ticket to a friend, opening their old link.
      if (ref.kind === 'ticket' && viewer) {
        const sent = await db.select({ fromPhone: schema.ticketTransfers.fromPhone, toName: schema.ticketTransfers.toName }).from(schema.ticketTransfers)
          .where(eq(schema.ticketTransfers.ticketId, ref.id)).orderBy(desc(schema.ticketTransfers.createdAt));
        const mine = sent.find((x) => samePhone(x.fromPhone, viewer));
        if (mine) return movedView({ ...p.view, transferredTo: mine.toName });
      }
      const v = p.view;
      return {
        locked: true, type: v.type, entry: v.entry ?? 'qr', event: v.event ?? null, venue: v.venue, startsAt: v.startsAt ?? null, date: v.date ?? null, time: v.time ?? null,
        ticketType: v.ticketType ?? null, posterUrl: v.posterUrl ?? null, phoneHint: maskPhone(ref.owner!), signedInAs: viewer ? maskPhone(viewer) : null,
      };
    }
    const link = ref.linkToken;
    return {
      ...p.view, locked: false,
      // NFC only: the page never gets a QR to show.
      qr: p.info.entry === 'nfc' ? null : ref.qrToken, nfc: { apple: appleNfcReady(), google: googleNfcReady() }, link, mine: Boolean(ref.owner),
      card: p.view.hasCard && p.info.entry !== 'nfc' ? `/api/public/pass/${link}/card.jpg?k=${walletKey(link)}` : null,
      googleWalletUrl: googleWalletReady() ? `${googleWalletLink(link)}?k=${walletKey(link)}` : null,
      appleWallet: appleWalletReady() ? { configured: true, url: `${appleWalletLink(link)}?k=${walletKey(link)}` } : { configured: false },
    };
  });

  /** The signed Apple Wallet pass (the link from the pass page, good for an hour). */
  app.get<{ Params: { token: string }; Querystring: { k?: string } }>('/public/pass/:token/apple.pkpass', async (req, reply) => {
    if (!appleWalletReady()) throw notFound('Apple Wallet is not set up yet');
    const ref = await findPass(req.params.token);
    if (!ref || !walletKeyOk(req.params.token, req.query.k)) throw notFound('Open your ticket again to add it to your wallet');
    const p = await livePass(ref.qrToken);
    const buf = await applePkpass(p.info, await appleImages(p));
    return reply.type('application/vnd.apple.pkpass').header('Content-Disposition', `attachment; filename="${p.info.kind}.pkpass"`).header('Cache-Control', 'no-store').send(buf);
  });


  /* ---------- guest account */
  app.get('/guest/me', async (req) => {
    const { sub } = await guestUser(req);
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, sub));
    if (!g) throw notFound();
    const memberships = await db.select({ vg: schema.venueGuests, v: schema.venues }).from(schema.venueGuests)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.venueGuests.venueId)).where(eq(schema.venueGuests.guestId, g.id));
    const bookings = await db.select({ code: schema.reservations.code, status: schema.reservations.status, date: schema.reservations.date, time: schema.reservations.slotLabel, venue: schema.venues.name })
      .from(schema.reservations).innerJoin(schema.venues, eq(schema.venues.id, schema.reservations.venueId))
      .where(eq(schema.reservations.guestId, g.id)).orderBy(desc(schema.reservations.date)).limit(50);
    const orders = await db.select({ code: schema.ticketOrders.code, event: schema.events.title, startsAt: schema.events.startsAt, total: schema.ticketOrders.total })
      .from(schema.ticketOrders).innerJoin(schema.events, eq(schema.events.id, schema.ticketOrders.eventId))
      .where(and(eq(schema.ticketOrders.guestId, g.id), eq(schema.ticketOrders.status, 'paid'))).orderBy(desc(schema.events.startsAt)).limit(50);
    // Every upcoming ticket and booking pass on this number, each opening straight away.
    const phone = g.phone;
    const tickets = (await db.select({ link: schema.tickets.linkToken, used: schema.tickets.checkedInAt, event: schema.events.title, startsAt: schema.events.startsAt, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label, venue: schema.venues.name })
      .from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
      .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId)).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
      .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
      .where(and(eq(schema.ticketOrders.status, 'paid'), ne(schema.events.status, 'cancelled'), gt(schema.events.startsAt, new Date(Date.now() - 12 * 3600_000)),
        // An invitation waiting for a reply is not a ticket yet.
        sql`${schema.ticketOrders.rsvp} is distinct from 'pending'`,
        or(eq(schema.tickets.phone, phone), and(isNull(schema.tickets.phone), eq(schema.ticketOrders.buyerPhone, phone)))))
      .orderBy(asc(schema.events.startsAt)).limit(100))
      .map((t) => ({ url: `${config.publicAppUrl}/t/${t.link}`, event: t.event, venue: t.venue, startsAt: t.startsAt, place: placeOf(t.kind, t.zone, t.seat) || t.zone, used: Boolean(t.used) }));
    const passes = (await db.select({ link: schema.reservationGuests.linkToken, name: schema.reservationGuests.name, date: schema.reservations.date, time: schema.reservations.slotLabel, venue: schema.venues.name })
      .from(schema.reservationGuests).innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationGuests.reservationId))
      .innerJoin(schema.venues, eq(schema.venues.id, schema.reservations.venueId))
      .where(and(inArray(schema.reservations.status, ['confirmed', 'arrived']), gte(schema.reservations.date, new Date(Date.now() - 36 * 3600_000).toISOString().slice(0, 10)),
        // Invited but not coming, or no answer yet: not a pass.
        sql`coalesce(${schema.reservationGuests.rsvp}, 'yes') = 'yes'`,
        or(eq(schema.reservationGuests.phone, phone), and(isNull(schema.reservationGuests.phone), eq(schema.reservations.guestId, g.id)))))
      .orderBy(asc(schema.reservations.date)).limit(50))
      .map((p) => ({ url: passLink(p.link), venue: p.venue, date: p.date, time: p.time, name: p.name }));
    return {
      tickets, passes,
      guest: { id: g.id, firstName: g.firstName, lastName: g.lastName, phone: g.phone, email: g.email, instagram: g.instagram, gender: g.gender, birthDate: g.birthDate, whatsappOptIn: g.whatsappOptIn, emailOptIn: g.emailOptIn, referralCode: g.referralCode },
      memberships: await Promise.all(memberships.map(async ({ vg, v }) => {
        const tier = await tierFor(db, v.id, vg.totalSpend);
        return { venue: v.name, slug: v.slug, points: vg.points, visits: vg.visits, tier: tier ? { name: tier.name, perks: tier.perks, color: tier.color } : null };
      })),
      bookings, orders,
    };
  });

  app.patch('/guest/me', async (req) => {
    const { sub } = await guestUser(req);
    const b = parse(z.object({
      firstName: z.string().min(1), lastName: z.string(), email: z.string().email().nullable(), instagram: z.string().nullable(),
      gender: z.enum(['male', 'female', 'other']).nullable(), birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      whatsappOptIn: z.boolean(), emailOptIn: z.boolean(),
    }).partial(), req.body);
    const [g] = await db.update(schema.guests).set(b).where(eq(schema.guests.id, sub)).returning();
    return g;
  });
}
