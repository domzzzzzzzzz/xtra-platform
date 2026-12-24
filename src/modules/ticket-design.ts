/**
 * The venue's own ticket picture: their image, with the guest's QR on a white
 * plate where the venue put it, and the guest's name and ticket type if they
 * want them. Positions are shares of the picture, so the editor in the browser
 * and this file place things the same way.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { DesignText, TicketDesign } from '../db/schema.js';
import { placeOf } from './ticketing-service.js';

/** Latin and Arabic in one file, also served to the editor so the preview matches. */
const FONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/brand/cairo-bold.ttf');
const WIDTH = 1080;

const share = z.number().min(0).max(1);
const textInput = z.object({ on: z.boolean(), x: share, y: share, size: z.number().min(0.02).max(0.15), color: z.string().regex(/^#[0-9a-f]{6}$/i) });
export const designInput = z.object({
  /** Only pictures uploaded here: the server opens the file itself. */
  image: z.string().regex(/^\/media\/[0-9a-f-]{36}$/, 'Upload a picture first'),
  /** Smaller than a fifth of the width is hard to scan at the door. */
  qr: z.object({ x: share, y: share, size: z.number().min(0.2).max(0.9) }),
  name: textInput, type: textInput,
});

const markup = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

async function textLayer(value: string, t: DesignText, w: number, h: number) {
  const draw = (px: number) => sharp({ text: { text: `<span foreground="${t.color}">${markup(value)}</span>`, font: `Cairo Bold ${Math.max(8, Math.round(px))}`, fontfile: FONT, rgba: true, dpi: 72 } })
    .png().toBuffer({ resolveWithObject: true });
  let r = await draw(t.size * w);
  // A long name gets smaller instead of running off the picture.
  if (r.info.width > w * 0.9) r = await draw(t.size * w * ((w * 0.9) / r.info.width));
  return place(r.data, r.info.width, r.info.height, t.x, t.y, w, h);
}

/** Centre at x,y, kept inside the picture. */
function place(input: Buffer, iw: number, ih: number, x: number, y: number, w: number, h: number) {
  const fit = (c: number, size: number, max: number) => Math.round(Math.max(0, Math.min(max - size, c - size / 2)));
  return { input, left: fit(x * w, iw, w), top: fit(y * h, ih, h) };
}

export async function renderDesign(d: TicketDesign, image: Buffer, t: { qr: string; name: string; type: string }) {
  const { data, info } = await sharp(image).rotate().resize({ width: WIDTH }).flatten({ background: '#ffffff' }).toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const plate = Math.round(Math.min(d.qr.size * w, h)), pad = Math.round(plate * 0.07), code = plate - pad * 2;
  const qr = await QRCode.toBuffer(t.qr, { margin: 0, width: code, errorCorrectionLevel: 'M' });
  const card = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${plate}" height="${plate}"><rect width="${plate}" height="${plate}" rx="${Math.round(plate * 0.06)}" fill="#fff"/></svg>`))
    .composite([{ input: await sharp(qr).resize(code, code, { kernel: 'nearest' }).png().toBuffer(), left: pad, top: pad }]).png().toBuffer();
  const layers = [place(card, plate, plate, d.qr.x, d.qr.y, w, h)];
  if (d.type.on && t.type) layers.push(await textLayer(t.type, d.type, w, h));
  if (d.name.on && t.name) layers.push(await textLayer(t.name, d.name, w, h));
  return sharp(data).composite(layers).jpeg({ quality: 88 }).toBuffer();
}

/** One ticket as the venue's picture, or null when the event has no design (or its picture is gone). */
export async function ticketCard(ticketId: string): Promise<Buffer | null> {
  const [t] = await db.select({ t: schema.tickets, d: schema.events.ticketDesign, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label }).from(schema.tickets)
    .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId)).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
    .leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId)).where(eq(schema.tickets.id, ticketId));
  if (!t?.d) return null;
  const [m] = await db.select({ bytes: schema.media.bytes }).from(schema.media).where(eq(schema.media.id, t.d.image.split('/').pop()!));
  if (!m) return null;
  // A picture that can't be drawn must never cost the guest their QR.
  return renderDesign(t.d, m.bytes, { qr: t.t.qrToken, name: `${t.t.firstName} ${t.t.lastName}`.trim(), type: placeOf(t.kind, t.zone, t.seat) })
    .catch((err) => { console.error('ticket design failed', err); return null; });
}
