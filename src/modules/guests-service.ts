import { and, eq, sql, lte, desc, gte, isNull, or } from 'drizzle-orm';
import { schema, type Conn } from '../db/index.js';
import type { VenueSettings } from '../db/schema.js';
import { normalizePhone, referral } from '../lib/codes.js';
import { pointsFor } from '../lib/pricing.js';

export type GuestDetails = {
  phone: string;
  firstName: string;
  lastName?: string;
  email?: string | null;
  instagram?: string | null;
  gender?: 'male' | 'female' | 'other' | null;
  birthDate?: string | null;
  whatsappOptIn?: boolean;
  emailOptIn?: boolean;
};

/** Find a guest by phone or create them. Fills in fields we did not know yet. */
export async function upsertGuest(c: Conn, d: GuestDetails) {
  const phone = normalizePhone(d.phone);
  const [found] = await c.select().from(schema.guests).where(eq(schema.guests.phone, phone));
  if (found) {
    const patch: Partial<typeof schema.guests.$inferInsert> = {};
    if (!found.email && d.email) patch.email = d.email;
    if (!found.instagram && d.instagram) patch.instagram = d.instagram;
    if (!found.gender && d.gender) patch.gender = d.gender;
    if (!found.birthDate && d.birthDate) patch.birthDate = d.birthDate;
    if (!found.lastName && d.lastName) patch.lastName = d.lastName;
    // A guest who logged in before ever booking is "Guest" until they type their name.
    if (found.firstName === 'Guest' && d.firstName && d.firstName !== 'Guest') patch.firstName = d.firstName;
    if (d.whatsappOptIn) patch.whatsappOptIn = true;
    if (d.emailOptIn) patch.emailOptIn = true;
    if (Object.keys(patch).length) {
      const [u] = await c.update(schema.guests).set(patch).where(eq(schema.guests.id, found.id)).returning();
      return u;
    }
    return found;
  }
  const [g] = await c.insert(schema.guests).values({
    phone,
    firstName: d.firstName,
    lastName: d.lastName ?? '',
    email: d.email ?? null,
    instagram: d.instagram ?? null,
    gender: d.gender ?? null,
    birthDate: d.birthDate ?? null,
    whatsappOptIn: d.whatsappOptIn ?? false,
    emailOptIn: d.emailOptIn ?? false,
    referralCode: referral(),
  }).returning();
  return g;
}

export async function ensureVenueGuest(c: Conn, venueId: string, guestId: string) {
  await c.insert(schema.venueGuests).values({ venueId, guestId }).onConflictDoNothing();
}

/** Record a paid spend: lifetime spend, visit count, points. */
export async function recordSpend(c: Conn, venueId: string, guestId: string, amount: number, refId: string, reason: string, countVisit: boolean) {
  await ensureVenueGuest(c, venueId, guestId);
  const [venue] = await c.select({ ppa: schema.venues.pointsPerAmount }).from(schema.venues).where(eq(schema.venues.id, venueId));
  const pts = pointsFor(amount, venue?.ppa ?? 10000);
  await c.update(schema.venueGuests).set({
    totalSpend: sql`${schema.venueGuests.totalSpend} + ${amount}`,
    points: sql`${schema.venueGuests.points} + ${pts}`,
    ...(countVisit ? { visits: sql`${schema.venueGuests.visits} + 1`, lastVisitAt: new Date() } : {}),
  }).where(and(eq(schema.venueGuests.venueId, venueId), eq(schema.venueGuests.guestId, guestId)));
  if (pts > 0) await c.insert(schema.pointsLedger).values({ venueId, guestId, delta: pts, reason, refId });
  await applyAutoVip(c, venueId, guestId);
  return pts;
}

/** The venue's VIP rule. On by default: 10 visits or EGP 25,000 spent. */
export const vipRule = (s: VenueSettings | undefined) => ({ on: s?.vip?.on ?? true, visits: s?.vip?.visits ?? 10, spend: s?.vip?.spend ?? 2_500_000 });

/**
 * Tag guests VIP once they reach the venue's rule. Each guest is tagged by
 * the rule only once, so a VIP tag staff took off stays off.
 * Without guestId it runs for every guest of the venue (after the rule changes).
 */
export async function applyAutoVip(c: Conn, venueId: string, guestId?: string) {
  const [v] = await c.select({ s: schema.venues.settings }).from(schema.venues).where(eq(schema.venues.id, venueId));
  const rule = vipRule(v?.s);
  if (!rule.on || (!rule.visits && !rule.spend)) return 0;
  const reached = [
    ...(rule.visits ? [gte(schema.venueGuests.visits, rule.visits)] : []),
    ...(rule.spend ? [gte(schema.venueGuests.totalSpend, rule.spend)] : []),
  ];
  const rows = await c.update(schema.venueGuests).set({
    tags: sql`case when ${schema.venueGuests.tags} ? 'VIP' then ${schema.venueGuests.tags} else ${schema.venueGuests.tags} || '["VIP"]'::jsonb end`,
    vipAutoAt: new Date(),
  }).where(and(
    eq(schema.venueGuests.venueId, venueId), ...(guestId ? [eq(schema.venueGuests.guestId, guestId)] : []),
    isNull(schema.venueGuests.vipAutoAt), or(...reached),
  )).returning({ g: schema.venueGuests.guestId });
  return rows.length;
}

/** The highest tier whose min spend the guest has reached. */
export async function tierFor(c: Conn, venueId: string, totalSpend: number) {
  const [t] = await c.select().from(schema.communityTiers)
    .where(and(eq(schema.communityTiers.venueId, venueId), lte(schema.communityTiers.minSpend, totalSpend)))
    .orderBy(desc(schema.communityTiers.minSpend)).limit(1);
  return t ?? null;
}
