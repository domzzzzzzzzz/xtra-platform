/**
 * XTRA platform database schema.
 *
 * Conventions
 * - Every amount of money is an integer in piastres (1 EGP = 100 piastres).
 * - Every percentage is an integer in basis points (5% = 500 bps).
 * - Each venue is a tenant. Rows that belong to a venue carry venue_id.
 * - Guests are shared across the platform (one person, one phone number);
 *   what a venue knows about a guest lives in venue_guests.
 */
import {
  customType,
  doublePrecision,
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, jsonb, date, real,
  uniqueIndex, index, primaryKey, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const venueRef = () => uuid('venue_id').notNull().references(() => venues.id, { onDelete: 'cascade' });

/* ---------------------------------------------------------------- platform */

export const platformSettings = pgTable('platform_settings', {
  id: integer('id').primaryKey().default(1),
  bookingFeeBps: integer('booking_fee_bps').notNull().default(500),
  feeVatBps: integer('fee_vat_bps').notNull().default(1400),
  /** Set once an XTRA admin connected the WhatsApp number's replies to this system. */
  waReplies: jsonb('wa_replies').$type<WaReplies>(),
  /** Where guests write to us: printed on the Terms, Privacy and Refunds pages. */
  supportEmail: text('support_email'),
  supportPhone: text('support_phone'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Guests' WhatsApp replies. `key` is the secret end of our webhook address and
 * `verify` the word Meta sends back when it checks it. `forwardTo` is where the
 * number's events went before: whatever is not ours is passed on there.
 */
export type WaReplies = { key: string; verify: string; forwardTo: string | null; connectedAt: string | null };

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  /** Sign-ins made before this (a password change) stop working. */
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('users_email_uq').on(t.email)]);

export type FieldRule = 'must' | 'optional' | 'off';

export type VenueSettings = {
  where?: string;
  color?: string;
  firstSlot?: number; // minutes from midnight, may pass 24h
  lastSlot?: number;
  slotStep?: number;
  maxPerSlot?: number;
  approval?: 'manual' | 'auto';
  askNames?: boolean;
  /** What the person booking fills in besides a name and WhatsApp number. Not set = must. */
  bookingFields?: Partial<Record<'email' | 'instagram' | 'gender', FieldRule>>;
  mapPick?: boolean;
  /** How many nights ahead guests can book, tonight included. Sittings open their own nights up to their last date. */
  bookAhead?: number;
  socials?: Record<string, string>;
  connections?: Record<string, boolean>;
  automations?: Record<string, boolean>;
  /** Morning summary of last night for the owner. Off unless switched on. */
  dailyReport?: { on: boolean; channel?: 'email' | 'whatsapp' | 'both'; emails: string[]; phones: string[] };
  /** Hours a guest has to pay the deposit before the table is released. 0 = no limit. Not set = 12. */
  depositHours?: number;
  /** Day-of reminder, `hours` before the booking time. Off unless switched on. */
  reminder?: { on: boolean; hours: number };
  /** Morning after: confirmed bookings nobody checked in for become no-shows; block a guest after `blockAfter` (0 = never). */
  noShows?: { auto: boolean; blockAfter: number };
  /** Printed on bills and receipts: tax registration number, commercial register, a closing line. */
  receipt?: { taxId?: string; crNo?: string; footer?: string };
  /** Guests order (and, with `pay`, pay) from their phone by the QR on their table. Off unless switched on. */
  /** confirm = a waiter sends each guest order to the kitchen instead of it going straight there. */
  tableOrdering?: { on: boolean; pay: boolean; confirm?: boolean };
  /** Tag guests VIP by themselves once they reach `visits` visits or `spend` piastres (0 = that rule is not used). On unless switched off. */
  vip?: { on: boolean; visits: number; spend: number };
  /** Table waitlist when the venue is full, with a WhatsApp when a table frees. Off unless switched on. */
  tableWaitlist?: { on: boolean };
  /** Door: ask staff to check an ID before letting a pass in, the minimum age, and how many people fit inside (0 = no limit). */
  door?: { idCheck: boolean; minAge: number; capacity: number };
  /** The room or tent the floor map is drawn in, in metres (60 map units each). */
  room?: { w: number; h: number; shape: 'rect' | 'oct' | 'apse' | 'round' };
  /** The venue's own ad pixels, loaded on its ticket pages only. Empty = off. */
  pixels?: { meta?: string; tiktok?: string };
};

export const notifyChannel = pgEnum('notify_channel', ['email', 'whatsapp', 'both']);

export const venues = pgTable('venues', {
  id: id(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  logoUrl: text('logo_url'),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  mapUrl: text('map_url'),
  /** Pin read from mapUrl, used for the map on guest pages. */
  mapLat: doublePrecision('map_lat'),
  mapLng: doublePrecision('map_lng'),
  /** Photo shown on the Location card of guest pages. */
  photoUrl: text('photo_url'),
  instagram: text('instagram'),
  tiktok: text('tiktok'),
  timezone: text('timezone').notNull().default('Africa/Cairo'),
  notifyChannel: notifyChannel('notify_channel').notNull().default('both'),
  serviceBps: integer('service_bps').notNull().default(1200),
  vatBps: integer('vat_bps').notNull().default(1400),
  /** Per-person deposit asked when a booking is accepted. 0 = no deposit. */
  depositPerPerson: integer('deposit_per_person').notNull().default(0),
  /** Overrides the platform booking fee for this venue's tickets. */
  bookingFeeBps: integer('booking_fee_bps'),
  /** 1 community point for every `pointsPerAmount` piastres spent. Default: 1 point per EGP 100. */
  pointsPerAmount: integer('points_per_amount').notNull().default(10000),
  paymobSubaccount: text('paymob_subaccount'),
  /** Screen settings the venue edits in Settings (slots grid, toggles, socials, automations). */
  settings: jsonb('settings').$type<VenueSettings>().notNull().default({}),
  /** Modules XTRA switched on for this venue (see lib/access.ts FEATURES). */
  plan: jsonb('plan').$type<VenuePlan>().notNull().default({ price: 0, status: 'trial' }),
  features: jsonb('features').$type<string[]>().notNull().default(['reservations', 'ordering', 'ticketing', 'marketing', 'guests', 'community']),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('venues_slug_uq').on(t.slug)]);

export const staffRole = pgEnum('staff_role', ['owner', 'manager', 'door', 'waiter']);

/** A venue's own role: a name and exactly which screens it may use (see lib/access.ts PERMS). */
export const venueRoles = pgTable('venue_roles', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('venue_roles_name_uq').on(t.venueId, t.name)]);

export const venueStaff = pgTable('venue_staff', {
  venueId: venueRef(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Built-in role. Ignored for permissions when roleId is set. */
  role: staffRole('role').notNull(),
  /** A custom role of this venue; it cannot be deleted while staff use it. */
  roleId: uuid('role_id').references(() => venueRoles.id, { onDelete: 'restrict' }),
}, (t) => [primaryKey({ columns: [t.venueId, t.userId] })]);

/* ---------------------------------------------------------------- floor map */

export const floorItemKind = pgEnum('floor_item_kind', [
  'zone', 'table', 'sofa', 'chair', 'bar', 'dj', 'stage', 'entrance',
]);

/**
 * Everything drawn on a venue's floor map. Zones are areas (Terrace, VIP)
 * that hold tables; chairs belong to a table or sofa via parentId and can be
 * switched off without deleting them.
 */
export const floorItems = pgTable('floor_items', {
  id: id(),
  venueId: venueRef(),
  kind: floorItemKind('kind').notNull(),
  label: text('label').notNull().default(''),
  /**
   * How the editor draws it. Tables: round, square, long, sofa, couch, majlis, cabaret.
   * Room pieces that have no kind of their own (buffet, tent pole, screen...) are saved as
   * kind 'bar' (counters) or 'stage' (the rest) with their name here. List: FIX in web/floorplan.js.
   */
  shape: text('shape'),
  x: real('x').notNull().default(0),
  y: real('y').notNull().default(0),
  w: real('w').notNull().default(1),
  h: real('h').notNull().default(1),
  rotation: real('rotation').notNull().default(0),
  seats: integer('seats').notNull().default(0),
  enabled: boolean('enabled').notNull().default(true),
  parentId: uuid('parent_id'),
  zoneId: uuid('zone_id'),
  /** For zones: the minimum spend for a table in this area. */
  minSpend: integer('min_spend').notNull().default(0),
  /** For zones: deposit asked per booking in this area. */
  deposit: integer('deposit').notNull().default(0),
  color: text('color'),
  sort: integer('sort').notNull().default(0),
}, (t) => [index('floor_items_venue_idx').on(t.venueId)]);

export const timeSlots = pgTable('time_slots', {
  id: id(),
  venueId: venueRef(),
  /** 0 = Sunday ... 6 = Saturday. null = every day. */
  weekday: integer('weekday'),
  startsAt: text('starts_at').notNull(), // "21:00"
  endsAt: text('ends_at').notNull(), // "23:30"
  /** Max people for this slot. 0 = no limit. */
  capacity: integer('capacity').notNull().default(0),
  /** Max bookings in this slot. 0 = no limit. */
  maxBookings: integer('max_bookings').notNull().default(0),
  active: boolean('active').notNull().default(true),
  /**
   * A named slot is a sitting ("Iftar", "Suhoor"). On a night with sittings
   * guests pick one of them instead of the usual times, and each sitting has
   * its own tables, minimum and deposit. Empty = a usual time slot.
   */
  name: text('name').notNull().default(''),
  /** Sittings: the first and last night they run. null = open ended. */
  fromDate: date('from_date'),
  toDate: date('to_date'),
  /** Sittings: minimum spend and deposit per guest. null = the area's own. */
  minPerPerson: integer('min_per_person'),
  depositPerPerson: integer('deposit_per_person'),
  /** Sittings: every guest must have a set menu when booking. */
  menuRequired: boolean('menu_required').notNull().default(false),
});

/** A menu sold per guest and picked when booking, like an iftar menu or a kids menu. Price before service and VAT, like the menu. */
export const setMenus = pgTable('set_menus', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: integer('price').notNull(),
  /** Sittings (time_slots ids) that offer it. Empty = all of them. */
  slotIds: jsonb('slot_ids').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
}, (t) => [index('set_menus_venue_idx').on(t.venueId)]);

/** Set menus on a booking, copied so later price edits never change it. */
export type BookedMenu = { id: string; name: string; price: number; qty: number };

/* ---------------------------------------------------------------- guests */

export const gender = pgEnum('gender', ['male', 'female', 'other']);

export const guests = pgTable('guests', {
  id: id(),
  phone: text('phone').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull().default(''),
  email: text('email'),
  instagram: text('instagram'),
  gender: gender('gender'),
  birthDate: date('birth_date'),
  whatsappOptIn: boolean('whatsapp_opt_in').notNull().default(false),
  emailOptIn: boolean('email_opt_in').notNull().default(false),
  referralCode: text('referral_code').notNull(),
  referredBy: uuid('referred_by'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('guests_phone_uq').on(t.phone), uniqueIndex('guests_ref_uq').on(t.referralCode)]);

export const guestOtps = pgTable('guest_otps', {
  id: id(),
  phone: text('phone').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const communityTiers = pgTable('community_tiers', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  /** Lifetime spend at the venue needed to reach this tier. */
  minSpend: integer('min_spend').notNull().default(0),
  perks: jsonb('perks').$type<string[]>().notNull().default([]),
  color: text('color'),
  sort: integer('sort').notNull().default(0),
});

/** What one venue knows about one guest (its CRM row). */
export const venueGuests = pgTable('venue_guests', {
  venueId: venueRef(),
  guestId: uuid('guest_id').notNull().references(() => guests.id, { onDelete: 'cascade' }),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  notes: text('notes').notNull().default(''),
  visits: integer('visits').notNull().default(0),
  totalSpend: integer('total_spend').notNull().default(0),
  points: integer('points').notNull().default(0),
  blocked: boolean('blocked').notNull().default(false),
  lastVisitAt: timestamp('last_visit_at', { withTimezone: true }),
  /** When the VIP tag was added by itself. Set once: if staff take the tag off, it does not come back. */
  vipAutoAt: timestamp('vip_auto_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.venueId, t.guestId] })]);

export const pointsLedger = pgTable('points_ledger', {
  id: id(),
  venueId: venueRef(),
  guestId: uuid('guest_id').notNull().references(() => guests.id, { onDelete: 'cascade' }),
  delta: integer('delta').notNull(),
  reason: text('reason').notNull(),
  refId: uuid('ref_id'),
  createdAt: createdAt(),
});

/* ---------------------------------------------------------------- reservations */

export const reservationStatus = pgEnum('reservation_status', [
  'in_review', 'accepted', 'declined', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show',
]);

/** Inviting guests to a booking's tables. */
export type Hosting = {
  /** What the invitation is for: "Iftar with Nile Trading". */
  title: string;
  /** The host's own words on the invitation. */
  note: string;
  /** Ask Attending / Not attending first. Off = the pass goes out straight away. */
  ask: boolean;
  /** How many people each guest may bring. */
  plusMax: number;
  /** The booker can invite and seat people from their own booking page. */
  host: boolean;
};

export const reservations = pgTable('reservations', {
  id: id(),
  code: text('code').notNull(),
  venueId: venueRef(),
  guestId: uuid('guest_id').notNull().references(() => guests.id),
  date: date('date').notNull(),
  slotId: uuid('slot_id').references(() => timeSlots.id, { onDelete: 'set null' }),
  slotLabel: text('slot_label').notNull().default(''),
  /** The sitting's name, as it was when booked. Empty = a usual time slot. */
  sitting: text('sitting').notNull().default(''),
  menus: jsonb('menus').$type<BookedMenu[]>().notNull().default([]),
  /** Came through a promoter's link. */
  promoterId: uuid('promoter_id'),
  zoneId: uuid('zone_id'),
  tableId: uuid('table_id'),
  /** More tables for one big booking (a company's iftar). `tableId` stays the main one, with the bill. */
  extraTables: jsonb('extra_tables').$type<string[]>().notNull().default([]),
  /** The booker invites people to these tables, and how. Null = an ordinary booking. */
  hosting: jsonb('hosting').$type<Hosting>(),
  partySize: integer('party_size').notNull(),
  status: reservationStatus('status').notNull().default('in_review'),
  /** Deposit due once accepted. 0 = none, the booking is confirmed on accept. */
  depositAmount: integer('deposit_amount').notNull().default(0),
  depositPaidAt: timestamp('deposit_paid_at', { withTimezone: true }),
  /** Pay by then or the table is released. Null = no deadline. */
  depositDueAt: timestamp('deposit_due_at', { withTimezone: true }),
  /** Cancelled because that time ran out. */
  depositExpiredAt: timestamp('deposit_expired_at', { withTimezone: true }),
  /** The deposit went back to the guest: it no longer comes off the bill. */
  depositRefundedAt: timestamp('deposit_refunded_at', { withTimezone: true }),
  minSpend: integer('min_spend').notNull().default(0),
  guestNote: text('guest_note').notNull().default(''),
  declineReason: text('decline_reason'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  arrivedAt: timestamp('arrived_at', { withTimezone: true }),
  /** Only at venues without food and drinks: there an open bill can't say that the table is in use. */
  seatedAt: timestamp('seated_at', { withTimezone: true }),
  qrToken: text('qr_token').notNull(),
  source: text('source').notNull().default('online'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('reservations_code_uq').on(t.code),
  uniqueIndex('reservations_qr_uq').on(t.qrToken),
  index('reservations_venue_date_idx').on(t.venueId, t.date),
]);

/** Everyone in the party, the booker first. Each person has their own QR. */
export const reservationGuests = pgTable('reservation_guests', {
  id: id(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id, { onDelete: 'cascade' }),
  guestId: uuid('guest_id').references(() => guests.id),
  isBooker: boolean('is_booker').notNull().default(false),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  instagram: text('instagram'),
  gender: gender('gender'),
  qrToken: text('qr_token').notNull(),
  /** What links in messages carry. It opens the pass after a WhatsApp sign in; only the QR gets you in. */
  linkToken: text('link_token').notNull().default(sql`replace(gen_random_uuid()::text, '-', '')`),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
  /* Only for people the host invited; null on everyone named with the booking. */
  rsvp: text('rsvp').$type<'pending' | 'yes' | 'no'>(),
  rsvpAt: timestamp('rsvp_at', { withTimezone: true }),
  /** Nothing left to ask, so their pass went out. */
  rsvpDoneAt: timestamp('rsvp_done_at', { withTimezone: true }),
  rsvpChat: jsonb('rsvp_chat').$type<RsvpChat>(),
  inviteToken: text('invite_token'),
  /** Which of the booking's tables they sit at. */
  tableId: uuid('table_id'),
  /** Came as this guest's +1. */
  plusOf: uuid('plus_of').references((): AnyPgColumn => reservationGuests.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('reservation_guests_qr_uq').on(t.qrToken), uniqueIndex('reservation_guests_link_uq').on(t.linkToken),
  uniqueIndex('reservation_guests_invite_uq').on(t.inviteToken), index('reservation_guests_res_idx').on(t.reservationId)]);

/* ---------------------------------------------------------------- ordering */

/** Who cooks it, when a venue or a tent has more than one: a restaurant, a shisha corner, a coffee cart. */
export const VENDOR_STATUS = ['open', 'busy', 'closed'] as const;
export const vendors = pgTable('vendors', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  about: text('about').notNull().default(''),
  logoUrl: text('logo_url'),
  photoUrl: text('photo_url'),
  /** busy still takes orders and tells guests it is slower; closed stops guest orders. */
  status: text('status').$type<(typeof VENDOR_STATUS)[number]>().notNull().default('open'),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('vendors_venue_idx').on(t.venueId)]);

/** What a guest can tell from the menu at a glance. */
export const MENU_TAGS = ['recommended', 'new', 'spicy', 'vegetarian', 'vegan', 'nuts', 'gluten_free'] as const;
export type MenuTag = (typeof MENU_TAGS)[number];

export const menuItems = pgTable('menu_items', {
  id: id(),
  venueId: venueRef(),
  category: text('category').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: integer('price').notNull(),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
  /** Where the ticket prints: the kitchen or the bar. */
  station: text('station').$type<Station>().notNull().default('bar'),
  /** Extras the waiter picks when ordering (size, sauce, "no ice"). Prices add to the item. */
  options: jsonb('options').$type<MenuOptionGroup[]>().notNull().default([]),
  /** How many are left. null = not counted. At 0 the item drops off every menu until restocked. */
  stock: integer('stock'),
  /** Counted as a bottle in the bottles report. */
  bottle: boolean('bottle').notNull().default(false),
  photoUrl: text('photo_url'),
  tags: jsonb('tags').$type<MenuTag[]>().notNull().default([]),
  vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
});

/** Stock added or counted by staff (sales are read from the bills). */
export const stockMoves = pgTable('stock_moves', {
  id: id(),
  venueId: venueRef(),
  menuItemId: uuid('menu_item_id').notNull().references(() => menuItems.id, { onDelete: 'cascade' }),
  /** restock = bottles came in, count = the stock was corrected after a count. */
  kind: text('kind').$type<'restock' | 'count'>().notNull(),
  change: integer('change').notNull(),
  after: integer('after').notNull(),
  by: uuid('by'),
  createdAt: createdAt(),
}, (t) => [index('stock_moves_venue_idx').on(t.venueId, t.createdAt)]);

export const STATIONS = ['kitchen', 'bar'] as const;
export type Station = (typeof STATIONS)[number];
export type MenuOptionGroup = { name: string; required: boolean; multi: boolean; choices: { name: string; price: number }[] };
/** An extra picked on one order line, copied so later menu edits never change a bill. */
export type PickedOption = { group: string; name: string; price: number };

export const tabStatus = pgEnum('tab_status', ['open', 'paid', 'void']);
export const payMethod = pgEnum('pay_method', ['card', 'cash', 'instapay', 'wallet', 'paymob', 'free', 'mixed']);

/** A running bill for a table. Totals are frozen when the tab is paid. */
export const tabs = pgTable('tabs', {
  id: id(),
  venueId: venueRef(),
  reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'set null' }),
  tableId: uuid('table_id'),
  guestId: uuid('guest_id').references(() => guests.id),
  /** Walk-ins without a booking. */
  guestName: text('guest_name'),
  partySize: integer('party_size').notNull().default(0),
  billRequestedAt: timestamp('bill_requested_at', { withTimezone: true }),
  status: tabStatus('status').notNull().default('open'),
  openedBy: uuid('opened_by'),
  /** The waiter looking after the table. Gets the tips. null = nobody took it yet. */
  waiterId: uuid('waiter_id'),
  subtotal: integer('subtotal').notNull().default(0),
  minSpendTopUp: integer('min_spend_top_up').notNull().default(0),
  service: integer('service').notNull().default(0),
  vat: integer('vat').notNull().default(0),
  depositCredit: integer('deposit_credit').notNull().default(0),
  /** What a manager took off the bill: a percent or a fixed amount, why, who and when. `discount` is the money, set once paid. */
  discount: integer('discount').notNull().default(0),
  discountPercent: integer('discount_percent'),
  discountAmount: integer('discount_amount'),
  discountReason: text('discount_reason'),
  discountBy: uuid('discount_by'),
  discountAt: timestamp('discount_at', { withTimezone: true }),
  total: integer('total').notNull().default(0),
  payMethod: payMethod('pay_method'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('tabs_venue_status_idx').on(t.venueId, t.status)]);

export const tabItemStatus = pgEnum('tab_item_status', ['new', 'sent', 'served', 'void']);

export const tabItems = pgTable('tab_items', {
  id: id(),
  tabId: uuid('tab_id').notNull().references(() => tabs.id, { onDelete: 'cascade' }),
  menuItemId: uuid('menu_item_id').references(() => menuItems.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  unitPrice: integer('unit_price').notNull(),
  qty: integer('qty').notNull(),
  note: text('note').notNull().default(''),
  /** unitPrice already includes these. */
  options: jsonb('options').$type<PickedOption[]>().notNull().default([]),
  station: text('station').$type<Station>().notNull().default('bar'),
  /** Copied from the item, so a ticket stays with the vendor that cooks it. */
  vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
  /** status: new (not sent), sent (on the kitchen/bar screen), served (marked ready there), void. */
  status: tabItemStatus('status').notNull().default('new'),
  /** One number per "Send": what the kitchen and bar call the ticket. */
  ticketNo: integer('ticket_no'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  readyAt: timestamp('ready_at', { withTimezone: true }),
  addedBy: uuid('added_by'),
  /** Ordered by the guest from the QR on the table. */
  byGuest: boolean('by_guest').notNull().default(false),
  /** Which QR it was ordered from, when one bill covers several tables. */
  tableId: uuid('table_id'),
  /** Taken off the item's stock when ordered (given back if removed). */
  stockTaken: boolean('stock_taken').notNull().default(false),
  /** Who took it off the bill after it was sent, and when. */
  voidedBy: uuid('voided_by'),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('tab_items_tab_idx').on(t.tabId)]);

/**
 * Money taken on a bill. A bill can be paid in parts (split between friends,
 * part cash part card); it closes when the parts reach the total.
 */
export const tabPayments = pgTable('tab_payments', {
  id: id(),
  venueId: venueRef(),
  tabId: uuid('tab_id').notNull().references(() => tabs.id, { onDelete: 'cascade' }),
  amount: integer('amount').notNull(),
  method: payMethod('method').notNull(),
  /** Who paid this part, if staff typed it ("Omar"). */
  label: text('label').notNull().default(''),
  /** Tip on top of `amount` (not part of the bill). Goes to the table's waiter. */
  tip: integer('tip').notNull().default(0),
  takenBy: uuid('taken_by'),
  createdAt: createdAt(),
}, (t) => [index('tab_payments_tab_idx').on(t.tabId), index('tab_payments_venue_idx').on(t.venueId, t.createdAt)]);

/**
 * A table asking for something from the QR page. Shows on every staff screen
 * until someone taps Done.
 */
export const CALL_KINDS = ['seat', 'waiter', 'bill', 'order', 'refund'] as const;
export const tableCalls = pgTable('table_calls', {
  id: id(),
  venueId: venueRef(),
  tableId: uuid('table_id').notNull(),
  tabId: uuid('tab_id').references(() => tabs.id, { onDelete: 'cascade' }),
  /** seat = we sat down, waiter = come over, bill = bring the bill, order = confirm a guest's order, refund = paid online more than the bill. */
  kind: text('kind').$type<(typeof CALL_KINDS)[number]>().notNull(),
  note: text('note').notNull().default(''),
  doneAt: timestamp('done_at', { withTimezone: true }),
  doneBy: uuid('done_by'),
  createdAt: createdAt(),
}, (t) => [index('table_calls_venue_idx').on(t.venueId, t.doneAt)]);

/** End of night: what the till should hold against what was counted. */
export const shiftCloses = pgTable('shift_closes', {
  id: id(),
  venueId: venueRef(),
  night: date('night').notNull(),
  /** Expected money by method, in piastres, as it was when closed. */
  expected: jsonb('expected').$type<Record<string, number>>().notNull(),
  bills: integer('bills').notNull().default(0),
  countedCash: integer('counted_cash').notNull(),
  note: text('note').notNull().default(''),
  closedBy: uuid('closed_by'),
  createdAt: createdAt(),
}, (t) => [index('shift_closes_venue_idx').on(t.venueId, t.night)]);

/* ---------------------------------------------------------------- promoters */

/**
 * A promoter brings guests: through their own booking/ticket link (?ref=CODE)
 * or names they put on the guest list from their private page (/pl/TOKEN).
 */
export const promoters = pgTable('promoters', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  phone: text('phone'),
  /** In links: /book/venue?ref=KARIM */
  code: text('code').notNull(),
  /** Their private guest list page. */
  token: text('token').notNull(),
  /** guest: `commission` piastres per guest who came in. percent: `commission` bps of what their guests spent. */
  commissionKind: text('commission_kind').$type<'guest' | 'percent'>().notNull().default('guest'),
  commission: integer('commission').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('promoters_code_uq').on(t.venueId, t.code), uniqueIndex('promoters_token_uq').on(t.token)]);

/** Names on the door for one night, without a table. */
export const guestList = pgTable('guest_list', {
  id: id(),
  venueId: venueRef(),
  promoterId: uuid('promoter_id').references(() => promoters.id, { onDelete: 'set null' }),
  night: date('night').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  /** Friends coming with them. */
  plus: integer('plus').notNull().default(0),
  note: text('note').notNull().default(''),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
  addedBy: uuid('added_by'),
  createdAt: createdAt(),
}, (t) => [index('guest_list_night_idx').on(t.venueId, t.night)]);

/* ---------------------------------------------------------------- ticketing */

export const eventStatus = pgEnum('event_status', ['draft', 'published', 'ended', 'cancelled']);

export const events = pgTable('events', {
  id: id(),
  venueId: venueRef(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  posterUrl: text('poster_url'),
  description: text('description').notNull().default(''),
  lineup: text('lineup').notNull().default(''),
  color: text('color'),
  /** Off: guests pick from a simple ticket list (standing types only). */
  seatMap: boolean('seat_map').notNull().default(true),
  rules: jsonb('rules').$type<string[]>().notNull().default([]),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  status: eventStatus('status').notNull().default('draft'),
  /** Overrides venue/platform booking fee for this event. */
  bookingFeeBps: integer('booking_fee_bps'),
  /** Max tickets in one order. */
  maxPerOrder: integer('max_per_order').notNull().default(10),
  /** Corporate / private events: nothing is sold, guests only get in with an invitation. */
  inviteOnly: boolean('invite_only').notNull().default(false),
  /** Guests may send a bought ticket to someone else, once, through XTRA (the old QR stops working). */
  allowTransfer: boolean('allow_transfer').notNull().default(true),
  /** Checkout offers "Send each ticket to its guest" (each friend's name and WhatsApp). Off: every ticket stays on the buyer's number. */
  sendEach: boolean('send_each').notNull().default(true),
  /**
   * How tickets reach WhatsApp: link = a link that opens after login with the guest's number (locked),
   * qr = the QR as a picture in the chat, both = the link and the QR picture.
   */
  qrDelivery: text('qr_delivery').notNull().default('link'),
  /** How guests get in: qr = scan the QR, nfc = tap only (phone wallet, card or wristband; no QR is shown), both. */
  entry: text('entry').$type<'qr' | 'nfc' | 'both'>().notNull().default('qr'),
  /** Guests send a request first (their details and answers); staff approve it, then the guest pays. */
  approval: boolean('approval').notNull().default(false),
  /** Extra things the organiser asks every buyer, like age or Instagram. */
  questions: jsonb('questions').$type<EventQuestion[]>().notNull().default([]),
  /** Invited guests answer Attending or Not attending first; the QR goes out after a yes. Null = never set up. */
  rsvp: jsonb('rsvp').$type<RsvpSettings>(),
  /** The venue's own picture with the QR placed on it. Null = a plain QR. */
  ticketDesign: jsonb('ticket_design').$type<TicketDesign>(),
  /** Door staff can sell tickets on the night (cash, card machine or InstaPay). Off unless switched on. */
  doorSales: boolean('door_sales').notNull().default(false),
  /** One message to a guest who reached payment and did not finish. Off unless switched on. */
  finishReminder: boolean('finish_reminder').notNull().default(false),
  /** Remind everyone with a ticket this many hours before the start. Null = off. */
  remindHours: integer('remind_hours'),
  /** Set once, with status = cancelled. Then every paid order is refunded and its guests are told. */
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  /** What guests read about why, in the venue's own words. */
  cancelReason: text('cancel_reason'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('events_venue_slug_uq').on(t.venueId, t.slug)]);

/** A price that ends by itself, on a date or once a number of tickets is sold (whichever comes first). */
export type PricePhase = { name: string; price: number; until: string | null; qty: number | null };

export type RsvpSettings = {
  on: boolean;
  /** How many people a guest may bring (0 = no +1 question). An invitation can have its own number. */
  plusMax: number;
  /** Ask for the +1's name too, not only their number. */
  askName: boolean;
  /** Last moment to answer. Null = until the event starts. */
  closesAt: string | null;
  /** The venue's own words on the reply page. Empty = the standard ones. */
  texts: { ask?: string; plus?: string; yes?: string; no?: string };
  /** The venue's own messages in the WhatsApp chat. Empty = the standard ones. */
  chat?: { plus?: string; number?: string; pass?: string; no?: string };
};
/** Where a guest is in the WhatsApp chat about their invitation. */
export type RsvpChat = {
  /** What we asked last and are waiting for. */
  step?: 'plus' | 'number' | 'name' | null;
  /** When we asked, and when they last wrote (free messages are allowed for 24 hours after that). */
  at?: string; in?: string;
  /** The +1's number while we ask for their name. */
  phone?: string;
  /** Answers in a row we could not read. */
  tries?: number;
};
/** Where a line of text sits on the design: its centre, as a share of the picture's width and height. `size` is a share of the width. */
export type DesignText = { on: boolean; x: number; y: number; size: number; color: string };
export type TicketDesign = { image: string; qr: { x: number; y: number; size: number }; name: DesignText; type: DesignText };

export type EventQuestion = { id: string; label: string; type: 'text' | 'number' | 'instagram' | 'date' | 'choice'; required: boolean; options?: string[] };

export const zoneKind = pgEnum('zone_kind', ['standing', 'seated', 'table', 'decor']);

/**
 * A ticket type and its place on the event's own seat map.
 * standing: sold by quantity up to capacity.
 * table: sold one whole table at a time (price is per table, seatsPerTable tickets issued).
 * seated: sold per seat from event_seats.
 * decor: drawn on the map only (stage, bar).
 */
export const eventZones = pgTable('event_zones', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: zoneKind('kind').notNull(),
  /** The regular price. `phases` come before it, in order. */
  price: integer('price').notNull().default(0),
  phases: jsonb('phases').$type<PricePhase[]>().notNull().default([]),
  capacity: integer('capacity').notNull().default(0),
  seatsPerTable: integer('seats_per_table').notNull().default(1),
  /** For decor: stage | bar | dj | entrance. */
  shape: text('shape'),
  x: real('x').notNull().default(0),
  y: real('y').notNull().default(0),
  w: real('w').notNull().default(1),
  h: real('h').notNull().default(1),
  color: text('color'),
  sort: integer('sort').notNull().default(0),
  /** Staff closed this ticket type by hand: guests see it as sold out. Invites still work. */
  soldOut: boolean('sold_out').notNull().default(false),
  /** Seated blocks: how the editor builds the rows (rows, seats per row, curve, angle, first row letter...). */
  meta: jsonb('meta'),
});

/** Individual seats or tables inside a seated/table zone. */
export const eventSeats = pgTable('event_seats', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  zoneId: uuid('zone_id').notNull().references(() => eventZones.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  /** People at this table. A table sells all its seats at once. */
  seats: integer('seats').notNull().default(1),
  shape: text('shape'),
  rotation: real('rotation').notNull().default(0),
  x: real('x').notNull().default(0),
  y: real('y').notNull().default(0),
  enabled: boolean('enabled').notNull().default(true),
}, (t) => [uniqueIndex('event_seats_label_uq').on(t.zoneId, t.label)]);

export const promoCodes = pgTable('promo_codes', {
  id: id(),
  venueId: venueRef(),
  /** null = valid for every event of the venue. */
  eventId: uuid('event_id').references(() => events.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  percentOff: integer('percent_off').notNull(),
  /** null = unlimited. */
  maxUses: integer('max_uses'),
  usedCount: integer('used_count').notNull().default(0),
  /** Only this phone number may use it. */
  lockedPhone: text('locked_phone'),
  batchId: uuid('batch_id'),
  label: text('label'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('promo_codes_venue_code_uq').on(t.venueId, t.code)]);

export const ticketOrderStatus = pgEnum('ticket_order_status', ['held', 'paid', 'expired', 'cancelled', 'refunded']);

export const ticketOrders = pgTable('ticket_orders', {
  id: id(),
  code: text('code').notNull(),
  venueId: venueRef(),
  eventId: uuid('event_id').notNull().references(() => events.id),
  guestId: uuid('guest_id').references(() => guests.id),
  promoterId: uuid('promoter_id'),
  status: ticketOrderStatus('status').notNull().default('held'),
  holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }).notNull(),
  promoCodeId: uuid('promo_code_id').references(() => promoCodes.id),
  subtotal: integer('subtotal').notNull().default(0),
  discount: integer('discount').notNull().default(0),
  fee: integer('fee').notNull().default(0),
  feeVat: integer('fee_vat').notNull().default(0),
  total: integer('total').notNull().default(0),
  feeBps: integer('fee_bps').notNull().default(0),
  feeVatBps: integer('fee_vat_bps').notNull().default(0),
  buyerEmail: text('buyer_email'),
  buyerPhone: text('buyer_phone'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  /** sale = bought on the ticket page, invite = free ticket sent by staff. */
  kind: text('kind').notNull().default('sale'),
  invitedBy: uuid('invited_by').references(() => users.id),
  note: text('note'),
  /** Invitations: a picture or video sent with the message (an uploaded /media/:id or a link). */
  inviteMedia: text('invite_media'),
  inviteMediaKind: text('invite_media_kind'),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
  refundedAmount: integer('refunded_amount').notNull().default(0),
  /** Invitations that ask for a reply: the secret in the guest's /i/ link. */
  inviteToken: text('invite_token'),
  /** Null = no reply asked (the ticket went out straight away). A "no" also cancels the order, so its place is free again. */
  rsvp: text('rsvp').$type<'pending' | 'yes' | 'no'>(),
  rsvpAt: timestamp('rsvp_at', { withTimezone: true }),
  /** When the guest finished (the +1 question too) and the QR codes went out. */
  rsvpDoneAt: timestamp('rsvp_done_at', { withTimezone: true }),
  /** How many people this guest may bring. Null = what the event says. */
  plusMax: integer('plus_max'),
  rsvpChat: jsonb('rsvp_chat').$type<RsvpChat>(),
  /** The buyer's answers to the event's questions, by question id. */
  answers: jsonb('answers').$type<Record<string, string>>(),
  /** Approval events: the approved request this order pays for. */
  requestId: uuid('request_id'),
  /** The part of `subtotal` that is add-ons (parking, drinks). Promo codes do not touch it. */
  addonsTotal: integer('addons_total').notNull().default(0),
  /** Sold at the door: who sold it and how the guest paid. The venue holds this money, XTRA never sees it. */
  soldBy: uuid('sold_by').references(() => users.id),
  payMethod: text('pay_method').$type<'cash' | 'card' | 'instapay'>(),
  /** Taken before the money goes back, so one order is never refunded twice at the same time. */
  refundStartedAt: timestamp('refund_started_at', { withTimezone: true }),
  /** Why the last refund did not go through. */
  refundError: text('refund_error'),
  /** The event was cancelled and this order was handled (refund tried, guests told). */
  cancelToldAt: timestamp('cancel_told_at', { withTimezone: true }),
  /** The start time its guests were reminded of. A moved event reminds them again. */
  remindedFor: timestamp('reminded_for', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('ticket_orders_code_uq').on(t.code), uniqueIndex('ticket_orders_invite_uq').on(t.inviteToken), index('ticket_orders_event_idx').on(t.eventId, t.status)]);

export const ticketOrderLines = pgTable('ticket_order_lines', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => ticketOrders.id, { onDelete: 'cascade' }),
  zoneId: uuid('zone_id').notNull().references(() => eventZones.id),
  seatId: uuid('seat_id').references(() => eventSeats.id),
  qty: integer('qty').notNull(),
  unitPrice: integer('unit_price').notNull(),
});

/** Things sold with the tickets: parking, a drinks package, a birthday cake. */
export const eventAddons = pgTable('event_addons', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: integer('price').notNull().default(0),
  /** How many there are. Null = no limit. */
  stock: integer('stock'),
  maxPerOrder: integer('max_per_order').notNull().default(10),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
}, (t) => [index('event_addons_event_idx').on(t.eventId)]);

/** What an order bought with its tickets, at the name and price of that moment. */
export const ticketOrderAddons = pgTable('ticket_order_addons', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => ticketOrders.id, { onDelete: 'cascade' }),
  addonId: uuid('addon_id').references(() => eventAddons.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  unitPrice: integer('unit_price').notNull(),
  qty: integer('qty').notNull(),
  /** Handed over at the door. */
  givenAt: timestamp('given_at', { withTimezone: true }),
}, (t) => [index('ticket_order_addons_order_idx').on(t.orderId)]);

export const tickets = pgTable('tickets', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => ticketOrders.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').notNull().references(() => events.id),
  zoneId: uuid('zone_id').notNull().references(() => eventZones.id),
  seatId: uuid('seat_id'),
  firstName: text('first_name').notNull().default(''),
  lastName: text('last_name').notNull().default(''),
  email: text('email'),
  phone: text('phone'),
  birthDate: date('birth_date'),
  gender: gender('gender'),
  qrToken: text('qr_token').notNull(),
  /** What links in messages carry. It opens the ticket after a WhatsApp sign in; only the QR gets you in. */
  linkToken: text('link_token').notNull().default(sql`replace(gen_random_uuid()::text, '-', '')`),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
  /** How many times the ticket was sent to someone else. */
  transfers: integer('transfers').notNull().default(0),
  /** Added by an invited guest as their +1. */
  plusOne: boolean('plus_one').notNull().default(false),
}, (t) => [uniqueIndex('tickets_qr_uq').on(t.qrToken), uniqueIndex('tickets_link_uq').on(t.linkToken), index('tickets_event_idx').on(t.eventId)]);

/* ---------------------------------------------------------------- payments */

export const paymentPurpose = pgEnum('payment_purpose', ['deposit', 'tickets', 'tab', 'saas', 'food']);
export const paymentStatus = pgEnum('payment_status', ['pending', 'paid', 'failed', 'refunded']);

export const payments = pgTable('payments', {
  id: id(),
  venueId: venueRef(),
  purpose: paymentPurpose('purpose').notNull(),
  refId: uuid('ref_id').notNull(),
  amount: integer('amount').notNull(),
  /** Table bills: how much of `amount` is for the bill. The rest is the tip. */
  billAmount: integer('bill_amount'),
  provider: text('provider').notNull(),
  providerRef: text('provider_ref'),
  providerTxnId: text('provider_txn_id'),
  checkoutUrl: text('checkout_url'),
  status: paymentStatus('status').notNull().default('pending'),
  raw: jsonb('raw'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('payments_ref_idx').on(t.refId)]);

/* ---------------------------------------------------------------- XTRA billing */

/** What a venue pays XTRA each month. Set by XTRA admins. */
export type VenuePlan = { price: number; status: 'trial' | 'active' | 'paused'; trialEnds?: string | null; note?: string };

/** XTRA's monthly invoice to a venue for the platform. */
export const saasInvoices = pgTable('saas_invoices', {
  id: id(),
  venueId: venueRef(),
  number: text('number').notNull(),
  /** "2026-12" */
  period: text('period').notNull(),
  amount: integer('amount').notNull(),
  vat: integer('vat').notNull(),
  total: integer('total').notNull(),
  status: text('status').$type<'unpaid' | 'paid' | 'void'>().notNull().default('unpaid'),
  dueDate: date('due_date').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  /** paymob | instapay | transfer | cash */
  method: text('method'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('saas_invoices_period_uq').on(t.venueId, t.period), uniqueIndex('saas_invoices_number_uq').on(t.number)]);

/** Money XTRA sent to a venue: what guests paid online for it (deposits, tickets, bills). */
export const venuePayouts = pgTable('venue_payouts', {
  id: id(),
  venueId: venueRef(),
  amount: integer('amount').notNull(),
  paidOn: date('paid_on').notNull(),
  reference: text('reference').notNull().default(''),
  note: text('note').notNull().default(''),
  by: uuid('by'),
  createdAt: createdAt(),
}, (t) => [index('venue_payouts_venue_idx').on(t.venueId, t.paidOn)]);

/* ---------------------------------------------------------------- marketing */

export const campaignChannel = pgEnum('campaign_channel', ['whatsapp', 'email']);
export const campaignStatus = pgEnum('campaign_status', ['draft', 'scheduled', 'sending', 'sent']);

export type Segment = {
  /** Which saved audience the venue picked (for display only). */
  key?: string;
  tags?: string[];
  tierIds?: string[];
  minVisits?: number;
  lastVisitBeforeDays?: number;
  gender?: 'male' | 'female' | 'other';
  boughtTickets?: boolean;
  birthdayWithinDays?: number;
};

export const campaigns = pgTable('campaigns', {
  id: id(),
  venueId: venueRef(),
  name: text('name').notNull(),
  channel: campaignChannel('channel').notNull(),
  subject: text('subject'),
  body: text('body').notNull(),
  /** WhatsApp template name approved by Meta (marketing messages must use one). */
  whatsappTemplate: text('whatsapp_template'),
  segment: jsonb('segment').$type<Segment>().notNull().default({}),
  status: campaignStatus('status').notNull().default('draft'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  sentCount: integer('sent_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  createdAt: createdAt(),
});

/** Every WhatsApp/email that left the platform. */
export const messages = pgTable('messages', {
  id: id(),
  venueId: uuid('venue_id'),
  guestId: uuid('guest_id'),
  campaignId: uuid('campaign_id'),
  /** What the message is about, like order:<ticket order id>, so a screen can show its delivery. */
  ref: text('ref'),
  channel: campaignChannel('channel').notNull(),
  to: text('to').notNull(),
  kind: text('kind').notNull(),
  subject: text('subject'),
  body: text('body').notNull(),
  /** logged, sent, delivered, read, failed (outgoing); received (incoming). */
  status: text('status').notNull(),
  providerId: text('provider_id'),
  error: text('error'),
  /** out = we sent it, in = a guest wrote to us on WhatsApp. */
  direction: text('direction').notNull().default('out'),
  /** What is needed to send it again: the WhatsApp template, the email HTML, the sender. */
  payload: jsonb('payload').$type<MessagePayload>(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  readAt: timestamp('read_at', { withTimezone: true }),
  /** When staff opened an incoming message in the inbox. */
  seenAt: timestamp('seen_at', { withTimezone: true }),
  /** Staff member who wrote a reply from the inbox. */
  sentBy: uuid('sent_by'),
  createdAt: createdAt(),
}, (t) => [index('messages_venue_idx').on(t.venueId), index('messages_to_idx').on(t.to, t.createdAt), index('messages_provider_idx').on(t.providerId), index('messages_ref_idx').on(t.ref)]);

export type MessagePayload = {
  whatsappTemplate?: { name: string; params: string[]; button?: string | string[]; replies?: string[]; header?: string; language?: string; headerMedia?: { type: 'image' | 'video'; link: string } } | null;
  /** A free message in an open chat: a picture on it, or buttons under it. */
  chat?: { image?: string; buttons?: { id: string; title: string }[]; footer?: string } | null;
  /** On a guest's message: the photo, voice note or file on it, by Meta's id. */
  media?: { id: string; type: 'image' | 'video' | 'audio' | 'document' | 'sticker'; mime?: string; name?: string; caption?: string };
  html?: string;
  fromName?: string;
  replyTo?: string;
};

/* ---------------------------------------------------------------- media */

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** Images venues upload (event posters, location photos), served at /media/:id. */
export const media = pgTable('media', {
  id: id(),
  venueId: venueRef(),
  mime: text('mime').notNull(),
  bytes: bytea('bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------------------------------------------------------- wallet passes */

/**
 * Phones that added a pass to Apple Wallet. Apple calls our web service to
 * register, and we push to `pushToken` when the pass changes. `serial` is the
 * pass's QR token.
 */
export const walletDevices = pgTable('wallet_devices', {
  id: id(),
  deviceId: text('device_id').notNull(),
  pushToken: text('push_token').notNull(),
  passTypeId: text('pass_type_id').notNull(),
  serial: text('serial').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('wallet_devices_uq').on(t.deviceId, t.passTypeId, t.serial), index('wallet_devices_serial_idx').on(t.serial)]);

/** When a pass last changed (booking moved, cancelled, event edited), for wallet updates. */
export const walletPassUpdates = pgTable('wallet_pass_updates', {
  serial: text('serial').primaryKey(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------------------------------------------------------- refunds */

/** Money given back: a ticket order or a booking deposit. */
export const refunds = pgTable('refunds', {
  id: id(),
  venueId: venueRef(),
  purpose: text('purpose').notNull(), // tickets | deposit | food
  refId: uuid('ref_id').notNull(),
  paymentId: uuid('payment_id').references(() => payments.id),
  /** What the guest gets back. */
  amount: integer('amount').notNull(),
  /** The part that was the venue's money (ticket price or deposit). Booking fees are XTRA's. */
  venueAmount: integer('venue_amount').notNull(),
  /** paymob = sent back to the card/wallet; manual = staff give it back (cash, transfer). */
  method: text('method').notNull(),
  providerRef: text('provider_ref'),
  reason: text('reason'),
  by: uuid('by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('refunds_venue_idx').on(t.venueId, t.createdAt)]);

/* ---------------------------------------------------------------- ticket requests */

/**
 * Approval events: a guest asks for tickets with their details and answers.
 * Staff approve or decline; an approved guest gets a link and pays.
 * status: pending, approved, declined, paid, cancelled.
 */
export const ticketRequests = pgTable('ticket_requests', {
  id: id(),
  code: text('code').notNull(),
  venueId: venueRef(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  guestId: uuid('guest_id').references(() => guests.id),
  status: text('status').notNull().default('pending'),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull().default(''),
  phone: text('phone').notNull(),
  email: text('email'),
  birthDate: date('birth_date'),
  gender: text('gender'),
  optIn: boolean('opt_in').notNull().default(false),
  /** What they want, as hold items (ticket type and qty, or a seat/table). Not held while waiting. */
  items: jsonb('items').$type<({ zoneId: string; qty: number } | { zoneId: string; seatId: string })[]>().notNull(),
  tickets: integer('tickets').notNull().default(1),
  /** Friends named for "Send each ticket to its guest". */
  attendees: jsonb('attendees').$type<Record<string, string>[]>().notNull().default([]),
  answers: jsonb('answers').$type<Record<string, string>>().notNull().default({}),
  reason: text('reason'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  orderId: uuid('order_id'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('ticket_requests_code_uq').on(t.code), index('ticket_requests_event_idx').on(t.eventId, t.status)]);

/* ---------------------------------------------------------------- waitlist */

/** Guests waiting for a sold-out event or ticket type. */
export const waitlist = pgTable('waitlist', {
  id: id(),
  venueId: venueRef(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  /** null = any ticket type. */
  zoneId: uuid('zone_id').references(() => eventZones.id, { onDelete: 'set null' }),
  guestId: uuid('guest_id').references(() => guests.id),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  qty: integer('qty').notNull().default(1),
  /** waiting, notified, bought, removed */
  status: text('status').notNull().default('waiting'),
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('waitlist_event_idx').on(t.eventId, t.status)]);

/** Requests already done, so an order sent again after a lost connection is not added twice. */
export const requestKeys = pgTable('request_keys', {
  key: text('key').primaryKey(),
  venueId: venueRef(),
  createdAt: createdAt(),
});
/** A ticket sent from one person to another. The old QR (oldToken) no longer works. */
export const ticketTransfers = pgTable('ticket_transfers', {
  id: id(),
  venueId: venueRef(),
  ticketId: uuid('ticket_id').notNull().references(() => tickets.id, { onDelete: 'cascade' }),
  fromName: text('from_name').notNull(),
  fromPhone: text('from_phone'),
  toName: text('to_name').notNull(),
  toPhone: text('to_phone').notNull(),
  toEmail: text('to_email'),
  oldToken: text('old_token').notNull(),
  /** guest = the holder did it with a WhatsApp code; staff = done at the venue. */
  by: text('by').notNull().default('guest'),
  staffId: uuid('staff_id'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('ticket_transfers_old_uq').on(t.oldToken), index('ticket_transfers_ticket_idx').on(t.ticketId)]);

/**
 * An NFC card or wristband given to one ticket. The chip's serial number is
 * what the door reads. Per event, so the same wristbands can be used again.
 */
export const ticketTags = pgTable('ticket_tags', {
  id: id(),
  venueId: venueRef(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  ticketId: uuid('ticket_id').notNull().references(() => tickets.id, { onDelete: 'cascade' }),
  uid: text('uid').notNull(),
  linkedBy: uuid('linked_by'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('ticket_tags_uid_uq').on(t.eventId, t.uid), uniqueIndex('ticket_tags_ticket_uq').on(t.ticketId), index('ticket_tags_venue_idx').on(t.venueId, t.uid)]);

/* ---------------------------------------------------------------- table waitlist */

/**
 * Guests waiting for a table when the venue is full: online for a night that
 * is booked out, or walk-ins at the door tonight.
 */
export const tableWaitlist = pgTable('table_waitlist', {
  id: id(),
  venueId: venueRef(),
  date: date('date').notNull(),
  /** null = any time that night. */
  slotId: uuid('slot_id').references(() => timeSlots.id, { onDelete: 'set null' }),
  guestId: uuid('guest_id').references(() => guests.id),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  partySize: integer('party_size').notNull(),
  note: text('note').notNull().default(''),
  /** online = from the booking page, door = a walk-in added by staff. */
  source: text('source').$type<'online' | 'door'>().notNull().default('online'),
  /** waiting, notified, seated, booked, removed */
  status: text('status').notNull().default('waiting'),
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  addedBy: uuid('added_by'),
  createdAt: createdAt(),
}, (t) => [index('table_waitlist_venue_idx').on(t.venueId, t.date, t.status)]);

/* ---------------------------------------------------------------- door */

/**
 * What the door counts by hand: walk-ins in, people going out, guests turned
 * away (with why). Scanned passes count from their check-in time instead.
 */
export const doorLog = pgTable('door_log', {
  id: id(),
  venueId: venueRef(),
  night: date('night').notNull(),
  /** in = walk-in or back in, out = left, turned_away = not let in. */
  kind: text('kind').$type<'in' | 'out' | 'turned_away'>().notNull(),
  qty: integer('qty').notNull().default(1),
  name: text('name'),
  reason: text('reason'),
  by: uuid('by'),
  createdAt: createdAt(),
}, (t) => [index('door_log_night_idx').on(t.venueId, t.night)]);

/* ---------------------------------------------------------------- event F&B */

/**
 * Food and drinks at an event, apart from the venue's own menu and tables:
 * many vendors, each with its own menu. Guests sign in with their WhatsApp
 * number, order from any of them, and get a message when it is ready.
 */
/** What an item counts as on a free event. */
export const FOOD_KINDS = ['food', 'drink', 'dessert'] as const;
export type FoodKind = (typeof FOOD_KINDS)[number];
/** How many each guest can have on a free event, over the whole event. Left out = no limit. `total` counts everything together. */
export type FoodLimits = Partial<Record<FoodKind | 'total', number>>;
/** The same for one vendor: everything it makes, and each section of its menu by name. */
export type VendorLimits = { total?: number; categories?: Record<string, number> };

export const foodEvents = pgTable('food_events', {
  id: id(),
  venueId: venueRef(),
  /** Set when it goes with an event that sells tickets. */
  eventId: uuid('event_id').references(() => events.id, { onDelete: 'set null' }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  photoUrl: text('photo_url'),
  /** Taking orders now. */
  open: boolean('open').notNull().default(false),
  payStand: boolean('pay_stand').notNull().default(true),
  payOnline: boolean('pay_online').notNull().default(false),
  /** Guests may type a table number and get the order there. */
  toTable: boolean('to_table').notNull().default(false),
  /** Added to every order. The organiser keeps it. */
  feeBps: integer('fee_bps').notNull().default(0),
  /** The organiser pays: guests see no prices and pay nothing, up to the limits. */
  free: boolean('free').notNull().default(false),
  limits: jsonb('limits').$type<FoodLimits>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('food_events_slug_uq').on(t.slug), index('food_events_venue_idx').on(t.venueId, t.startsAt)]);

export const foodVendors = pgTable('food_vendors', {
  id: id(),
  foodEventId: uuid('food_event_id').notNull().references(() => foodEvents.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  about: text('about').notNull().default(''),
  photoUrl: text('photo_url'),
  status: text('status').$type<(typeof VENDOR_STATUS)[number]>().notNull().default('open'),
  /** The vendor's own screen is /v/<token>: no account, whoever has the link runs the stand. */
  token: text('token').notNull(),
  /** What one guest can have from this vendor on a free event, on top of the event's own limits. */
  limits: jsonb('limits').$type<VendorLimits>().notNull().default({}),
  /** The last order number given out. Each vendor counts its own orders: 1, 2, 3. */
  lastNumber: integer('last_number').notNull().default(0),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('food_vendors_token_uq').on(t.token), index('food_vendors_event_idx').on(t.foodEventId)]);

export const foodItems = pgTable('food_items', {
  id: id(),
  vendorId: uuid('vendor_id').notNull().references(() => foodVendors.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  kind: text('kind').$type<FoodKind>().notNull().default('food'),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: integer('price').notNull(),
  photoUrl: text('photo_url'),
  options: jsonb('options').$type<MenuOptionGroup[]>().notNull().default([]),
  /** How many are left. null = not counted. */
  stock: integer('stock'),
  /** Off = shown as sold out. */
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('food_items_vendor_idx').on(t.vendorId)]);

/** One tap on "Send order": paid once, split into one order for each vendor. */
export const foodCheckouts = pgTable('food_checkouts', {
  id: id(),
  venueId: venueRef(),
  foodEventId: uuid('food_event_id').notNull().references(() => foodEvents.id),
  guestId: uuid('guest_id').notNull().references(() => guests.id),
  guestName: text('guest_name').notNull(),
  /** Opens this order without signing in, from the WhatsApp message. */
  token: text('token').notNull(),
  /** Sent again after a lost connection: same key, same order. */
  requestKey: text('request_key'),
  pay: text('pay').$type<'stand' | 'online'>().notNull(),
  /** null = the guest picks it up. */
  tableNo: text('table_no'),
  total: integer('total').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  /** Paid online a second time by mistake: to give back by hand. */
  extraPaid: integer('extra_paid').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('food_checkouts_token_uq').on(t.token), uniqueIndex('food_checkouts_key_uq').on(t.guestId, t.requestKey), index('food_checkouts_event_idx').on(t.foodEventId, t.createdAt)]);

/** unpaid = waiting for the online payment (the vendor does not see it yet), done = handed over. */
export const FOOD_STATUS = ['unpaid', 'new', 'preparing', 'ready', 'done', 'cancelled'] as const;
export type FoodStatus = (typeof FOOD_STATUS)[number];
export type FoodLine = { itemId: string; name: string; unitPrice: number; qty: number; note: string; options: PickedOption[]; stockTaken: boolean; kind?: FoodKind; category?: string };

export const foodOrders = pgTable('food_orders', {
  id: id(),
  checkoutId: uuid('checkout_id').notNull().references(() => foodCheckouts.id, { onDelete: 'cascade' }),
  foodEventId: uuid('food_event_id').notNull().references(() => foodEvents.id),
  vendorId: uuid('vendor_id').notNull().references(() => foodVendors.id),
  /** The vendor's own number for this order. The guest, the vendor and the WhatsApp message all show the same one. */
  code: text('code').notNull(),
  status: text('status').$type<FoodStatus>().notNull(),
  items: jsonb('items').$type<FoodLine[]>().notNull(),
  subtotal: integer('subtotal').notNull(),
  fee: integer('fee').notNull().default(0),
  total: integer('total').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  readyAt: timestamp('ready_at', { withTimezone: true }),
  /** The "ready" message went out, so an undo never sends it twice. */
  readyToldAt: timestamp('ready_told_at', { withTimezone: true }),
  doneAt: timestamp('done_at', { withTimezone: true }),
  reason: text('reason'),
  /** Cancelled because the online payment never came. */
  expired: boolean('expired').notNull().default(false),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
  refundError: text('refund_error'),
  createdAt: createdAt(),
}, (t) => [index('food_orders_vendor_idx').on(t.vendorId, t.status), index('food_orders_event_idx').on(t.foodEventId, t.createdAt), index('food_orders_checkout_idx').on(t.checkoutId)]);
