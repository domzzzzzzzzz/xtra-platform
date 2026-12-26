/**
 * Answering an invitation inside WhatsApp.
 *
 * Invitation with two buttons, then "Do you have a plus one?" Yes / No, then
 * the +1's number (typed, or a shared contact), then the passes: the guest's
 * in this chat, the +1's on their own number. Each button carries the
 * invitation's own token, so an answer always lands on the right invitation.
 *
 * The rules (places, limits, who is already invited) are in answerInvite, the
 * same for the chat, the reply page and staff.
 */
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { MessagePayload, RsvpChat } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { limit } from '../lib/rate.js';
import { normalizePhone } from '../lib/codes.js';
import { sendMessage } from '../integrations/notify.js';
import { answerInvite, plusLimit, numberFree, plusPhone, settingsOf, ticketsOf, whenOf } from './rsvp.js';
import { chatWords, type ChatWord } from './rsvp-words.js';
import { sendTickets } from './ticketing-service.js';

export type ChatIn = {
  from: string; id: string; type: string; context?: { id?: string };
  text?: { body: string }; button?: { text: string; payload?: string }; interactive?: { button_reply?: { id?: string; title: string } };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string; wa_id?: string }[] }[];
};
export type Do = 'yes' | 'no' | 'p1' | 'p0';
type Order = typeof schema.ticketOrders.$inferSelect;
export type Buttons = NonNullable<MessagePayload['chat']>['buttons'];

export const chatId = (token: string, a: Do) => `rsvp:${token}:${a}`;
const HOURS = 3600_000;
export const YES = /^(yes|yeah|yep|sure|ok|okay|attending|i(?:'| a)?m (?:coming|attending)|aywa|ah|اه|أه|آه|ايوه|أيوه|ايوة|أيوة|نعم)[\s.!]*$/i;
export const NO = /^(no|nope|no thanks|not attending|not coming|can(?:'|no)?t (?:come|make it)|just me|alone|la|la2|لا|لأ)[\s.!]*$/i;
export const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

const orderBy = async (where: ReturnType<typeof eq>) => (await db.select().from(schema.ticketOrders).where(where).limit(1))[0] as Order | undefined;
const chatSet = async (o: Order, c: RsvpChat) => { o.rsvpChat = { ...o.rsvpChat, ...c }; await db.update(schema.ticketOrders).set({ rsvpChat: o.rsvpChat }).where(eq(schema.ticketOrders.id, o.id)); };

/** Which invitation a tapped button is about: its token, or the message it sits under. */
async function tapped(m: ChatIn): Promise<{ o: Order; act: Do } | null> {
  const key = /^rsvp:([\w-]{16,64}):(yes|no|p1|p0)$/.exec(m.button?.payload ?? m.interactive?.button_reply?.id ?? '');
  if (key) {
    const o = await orderBy(eq(schema.ticketOrders.inviteToken, key[1]));
    return o ? { o, act: key[2] as Do } : null;
  }
  if (m.type !== 'button' || !m.context?.id) return null;
  const [msg] = await db.select({ ref: schema.messages.ref, kind: schema.messages.kind }).from(schema.messages).where(eq(schema.messages.providerId, m.context.id)).limit(1);
  if (msg?.kind !== 'invite_rsvp' || !msg.ref?.startsWith('order:')) return null;
  const o = await orderBy(eq(schema.ticketOrders.id, msg.ref.slice(6)));
  return o ? { o, act: /^not|can't|cannot/i.test(m.button?.text ?? '') ? 'no' : 'yes' } : null;
}

/** The last thing we wrote to this number, so a loose "yes" is only taken as an answer to us when it is one. */
export async function lastRef(phone: string) {
  const [r] = await db.select({ ref: schema.messages.ref }).from(schema.messages)
    .where(and(eq(schema.messages.to, phone), eq(schema.messages.channel, 'whatsapp'), eq(schema.messages.direction, 'out'))).orderBy(desc(schema.messages.createdAt)).limit(1);
  return r?.ref ?? null;
}

/**
 * Handles one incoming message if it is an answer to an invitation. Gives back
 * the invitation it belonged to, or null when the message is not for us.
 */
export async function chatReply(m: ChatIn): Promise<{ orderId: string; venueId: string } | null> {
  const phone = normalizePhone(m.from);
  const tap = await tapped(m);
  const waiting = () => db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.buyerPhone, phone), isNotNull(schema.ticketOrders.rsvpChat))).orderBy(desc(schema.ticketOrders.createdAt)).limit(20);
  if (!tap && (m.type === 'button' || m.type === 'interactive')) {
    // They are answering another system on this number now. What they type next is for it, not for us.
    for (const o of await waiting()) if (o.rsvpChat?.step) await chatSet(o, { step: null });
    return null;
  }
  let o = tap?.o, act: Do | null = tap?.act ?? null;
  const text = latin(m.text?.body ?? '').trim();
  if (!o) {
    if (m.type !== 'text' && m.type !== 'contacts') return null;
    // A reply to one particular message belongs to whoever sent that message.
    if (m.context?.id && !(await db.select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.providerId, m.context.id)).limit(1)).length) return null;
    const age = (x: Order) => Date.now() - new Date(x.rsvpChat?.at ?? 0).getTime();
    o = (await waiting()).filter((x) => x.rsvpChat?.step && age(x) < 48 * HOURS).sort((a, b) => age(a) - age(b))[0];
    if (!o) {
      // Typed "attending" instead of tapping the button.
      if (!YES.test(text) && !NO.test(text)) return null;
      const ref = await lastRef(phone);
      if (!ref?.startsWith('order:')) return null;
      const inv = await orderBy(eq(schema.ticketOrders.id, ref.slice(6)));
      if (inv?.rsvp !== 'pending' || inv.buyerPhone !== phone) return null;
      o = inv; act = NO.test(text) ? 'no' : 'yes';
    }
  }
  const mine = { orderId: o.id, venueId: o.venueId };
  try { limit(`rsvp-chat:${o.id}`, 40, HOURS); } catch { return mine; }
  const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(eq(schema.events.id, o.eventId));
  const { e, v } = row, s = settingsOf(e), token = o.inviteToken!, order = o;
  const rows = await ticketsOf(db, o.id), me = rows.find((r) => !r.t.plusOne);
  if (!me) return mine;
  const say = (body: string, buttons?: Buttons) => sendMessage({ channel: 'whatsapp', to: phone, kind: 'rsvp_chat', body, venueId: order.venueId, guestId: order.guestId, ref: `order:${order.id}`,
    chat: buttons ? { buttons, footer: e.title } : null });
  const words = (k: ChatWord) => chatWords(k, s, { first: me.t.firstName, event: e.title, venue: v.name, date: whenOf(e, v.timezone) });
  const alone: Buttons = [{ id: chatId(token, 'p0'), title: 'No plus one' }];
  const askPlus = async () => { await chatSet(order, { step: 'plus', at: new Date().toISOString(), tries: 0 }); await say(words('plus'), [{ id: chatId(token, 'p1'), title: 'Yes' }, { id: chatId(token, 'p0'), title: 'No' }]); };
  const askNumber = async () => { await chatSet(order, { step: 'number', at: new Date().toISOString(), phone: undefined, tries: 0 }); await say(words('number')); };
  const plusNow = async () => (await ticketsOf(db, order.id)).filter((r) => r.t.plusOne);

  /** Adds the +1, or says why not and waits for another number. */
  const add = async (to: string, name?: string) => {
    const have = await plusNow(), more = have.length + 1 < plusLimit(order, e, me);
    try {
      await answerInvite(order.id, { answer: 'yes', plus: [...have.map((p) => ({ id: p.t.id })), { phone: to, name }], hold: more }, { nameless: true });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      const again = err.code.startsWith('phone_');
      await chatSet(order, { step: again ? 'number' : 'plus', at: new Date().toISOString(), phone: undefined });
      await say(again ? `${err.message}. Please send another number, or continue without a plus one.` : err.message, order.rsvpDoneAt ? undefined : alone);
      return;
    }
    const who = name ? `*${name}*` : 'Your guest';
    if (more) {
      await chatSet(order, { step: 'plus', at: new Date().toISOString(), phone: undefined, tries: 0 });
      return void await say(`${who} is added. Are you bringing anyone else?`, [{ id: chatId(token, 'p1'), title: 'Yes' }, { id: chatId(token, 'p0'), title: 'No, that\'s all' }]);
    }
    await chatSet(order, { step: null, phone: undefined, tries: 0 });
    await say(`${who} gets their own pass on ${to}.`);
  };

  await chatSet(o, { in: new Date().toISOString() });
  try {
    const step = o.rsvpChat?.step;
    if (!act && step === 'plus') act = YES.test(text) ? 'p1' : NO.test(text) ? 'p0' : null;
    if (!act && step === 'number' && NO.test(text)) act = 'p0';

    if (act === 'no') {
      const had = o.rsvp === 'yes';
      await answerInvite(o.id, { answer: 'no' });
      await chatSet(o, { step: null, phone: undefined });
      await say(`${words('no')}${had ? '\n\nYour pass no longer works.' : ''}`, [{ id: chatId(token, 'yes'), title: 'I can make it' }]);
    } else if (act === 'yes' || (act === 'p1' && o.rsvp !== 'yes') || (act === 'p0' && o.rsvp !== 'yes')) {
      // They tapped Attending again: send their pass once more.
      if (o.rsvp === 'yes' && o.rsvpDoneAt) { await sendTickets(o, { only: [me.t.id], channels: ['whatsapp'] }); return mine; }
      const done = await answerInvite(o.id, { answer: 'yes' });
      if (!done.rsvpDoneAt) await askPlus();
    } else if (act === 'p1') {
      const max = plusLimit(o, e, me);
      if (rows.length - 1 >= max) await say(max ? `You can bring up to ${max}, and they already have their passes.` : 'This invitation is for one person.');
      else await askNumber();
    } else if (act === 'p0') {
      const was = o.rsvpDoneAt;
      await answerInvite(o.id, { answer: 'yes', plus: rows.filter((r) => r.t.plusOne).map((r) => ({ id: r.t.id })) });
      await chatSet(o, { step: null, phone: undefined });
      if (was) await say('All set. Your pass is above.');
    } else {
      const card = m.contacts?.[0], shared = card?.phones?.[0]?.wa_id ? `+${card.phones[0].wa_id}` : card?.phones?.[0]?.phone;
      if (step === 'name' && !shared && o.rsvpChat?.phone) {
        const name = text.replace(/\s+/g, ' ').slice(0, 80);
        if (name) await add(o.rsvpChat.phone, name);
        return mine;
      }
      const raw = shared ?? /[+\d][\d\s().-]{6,}\d/.exec(text)?.[0];
      let to = '', why = 'I could not read a number there';
      let taken = false;
      // Checked before we ask for a name, so nobody types one for a number we can't take.
      if (raw) try { to = plusPhone(raw, o.buyerPhone); await numberFree(db, o.eventId, to); } catch (err) {
        if (!(err instanceof AppError)) throw err;
        taken = err.code === 'phone_taken'; to = ''; why = err.message.replace(/\.$/, '');
      }
      if (!to) {
        const tries = (o.rsvpChat?.tries ?? 0) + 1;
        // A question or a chat with the venue: staff see it in Messages, and we stop asking.
        if (tries > 3 || (!raw && (await lastRef(phone)) !== `order:${o.id}`)) return null;
        await chatSet(o, { tries });
        if (taken) await say(`${why}, so they get their own pass. Please send another number, or continue without a plus one.`, o.rsvpDoneAt ? undefined : alone);
        else if (step === 'plus') await say('Please tap Yes or No, so we can send your pass.', [{ id: chatId(token, 'p1'), title: 'Yes' }, { id: chatId(token, 'p0'), title: 'No' }]);
        else await say(`${why}. Please send your guest's WhatsApp number, for example 010 1234 5678.`, o.rsvpDoneAt ? undefined : alone);
        return mine;
      }
      const name = card?.name?.formatted_name?.trim().slice(0, 80) || undefined;
      if (s.askName && !name) { await chatSet(o, { step: 'name', phone: to, at: new Date().toISOString() }); await say('What is their name?'); }
      else await add(to, name);
    }
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    await chatSet(o, { step: null });
    await say(`${err.message}${/[.!?]$/.test(err.message) ? '' : '.'}`);
  }
  return mine;
}
