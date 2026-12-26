/**
 * Messages and the WhatsApp inbox.
 *
 * - /webhooks/whatsapp: Meta calls it with delivery receipts (sent, delivered,
 *   read, failed) and with messages guests send to the business number.
 *   Each call is signed with the app secret (X-Hub-Signature-256).
 * - A guest's reply goes to the venue that last wrote to that number.
 * - Staff can answer free text while the chat is open (24 hours after the
 *   guest's last message, Meta's rule). After that only templates go out.
 * - Our number is shared with the xtratickets website's system. Guests only that
 *   system knows belong to no venue: only XTRA admins see those chats, and the
 *   messages are still passed on to it.
 * - "STOP" from a guest turns off WhatsApp offers for them.
 */
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, ilike, isNull, ne, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { MessagePayload } from '../db/schema.js';
import { config } from '../config.js';
import { parse, superAdmin, venueAccess } from '../lib/http.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/codes.js';
import { openMedia, resend, sendMessage } from '../integrations/notify.js';
import { chatReply, type ChatIn } from './rsvp-chat.js';
import { tableReply } from './table-guests-chat.js';
import { passOn, waReplies } from './wa-replies.js';

const WINDOW_MS = 24 * 3600_000;
const RANK: Record<string, number> = { logged: 0, sent: 1, delivered: 2, read: 3 };

type Status = { id: string; status: string; timestamp?: string; errors?: { title?: string; message?: string; error_data?: { details?: string } }[] };
type File = { id: string; mime_type?: string; caption?: string; filename?: string; voice?: boolean };
type Inbound = Omit<ChatIn, 'interactive'> & { timestamp?: string; interactive?: { button_reply?: { id?: string; title: string }; list_reply?: { title: string } }; image?: File; video?: File; audio?: File; document?: File; sticker?: File; reaction?: { emoji?: string }; location?: { name?: string; address?: string } };

/** Readable text for any kind of incoming WhatsApp message. */
function inboundText(m: Inbound) {
  switch (m.type) {
    case 'text': return m.text?.body ?? '';
    case 'button': return m.button?.text ?? '';
    case 'interactive': return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '';
    case 'image': return `[Photo]${m.image?.caption ? ` ${m.image.caption}` : ''}`;
    case 'video': return `[Video]${m.video?.caption ? ` ${m.video.caption}` : ''}`;
    case 'audio': return m.audio?.voice ? '[Voice message]' : '[Audio]';
    case 'document': return `[File] ${m.document?.caption ?? m.document?.filename ?? ''}`.trim();
    case 'reaction': return m.reaction?.emoji ? `Reacted ${m.reaction.emoji}` : 'Removed a reaction';
    case 'contacts': return `[Contact] ${m.contacts?.map((c) => [c.name?.formatted_name, c.phones?.[0]?.phone].filter(Boolean).join(' ')).join(', ') ?? ''}`.trim();
    case 'location': return `[Location] ${[m.location?.name, m.location?.address].filter(Boolean).join(', ')}`.trim();
    default: return `[${m.type[0].toUpperCase()}${m.type.slice(1)}]`;
  }
}

/** The photo, voice note or file on a message. Meta keeps it; we keep its id and fetch it when staff open the chat. */
function inboundFile(m: Inbound) {
  const type = (['image', 'video', 'audio', 'document', 'sticker'] as const).find((t) => t === m.type);
  const f = type && m[type];
  return type && f?.id ? { id: f.id, type, mime: f.mime_type, name: f.filename, caption: f.caption } : null;
}

/** Returns whether the message was one of ours. */
export async function applyStatus(s: Status) {
  const [msg] = await db.select().from(schema.messages).where(eq(schema.messages.providerId, s.id)).limit(1);
  if (!msg) return false;
  const at = s.timestamp ? new Date(+s.timestamp * 1000) : new Date();
  if (s.status === 'failed') {
    const e = s.errors?.[0];
    await db.update(schema.messages).set({ status: 'failed', error: [e?.title, e?.error_data?.details ?? e?.message].filter(Boolean).join(': ') || 'Failed' }).where(eq(schema.messages.id, msg.id));
    return true;
  }
  if ((RANK[s.status] ?? -1) <= (RANK[msg.status] ?? -1)) return true;
  await db.update(schema.messages).set({
    status: s.status,
    ...(s.status === 'delivered' || s.status === 'read' ? { deliveredAt: msg.deliveredAt ?? at } : {}),
    ...(s.status === 'read' ? { readAt: at } : {}),
  }).where(eq(schema.messages.id, msg.id));
  return true;
}

/**
 * Keeps an incoming message and answers it when it is about an invitation.
 * Returns whether it was: those are not passed on to another system.
 */
export async function applyInbound(m: Inbound, name?: string, shared = false) {
  const phone = normalizePhone(m.from);
  const [dupe] = await db.select({ ref: schema.messages.ref }).from(schema.messages).where(eq(schema.messages.providerId, m.id)).limit(1);
  // Meta calls again when it got no answer in time.
  if (dupe) return Boolean(dupe.ref);
  const [last] = await db.select({ venueId: schema.messages.venueId }).from(schema.messages)
    .where(and(eq(schema.messages.to, phone), eq(schema.messages.channel, 'whatsapp'), sql`${schema.messages.venueId} is not null`))
    .orderBy(desc(schema.messages.createdAt)).limit(1);
  const [guest] = await db.select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.phone, phone));
  const body = inboundText(m), media = inboundFile(m);
  const [row] = await db.insert(schema.messages).values({
    venueId: last?.venueId ?? null, guestId: guest?.id ?? null, channel: 'whatsapp', to: phone, kind: 'inbound',
    subject: name ?? null, body, status: 'received', providerId: m.id, direction: 'in', payload: media ? { media } : null,
    createdAt: m.timestamp ? new Date(+m.timestamp * 1000) : new Date(),
  }).returning({ id: schema.messages.id });
  // The number is shared and no venue of ours ever wrote to them: the other system answers.
  if (shared && !last) return false;
  if (guest && /^\s*(stop|unsubscribe|الغاء|إلغاء)\s*$/i.test(body)) {
    await db.update(schema.guests).set({ whatsappOptIn: false }).where(eq(schema.guests.id, guest.id));
    return false;
  }
  // Invitations to a table first: they only take what is about them.
  const rsvp = await tableReply(m).then(async (t) => t ?? await chatReply(m)).catch((err) => { console.error('invitation reply failed', err); return null; });
  if (!rsvp) return false;
  // Answered already, so it does not count as unread for staff.
  await db.update(schema.messages).set({ ref: 'orderId' in rsvp ? `order:${rsvp.orderId}` : rsvp.ref, venueId: rsvp.venueId, seenAt: new Date() }).where(eq(schema.messages.id, row.id));
  return true;
}

/** Meta's webhook. Outside /api, like the Paymob one. */
export async function whatsappWebhook(app: FastifyInstance) {
  // The signature is over the exact bytes, so keep the raw body.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get<{ Querystring: Record<string, string> }>('/webhooks/whatsapp', async (req, reply) => {
    const q = req.query;
    if (q['hub.mode'] === 'subscribe' && config.whatsapp.verifyToken && q['hub.verify_token'] === config.whatsapp.verifyToken) {
      return reply.type('text/plain').send(q['hub.challenge'] ?? '');
    }
    return reply.code(403).send('Forbidden');
  });

  /** Reads one call from Meta. False = something in it belongs to another system and could not be passed on. */
  const take = async (raw: Buffer, headers: Record<string, unknown>) => {
    const data = JSON.parse(raw.toString('utf8')) as { entry?: { changes?: { value?: { metadata?: { phone_number_id?: string }; statuses?: Status[]; messages?: Inbound[]; contacts?: { wa_id: string; profile?: { name?: string } }[] } }[] }[] };
    const w = await waReplies();
    let theirs = false;
    for (const c of (data.entry ?? []).flatMap((e) => e.changes ?? [])) {
      const v = c.value ?? {};
      // The WhatsApp account also holds other numbers; only take events for ours.
      if (v.metadata?.phone_number_id !== config.whatsapp.phoneNumberId) { theirs = true; continue; }
      if (!v.statuses?.length && !v.messages?.length) theirs = true;
      for (const s of v.statuses ?? []) if (!(await applyStatus(s))) theirs = true;
      for (const m of v.messages ?? []) if (!(await applyInbound(m, v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name, Boolean(w?.forwardTo)))) theirs = true;
    }
    return !theirs || !w?.forwardTo || passOn(w.forwardTo, raw, headers);
  };
  const signed = (raw: Buffer, headers: Record<string, unknown>) => {
    const sig = String(headers['x-hub-signature-256'] ?? '');
    return same(sig, 'sha256=' + crypto.createHmac('sha256', config.whatsapp.appSecret).update(raw).digest('hex'));
  };

  app.post('/webhooks/whatsapp', async (req, reply) => {
    const raw = req.body as Buffer;
    if (!config.whatsapp.appSecret) return reply.code(503).send({ error: 'not_configured' });
    if (!signed(raw, req.headers)) return reply.code(401).send({ error: 'bad_signature' });
    return (await take(raw, req.headers)) ? { ok: true } : reply.code(502).send({ error: 'try_again' });
  });

  /*
   * The address set for our own number (XTRA admin, WhatsApp replies). Its end is a secret only Meta
   * was given, so calls are trusted without the app secret, and checked with it too when we have it.
   */
  const keyed = async (key: string) => { const w = await waReplies(); return w && same(key, w.key) ? w : null; };
  app.get<{ Params: { key: string }; Querystring: Record<string, string> }>('/webhooks/whatsapp/:key', async (req, reply) => {
    const w = await keyed(req.params.key), q = req.query;
    if (w && q['hub.mode'] === 'subscribe' && same(q['hub.verify_token'] ?? '', w.verify)) return reply.type('text/plain').send(q['hub.challenge'] ?? '');
    return reply.code(403).send('Forbidden');
  });
  app.post<{ Params: { key: string } }>('/webhooks/whatsapp/:key', async (req, reply) => {
    const raw = req.body as Buffer;
    if (!(await keyed(req.params.key))) return reply.code(404).send({ error: 'not_found' });
    if (config.whatsapp.appSecret && !signed(raw, req.headers)) return reply.code(401).send({ error: 'bad_signature' });
    return (await take(raw, req.headers)) ? { ok: true } : reply.code(502).send({ error: 'try_again' });
  });
}

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const phoneParam = z.string().regex(/^\+\d{8,15}$/);

export default async function inbox(app: FastifyInstance) {
  type P = { venueId: string };

  /* Every message the venue sent or got, newest first. */
  app.get<{ Params: P; Querystring: { q?: string; status?: string; channel?: string; before?: string } }>('/venues/:venueId/messages', async (req) => {
    await venueAccess(req, req.params.venueId, []);
    const m = schema.messages, q = req.query;
    const conds = [eq(m.venueId, req.params.venueId)];
    if (q.channel === 'whatsapp' || q.channel === 'email') conds.push(eq(m.channel, q.channel));
    if (q.status === 'failed') conds.push(eq(m.status, 'failed'));
    if (q.status === 'in') conds.push(eq(m.direction, 'in'));
    if (q.q) conds.push(or(ilike(m.to, `%${q.q}%`), ilike(m.body, `%${q.q}%`), ilike(schema.guests.firstName, `%${q.q}%`))!);
    if (q.before) conds.push(sql`${m.createdAt} < ${new Date(q.before)}`);
    const rows = await db.select({
      id: m.id, channel: m.channel, to: m.to, kind: m.kind, subject: m.subject, body: m.body, status: m.status, error: m.error,
      direction: m.direction, createdAt: m.createdAt, deliveredAt: m.deliveredAt, readAt: m.readAt,
      guest: sql<string | null>`nullif(trim(${schema.guests.firstName} || ' ' || ${schema.guests.lastName}), '')`,
    }).from(m).leftJoin(schema.guests, eq(schema.guests.id, m.guestId)).where(and(...conds)).orderBy(desc(m.createdAt)).limit(100);
    return rows;
  });

  app.post<{ Params: P & { id: string } }>('/venues/:venueId/messages/:id/resend', async (req) => {
    await venueAccess(req, req.params.venueId, []);
    const [old] = await db.select({ venueId: schema.messages.venueId, direction: schema.messages.direction }).from(schema.messages).where(eq(schema.messages.id, req.params.id));
    if (!old || old.venueId !== req.params.venueId) throw notFound('Message not found');
    if (old.direction !== 'out') throw badRequest('Only messages we sent can be sent again');
    const row = await resend(req.params.id);
    return { id: row!.id, status: row!.status, error: row!.error };
  });

  /*
   * WhatsApp chats, one per phone number. The same four routes exist twice: for one venue, and for
   * everything on our number (XTRA admins), where guests of the xtratickets website show up too.
   */
  type Scope = { venueId: string | null; userId: string };
  const chats = (base: string, scope: (req: FastifyRequest) => Promise<Scope>) => {
    const m = schema.messages;
    // Login codes are nobody's business but the guest's.
    const mine = (s: Scope) => and(eq(m.channel, 'whatsapp'), ne(m.kind, 'otp'), s.venueId ? eq(m.venueId, s.venueId) : undefined);

    app.get<{ Querystring: { q?: string; show?: string; limit?: string } }>(base, async (req) => {
      const s = await scope(req);
      const { q, show, limit } = parse(z.object({ q: z.string().trim().max(80).default(''), show: z.enum(['all', 'unread', 'open']).default('all'), limit: z.coerce.number().int().min(1).max(1000).default(100) }), req.query);
      const conds = [sql`true`];
      if (show === 'unread') conds.push(sql`c.unread > 0`);
      if (show === 'open') conds.push(sql`c.last_in > ${new Date(Date.now() - WINDOW_MS)}`);
      if (q) {
        const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
        // 0100 123 and +20 100 123 are the same number.
        const digits = /^[\d\s()+-]+$/.test(q) ? q.replace(/\D/g, '').replace(/^0+/, '') : '';
        conds.push(sql`(trim(g.first_name || ' ' || g.last_name) ilike ${like} or p.subject ilike ${like}${digits ? sql` or c.phone like ${`%${digits}%`}` : sql``})`);
      }
      const r = await db.execute(sql`
        with x as (select ${m.to} as phone, ${m.id}, ${m.body}, ${m.kind}, ${m.status}, ${m.direction}, ${m.subject}, ${m.seenAt}, ${m.venueId}, ${m.createdAt} from ${m} where ${mine(s)}),
          c as (select phone, max(created_at) filter (where direction = 'in') as last_in, count(*) filter (where direction = 'in' and seen_at is null) as unread from x group by phone),
          l as (select distinct on (phone) * from x order by phone, created_at desc, id),
          p as (select distinct on (phone) phone, subject from x where direction = 'in' and subject is not null order by phone, created_at desc),
          w as (select distinct on (phone) phone, venue_id from x where venue_id is not null order by phone, created_at desc)
        select c.*, l.body, l.kind, l.status, l.direction, l.created_at as last_at, p.subject as profile, v.name as venue,
          nullif(trim(g.first_name || ' ' || g.last_name), '') as name, g.id as guest_id
        from c join l using (phone) left join p using (phone) left join w using (phone)
          left join venues v on v.id = w.venue_id left join guests g on g.phone = c.phone
        where ${sql.join(conds, sql` and `)}
        order by l.created_at desc limit ${limit}`);
      return r.rows.map((x) => ({
        phone: x.phone, name: x.name ?? x.profile ?? null, guestId: x.guest_id ?? null, lastAt: x.last_at, lastBody: String(x.body).slice(0, 160), lastKind: x.kind, lastStatus: x.status,
        lastFromGuest: x.direction === 'in', unread: Number(x.unread), open: x.last_in ? Date.now() - new Date(x.last_in as string).getTime() < WINDOW_MS : false,
        ...(s.venueId ? {} : { venue: x.venue ?? null }),
      }));
    });

    /** Chats with something new in them, for the badge. */
    app.get(`${base}/unread`, async (req) => {
      const s = await scope(req);
      const [n] = await db.select({ chats: sql<number>`count(distinct ${m.to})::int` }).from(m).where(and(mine(s), eq(m.direction, 'in'), isNull(m.seenAt)));
      return n;
    });

    app.get<{ Params: { phone: string } }>(`${base}/:phone`, async (req) => {
      const s = await scope(req);
      const phone = parse(phoneParam, req.params.phone);
      const where = and(mine(s), eq(m.to, phone));
      const rows = await db.select({ id: m.id, body: m.body, kind: m.kind, direction: m.direction, status: m.status, error: m.error, createdAt: m.createdAt, readAt: m.readAt, deliveredAt: m.deliveredAt,
        subject: m.subject, sentBy: schema.users.name, payload: m.payload, venue: schema.venues.name })
        .from(m).leftJoin(schema.users, eq(schema.users.id, m.sentBy)).leftJoin(schema.venues, eq(schema.venues.id, m.venueId)).where(where).orderBy(desc(m.createdAt)).limit(200);
      const [lastIn] = await db.select({ at: m.createdAt }).from(m).where(and(where, eq(m.direction, 'in'))).orderBy(desc(m.createdAt)).limit(1);
      await db.update(m).set({ seenAt: new Date() }).where(and(where, eq(m.direction, 'in'), isNull(m.seenAt)));
      const [g] = await db.select().from(schema.guests).where(eq(schema.guests.phone, phone));
      return {
        phone, guest: g ? { id: g.id, name: `${g.firstName} ${g.lastName}`.trim(), email: g.email } : null,
        profile: rows.find((x) => x.direction === 'in' && x.subject)?.subject ?? null,
        ...(s.venueId ? {} : { venue: rows.find((x) => x.venue)?.venue ?? null }),
        open: lastIn ? Date.now() - lastIn.at.getTime() < WINDOW_MS : false,
        closesAt: lastIn ? new Date(lastIn.at.getTime() + WINDOW_MS) : null,
        messages: rows.reverse().map(({ payload, subject, venue, ...x }) => {
          const f = payload?.media;
          return { ...x, media: f ? { type: f.type, name: f.name ?? null, caption: f.caption ?? null } : null };
        }),
      };
    });

    app.get<{ Params: { id: string } }>(`${base}/media/:id`, async (req, reply) => {
      const s = await scope(req);
      const id = parse(z.string().uuid(), req.params.id);
      const [row] = await db.select({ payload: m.payload }).from(m).where(and(mine(s), eq(m.id, id)));
      if (!row?.payload?.media) throw notFound('File not found');
      return sendFile(reply, row.payload.media);
    });

    app.post<{ Params: { phone: string } }>(`${base}/:phone`, async (req) => {
      const s = await scope(req);
      const phone = parse(phoneParam, req.params.phone);
      const { text } = parse(z.object({ text: z.string().trim().min(1).max(4000) }), req.body);
      const where = and(mine(s), eq(m.to, phone));
      const [lastIn] = await db.select({ at: m.createdAt, guestId: m.guestId }).from(m).where(and(where, eq(m.direction, 'in'))).orderBy(desc(m.createdAt)).limit(1);
      if (!lastIn || Date.now() - lastIn.at.getTime() >= WINDOW_MS) {
        throw conflict('This chat is closed. WhatsApp only allows replies within 24 hours of the guest\'s last message.', 'window_closed');
      }
      // From the whole number's view, the reply stays with the venue the guest last talked to.
      const [last] = s.venueId ? [] : await db.select({ venueId: m.venueId }).from(m).where(and(where, sql`${m.venueId} is not null`)).orderBy(desc(m.createdAt)).limit(1);
      const row = await sendMessage({ channel: 'whatsapp', to: phone, kind: 'reply', body: text, venueId: s.venueId ?? last?.venueId ?? null, guestId: lastIn.guestId, sentBy: s.userId });
      const [u] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, s.userId));
      return { id: row.id, body: row.body, kind: row.kind, direction: 'out', status: row.status, error: row.error, createdAt: row.createdAt, sentBy: u?.name ?? null, media: null };
    });
  };

  chats('/venues/:venueId/inbox', async (req) => {
    const { venueId } = req.params as P;
    return { venueId, userId: (await venueAccess(req, venueId, [])).user.sub };
  });
  chats('/admin/inbox', async (req) => ({ venueId: null, userId: (await superAdmin(req)).sub }));
}

/** Passes a guest's file on from Meta. Only kinds a browser shows safely keep their type; the rest download. */
async function sendFile(reply: FastifyReply, f: NonNullable<MessagePayload['media']>) {
  const file = await openMedia(f.id).catch(() => null);
  if (!file?.body) throw new AppError(404, 'media_gone', 'This file is no longer available on WhatsApp.');
  const mime = (file.type || f.mime || '').split(';')[0].trim().toLowerCase();
  const safe = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|3gpp))$/.test(mime);
  return reply.header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=86400')
    .header('Content-Disposition', safe ? 'inline' : 'attachment')
    .type(safe ? mime : 'application/octet-stream').send(Readable.fromWeb(file.body as import('node:stream/web').ReadableStream));
}

/** Turns off offer emails from the link in a marketing email. */
export async function unsubscribePage(app: FastifyInstance) {
  app.get<{ Querystring: { g?: string; s?: string } }>('/unsubscribe', async (req, reply) => {
    const { unsubscribeSig } = await import('./guest-messages.js');
    const g = req.query.g ?? '', s = req.query.s ?? '';
    let ok = false;
    if (z.string().uuid().safeParse(g).success && s.length === 22 && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(unsubscribeSig(g)))) {
      await db.update(schema.guests).set({ emailOptIn: false }).where(eq(schema.guests.id, g));
      ok = true;
    }
    const msg = ok ? ['You are unsubscribed.', 'You will not get offer emails from us any more. Booking and ticket emails still come, so you never miss a confirmation.']
      : ['This link does not work.', 'It may be broken or old. Reply to any of our emails and we will take you off the list.'];
    return reply.type('text/html').header('Cache-Control', 'no-store').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe · XTRA</title>
<style>:root{color-scheme:light dark;--bg:light-dark(#f3f4f8,#0c0e26);--card:light-dark(#fff,#151842);--ink:light-dark(#12153f,#eef1ff);--mute:light-dark(#5b6280,#9aa2cc)}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px;box-sizing:border-box}
main{background:var(--card);max-width:440px;padding:32px 28px;border-radius:16px}h1{margin:0 0 8px;font-size:24px;letter-spacing:-.02em}p{margin:0;color:var(--mute)}</style></head>
<body><div><main><h1>${msg[0]}</h1><p>${msg[1]}</p></main><footer style="display:flex;align-items:center;justify-content:center;gap:6px;font-size:11px;color:#8a8a93;opacity:.85;margin-top:18px">Powered by <img src="/web/brand/xtra-gray.png" alt="XTRA" width="45" height="10" style="height:10px;width:auto"></footer></div></body></html>`);
  });
}
