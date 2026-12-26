/**
 * Answering a host's invitation inside WhatsApp: the same questions as event
 * invitations (rsvp-chat.ts), for a chair at the host's table. The rules are in
 * answerSeat, the same for the chat, the reply page and staff.
 */
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { RsvpChat } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { limit } from '../lib/rate.js';
import { normalizePhone } from '../lib/codes.js';
import { sendMessage } from '../integrations/notify.js';
import { samePhone } from './pass-access.js';
import { plusPhone } from './rsvp.js';
import { chatId, lastRef, latin, NO, YES, type Buttons, type ChatIn, type Do } from './rsvp-chat.js';
import { answerSeat, planOf, plusLimit, seatInvite, seatRef, sendSeat } from './table-guests.js';

type Person = typeof schema.reservationGuests.$inferSelect;
const G = schema.reservationGuests;
const chatSet = async (p: Person, c: RsvpChat) => { p.rsvpChat = { ...p.rsvpChat, ...c }; await db.update(G).set({ rsvpChat: p.rsvpChat }).where(eq(G.id, p.id)); };
const byRef = async (ref: string | null | undefined) => ref?.startsWith('seat:') ? (await db.select().from(G).where(and(eq(G.id, ref.slice(5)), isNotNull(G.inviteToken))))[0] : undefined;

/** Which invitation a message answers, and with what. Null when it is about something else. */
async function find(m: ChatIn, phone: string, text: string): Promise<{ p: Person; act: Do | null } | null> {
  const key = /^rsvp:([\w-]{16,64}):(yes|no|p1|p0)$/.exec(m.button?.payload ?? m.interactive?.button_reply?.id ?? '');
  if (key) {
    const [p] = await db.select().from(G).where(eq(G.inviteToken, key[1]));
    return p ? { p, act: key[2] as Do } : null;
  }
  const under = m.context?.id ? (await db.select({ ref: schema.messages.ref, kind: schema.messages.kind }).from(schema.messages).where(eq(schema.messages.providerId, m.context.id)).limit(1))[0] : undefined;
  if (m.type === 'button') {
    const p = under?.kind === 'invite_rsvp' ? await byRef(under.ref) : undefined;
    return p ? { p, act: /^not|can't|cannot/i.test(m.button?.text ?? '') ? 'no' : 'yes' } : null;
  }
  // A reply to someone else's message is for them.
  if ((m.type !== 'text' && m.type !== 'contacts') || (m.context?.id && !under)) return null;
  // Typed: only when the last thing we wrote to them was about this invitation.
  const p = await byRef(under?.ref ?? await lastRef(phone));
  if (!p || !samePhone(p.phone, phone)) return null;
  const step = p.rsvpChat?.step, fresh = Date.now() - new Date(p.rsvpChat?.at ?? 0).getTime() < 48 * 3600_000;
  if (step && fresh) return { p, act: step === 'plus' ? (YES.test(text) ? 'p1' : NO.test(text) ? 'p0' : null) : NO.test(text) ? 'p0' : null };
  return p.rsvp === 'pending' && (YES.test(text) || NO.test(text)) ? { p, act: NO.test(text) ? 'no' : 'yes' } : null;
}

export async function tableReply(m: ChatIn): Promise<{ ref: string; venueId: string } | null> {
  const phone = normalizePhone(m.from), text = latin(m.text?.body ?? '').trim();
  const hit = await find(m, phone, text);
  const x = hit && await seatInvite(hit.p.inviteToken!);
  if (!hit || !x) return null;
  const { p, act } = hit, { r, v, title } = x, first = p.name.split(' ')[0], mine = { ref: seatRef(p.id), venueId: v.id };
  try { limit(`rsvp-chat:${p.id}`, 40, 3600_000); } catch { return mine; }
  const say = (body: string, buttons?: Buttons) => sendMessage({ channel: 'whatsapp', to: phone, kind: 'rsvp_chat', body, venueId: v.id, guestId: p.guestId, ref: mine.ref, chat: buttons ? { buttons, footer: title.slice(0, 60) } : null });
  const id = (a: Do) => chatId(p.inviteToken!, a), stamp = () => new Date().toISOString();
  const yesNo = (no: string): Buttons => [{ id: id('p1'), title: 'Yes' }, { id: id('p0'), title: no }];
  const alone: Buttons = [{ id: id('p0'), title: 'No plus one' }];
  const room = async () => { const S = await planOf(db, r), h = r.hosting ?? { title, note: '', ask: true, plusMax: 1, host: false }; return { max: plusLimit(S, p, h), have: S.people.filter((q) => q.plusOf === p.id) }; };

  await chatSet(p, { in: stamp() });
  try {
    if (act === 'no') {
      const had = p.rsvp === 'yes';
      await answerSeat(p.id, { answer: 'no' });
      await chatSet(p, { step: null });
      await say(`Thank you for letting us know, ${first}. We are sorry to miss you.${had ? '\n\nYour pass no longer works.' : ''}`, [{ id: id('yes'), title: 'I can make it' }]);
    } else if (act && (act === 'yes' || p.rsvp !== 'yes')) {
      // Tapped Attending again: their pass once more.
      if (p.rsvp === 'yes' && p.rsvpDoneAt) { await sendSeat(p, r, v); return mine; }
      const now = await answerSeat(p.id, { answer: 'yes' });
      if (!now.rsvpDoneAt) { await chatSet(p, { step: 'plus', at: stamp(), tries: 0 }); await say(`You're all set, ${first}! Your place is confirmed.\n\nDo you have a plus one?`, yesNo('No')); }
    } else if (act === 'p1') {
      const { max, have } = await room();
      if (have.length >= max) await say(max ? `You can bring up to ${max}, and they already have their passes.` : 'There are no more places at these tables. You can still come on your own.', p.rsvpDoneAt ? undefined : alone);
      else { await chatSet(p, { step: 'number', at: stamp(), tries: 0 }); await say('Please send your guest\'s WhatsApp number, for example 010 1234 5678. You can also share their contact here.'); }
    } else if (act === 'p0') {
      const was = p.rsvpDoneAt;
      await answerSeat(p.id, { answer: 'yes', plus: (await room()).have.map((q) => ({ id: q.id })) });
      await chatSet(p, { step: null });
      if (was) await say('All set. Your pass is above.');
    } else {
      const card = m.contacts?.[0], shared = card?.phones?.[0]?.wa_id ? `+${card.phones[0].wa_id}` : card?.phones?.[0]?.phone;
      const raw = shared ?? /[+\d][\d\s().-]{6,}\d/.exec(text)?.[0];
      let to = '', why = 'I could not read a number there';
      if (raw) try { to = plusPhone(raw, p.phone); } catch (err) { if (!(err instanceof AppError)) throw err; why = err.message.replace(/\.$/, ''); }
      if (!to) {
        const tries = (p.rsvpChat?.tries ?? 0) + 1;
        // A question for the venue: staff see it in Messages, and we stop asking.
        if (tries > 3) return null;
        await chatSet(p, { tries });
        if (p.rsvpChat?.step === 'plus') await say('Please tap Yes or No, so we can send your pass.', yesNo('No'));
        else await say(`${why}. Please send your guest's WhatsApp number, for example 010 1234 5678.`, p.rsvpDoneAt ? undefined : alone);
        return mine;
      }
      const name = card?.name?.formatted_name?.trim().slice(0, 80) || undefined, { max, have } = await room(), more = have.length + 1 < max;
      try {
        await answerSeat(p.id, { answer: 'yes', plus: [...have.map((q) => ({ id: q.id })), { phone: to, name }], hold: more });
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        const again = err.code.startsWith('phone_');
        await chatSet(p, { step: again ? 'number' : 'plus', at: stamp() });
        await say(again ? `${err.message}. Please send another number, or continue without a plus one.` : err.message, p.rsvpDoneAt ? undefined : alone);
        return mine;
      }
      const who = name ? `*${name}*` : 'Your guest';
      if (more) { await chatSet(p, { step: 'plus', at: stamp(), tries: 0 }); await say(`${who} is added. Are you bringing anyone else?`, yesNo('No, that\'s all')); }
      else { await chatSet(p, { step: null, tries: 0 }); await say(`${who} gets their own pass on ${to}.`); }
    }
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    await chatSet(p, { step: null });
    await say(`${err.message}${/[.!?]$/.test(err.message) ? '' : '.'}`);
  }
  return mine;
}
