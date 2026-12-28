/**
 * The picture on top of WhatsApp messages: the venue's colour and logo, what the
 * message is about, and the one thing to remember (usually the date) in big type,
 * with the event's poster or the venue's photo beside it.
 *
 * Everything on the card is in its link, signed, so nothing is stored and nobody
 * can make a card with their own words. It never has the guest's name or a code on it.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { notFound } from '../lib/errors.js';
import { brandColor, inkOn, mix } from '../lib/ink.js';
import { imageBytes } from './passes.js';

const FONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/brand/cairo-bold.ttf');
/** WhatsApp shows a header picture at about 1.91:1 and cuts the rest. */
const W = 1200, H = 628, PAD = 64;

export type CardText = { /** "Booking confirmed" */ label: string; /** "Fri 12 Feb" */ big: string; /** "Iftar, 5:15 PM" */ small?: string };
type Ref = { venueId: string; eventId?: string };

const sign = (body: string) => crypto.createHmac('sha256', config.jwtSecret).update(`card:${body}`).digest('base64url').slice(0, 22);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The public link of a card. */
export function cardUrl(ref: Ref, t: CardText) {
  const body = Buffer.from(JSON.stringify([ref.venueId, ref.eventId ?? '', cut(t.label, 40), cut(t.big, 48), cut(t.small ?? '', 60)])).toString('base64url');
  return `${config.publicAppUrl}/api/public/card.jpg?k=${body}.${sign(body)}`;
}

/** An event's poster for the top of an email; a tall one is cut so the details stay in view. */
export const posterUrl = (eventId: string) => `${config.publicAppUrl}/api/public/poster/${eventId}.jpg`;

const markup = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
async function text(value: string, px: number, color: string, maxW: number) {
  const draw = (size: number) => sharp({ text: { text: `<span foreground="${color}">${markup(value)}</span>`, font: `Cairo Bold ${Math.max(12, Math.round(size))}`, fontfile: FONT, rgba: true, dpi: 72 } })
    .png().toBuffer({ resolveWithObject: true });
  const r = await draw(px);
  const fit = r.info.width > maxW ? await draw(px * (maxW / r.info.width) * 0.98) : r;
  return { input: fit.data, w: fit.info.width, h: fit.info.height };
}

export async function renderCard(x: CardText & { venue: string; color?: string | null; logo?: Buffer | null; photo?: Buffer | null; /** The photo is a designed poster: keep its middle. */ poster?: boolean }) {
  const bg = brandColor(x.color), ink = inkOn(bg), soft = mix(ink, bg, 0.72);
  // Tall posters get a narrower side, square and wide ones a wider one, so less of them is cut.
  const m = x.photo ? await sharp(x.photo).rotate().toBuffer({ resolveWithObject: true }).catch(() => null) : null;
  const PHOTO = m ? Math.round(Math.min(540, Math.max(440, (H * m.info.width) / m.info.height))) : 0;
  const photo = m ? await sharp(m.data).resize(PHOTO, H, { fit: 'cover', position: x.poster ? 'centre' : 'attention' }).flatten({ background: bg }).png().toBuffer().catch(() => null) : null;
  const room = (photo ? W - PHOTO : W) - PAD * 2;
  const layers: sharp.OverlayOptions[] = [];
  if (photo) layers.push({ input: photo, left: W - PHOTO, top: 0 });

  // The logo on a white tile, because it can be any colour, with the venue's name next to it.
  const LOGO = 88;
  const logo = x.logo ? await sharp(x.logo).resize(LOGO - 20, LOGO - 20, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).png().toBuffer().catch(() => null) : null;
  if (logo) {
    const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO}" height="${LOGO}"><rect width="${LOGO}" height="${LOGO}" rx="18" fill="#fff"/></svg>`);
    layers.push({ input: tile, left: PAD, top: PAD }, { input: logo, left: PAD + 10, top: PAD + 10 });
  }
  const nameLeft = logo ? PAD + LOGO + 24 : PAD;
  const name = await text(x.venue, 38, ink, room - (nameLeft - PAD));
  layers.push({ input: name.input, left: nameLeft, top: Math.round(PAD + LOGO / 2 - name.h / 2) });

  // From the bottom up, so the big line always sits in the same place.
  let y = H - PAD;
  if (x.small) {
    const s = await text(x.small, 46, ink, room);
    y -= s.h; layers.push({ input: s.input, left: PAD, top: y }); y -= 26;
  }
  const big = await text(x.big, 124, ink, room);
  y -= big.h; layers.push({ input: big.input, left: PAD, top: y }); y -= 30;
  const label = await text(x.label, 36, soft, room);
  layers.push({ input: label.input, left: PAD, top: y - label.h });

  return sharp({ create: { width: W, height: H, channels: 3, background: bg } }).composite(layers).jpeg({ quality: 88 }).toBuffer();
}

const kept = new Map<string, Buffer>();
/** The same card goes to many guests at once: draw it one time. */
async function once(key: string, make: () => Promise<Buffer>) {
  const have = kept.get(key);
  if (have) return have;
  const b = await make();
  if (kept.size >= 100) kept.delete(kept.keys().next().value!);
  kept.set(key, b);
  return b;
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Where a venue's Directions button goes. */
export async function mapLink(venue: string) {
  const [v] = await db.select().from(schema.venues).where(uuid.test(venue) ? eq(schema.venues.id, venue) : eq(schema.venues.slug, venue));
  if (!v) throw notFound('Venue not found');
  if (v.mapUrl && /^https:\/\//i.test(v.mapUrl)) return v.mapUrl;
  const q = v.mapLat != null && v.mapLng != null ? `${v.mapLat},${v.mapLng}` : [v.name, v.address || v.settings.where].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export default async function messageCards(app: FastifyInstance) {
  app.get<{ Querystring: { k?: string } }>('/public/card.jpg', async (req, reply) => {
    const [body, sig] = String(req.query.k ?? '').split('.');
    const want = sign(body ?? '');
    if (!sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw notFound('Picture not found');
    const [venueId, eventId, label, big, small] = JSON.parse(Buffer.from(body, 'base64url').toString()) as string[];
    const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, venueId));
    if (!v) throw notFound('Picture not found');
    const [e] = eventId ? await db.select({ poster: schema.events.posterUrl, color: schema.events.color }).from(schema.events).where(eq(schema.events.id, eventId)) : [];
    const photo = e?.poster || v.photoUrl, color = v.settings.color;
    const jpg = await once([body, v.name, v.logoUrl?.length, v.logoUrl?.slice(-40), photo, color].join('|'), async () =>
      renderCard({ label, big, small, venue: v.name, color, logo: await imageBytes(v.logoUrl), photo: await imageBytes(photo), poster: Boolean(e?.poster) }));
    return reply.header('Cache-Control', 'public, max-age=86400').type('image/jpeg').send(jpg);
  });

  app.get<{ Params: { id: string } }>('/public/poster/:id.jpg', async (req, reply) => {
    if (!uuid.test(req.params.id)) throw notFound('Picture not found');
    const [e] = await db.select({ poster: schema.events.posterUrl }).from(schema.events).where(eq(schema.events.id, req.params.id));
    const bytes = await imageBytes(e?.poster ?? null);
    if (!bytes) throw notFound('Picture not found');
    const jpg = await once(`poster|${e.poster}`, async () => {
      const m = await sharp(bytes).rotate().toBuffer({ resolveWithObject: true });
      return sharp(m.data).resize(1120, Math.round(Math.min(900, (1120 * m.info.height) / m.info.width)), { fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 84 }).toBuffer();
    });
    return reply.header('Cache-Control', 'public, max-age=3600').type('image/jpeg').send(jpg);
  });

  app.get<{ Params: { id: string } }>('/public/logo/:id.png', async (req, reply) => {
    if (!uuid.test(req.params.id)) throw notFound('Picture not found');
    const [v] = await db.select({ logo: schema.venues.logoUrl }).from(schema.venues).where(eq(schema.venues.id, req.params.id));
    const bytes = await imageBytes(v?.logo ?? null);
    if (!bytes) throw notFound('Picture not found');
    const png = await once(`logo|${v.logo!.length}|${v.logo!.slice(-60)}`, () => sharp(bytes).resize(480, 160, { fit: 'inside', withoutEnlargement: true }).png().toBuffer());
    return reply.header('Cache-Control', 'public, max-age=86400').type('image/png').send(png);
  });
}
