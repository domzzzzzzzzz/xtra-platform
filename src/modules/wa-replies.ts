/**
 * Connecting our WhatsApp number's replies to this system.
 *
 * Meta sends everything that happens on a number to one address. Ours may
 * already go to another system (other brands share the Meta app), so:
 * - only the number's own address is set, never the app's or the account's;
 * - the address that got the events before is kept, and everything that is not
 *   an answer to us is passed on to it, byte for byte and with Meta's own
 *   signature, so that system goes on as before;
 * - it can be undone from the same screen.
 */
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { WaReplies } from '../db/schema.js';
import { config } from '../config.js';
import { badRequest } from '../lib/errors.js';
import { superAdmin } from '../lib/http.js';
import { getNumberWebhook, setNumberWebhook, whatsappReady } from '../integrations/notify.js';
import { getPlatformSettings } from './admin.js';
import { waOn } from './waitlist.js';

export const waReplies = async () => (await getPlatformSettings()).waReplies;
const save = (w: WaReplies | null) => db.update(schema.platformSettings).set({ waReplies: w }).where(eq(schema.platformSettings.id, 1));

/** Can invitations be answered inside the chat? Replies must reach us, and Meta must have approved the message with the reply buttons. */
export const chatReady = async () => Boolean((await waReplies())?.connectedAt) && (!config.whatsapp.token || waOn('xtra_rsvp_chat'));

const hookUrl = (key: string) => `${config.publicAppUrl}/webhooks/whatsapp/${key}`;
const isOurs = (u: string | null) => Boolean(u?.startsWith(`${config.publicAppUrl}/webhooks/whatsapp`));

/** How passing on went last time, for the admin screen. */
let lastRelay: { ok: boolean; at: string; note: string } | null = null;

/** Hands the untouched call to the system that got it before. False = it did not take it, so Meta should try again. */
export async function passOn(url: string, raw: Buffer, headers: Record<string, unknown>) {
  const sig = (h: string) => (typeof headers[h] === 'string' ? { [h]: headers[h] as string } : {});
  try {
    const r = await fetch(url, { method: 'POST', body: new Uint8Array(raw), redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', ...sig('user-agent'), ...sig('x-hub-signature-256'), ...sig('x-hub-signature') } });
    lastRelay = { ok: r.ok, at: new Date().toISOString(), note: String(r.status) };
    // Only trouble on their side is worth another try. A refusal would be refused again.
    return r.status < 500 && r.status !== 429;
  } catch (e) {
    lastRelay = { ok: false, at: new Date().toISOString(), note: (e as Error).name === 'TimeoutError' ? 'no answer' : 'not reachable' };
    return false;
  }
}

async function state() {
  const w = await waReplies();
  const [last] = await db.select({ at: schema.messages.createdAt }).from(schema.messages).where(eq(schema.messages.direction, 'in')).orderBy(desc(schema.messages.createdAt)).limit(1);
  const base = { ready: whatsappReady(), connected: Boolean(w?.connectedAt), connectedAt: w?.connectedAt ?? null, forwardTo: w?.forwardTo ?? null, relay: lastRelay, lastReplyAt: last?.at ?? null, template: !config.whatsapp.token || waOn('xtra_rsvp_chat') };
  if (!base.ready) return { ...base, number: null, name: null, now: null, ownAddress: false, error: null };
  try {
    const n = await getNumberWebhook();
    const now = n.own ?? n.shared;
    // Someone else may have moved the number since: say what Meta says, not what we remember.
    return { ...base, connected: base.connected && isOurs(n.own), number: n.number ?? null, name: n.name ?? null, now, ownAddress: Boolean(n.own) && !isOurs(n.own), error: null };
  } catch (e) { return { ...base, number: null, name: null, now: null, ownAddress: false, error: (e as Error).message }; }
}

export default async function waRepliesRoutes(app: FastifyInstance) {
  app.get('/admin/whatsapp-replies', async (req) => { await superAdmin(req); return state(); });

  app.post('/admin/whatsapp-replies', async (req) => {
    await superAdmin(req);
    if (!whatsappReady()) throw badRequest('WhatsApp is not set up');
    const old = await waReplies();
    try {
      const n = await getNumberWebhook();
      const before = isOurs(n.own) ? old?.forwardTo ?? n.shared : n.own ?? n.shared;
      const w: WaReplies = { key: crypto.randomBytes(24).toString('base64url'), verify: crypto.randomBytes(18).toString('base64url'), forwardTo: isOurs(before) ? null : before, connectedAt: null };
      // Meta calls the address while we wait, so the new key has to be known first.
      await save({ ...w, connectedAt: old?.connectedAt ?? null });
      await setNumberWebhook({ url: hookUrl(w.key), verify: w.verify });
      await save({ ...w, connectedAt: new Date().toISOString() });
    } catch (e) {
      await save(old);
      throw badRequest((e as Error).message);
    }
    return state();
  });

  /** Back to how it was: the number has no address of its own, so the account's gets everything again. */
  app.delete('/admin/whatsapp-replies', async (req) => {
    await superAdmin(req);
    try { await setNumberWebhook(null); } catch (e) { throw badRequest((e as Error).message); }
    // The key stays valid: calls Meta already queued for it still arrive and are passed on.
    const w = await waReplies();
    if (w) await save({ ...w, connectedAt: null });
    return state();
  });
}
