/**
 * What we write in the WhatsApp chat about an invitation, and when we may.
 * Venues can put their own words in place of these (Invites, Replies).
 */
import type { RsvpChat, RsvpSettings } from '../db/schema.js';

export const CHAT_WORDS = {
  plus: 'You\'re all set, {first}! Your place is confirmed.\n\nDo you have a plus one?',
  number: 'Please send your guest\'s WhatsApp number, for example 010 1234 5678. You can also share their contact here.',
  pass: 'Your invitation to *{event}* is confirmed.\n\nThis is your personal pass for {place}. Please show it at the door when you arrive.\n\n{date}\n{venue}\n\nEvent pass: {link}\n\nWe look forward to welcoming you.',
  no: 'Thank you for letting us know, {first}. We are sorry to miss you.',
};
export type ChatWord = keyof typeof CHAT_WORDS;

/** The venue's words, or ours, with {first}, {event} ... filled in. */
export function chatWords(k: ChatWord, s: RsvpSettings | null, vars: Record<string, string>) {
  return (s?.chat?.[k]?.trim() || CHAT_WORDS[k]).replace(/\{(\w+)\}/g, (all, v) => (v in vars ? vars[v] : all));
}

/** WhatsApp allows free messages for 24 hours after the guest last wrote. A little less, so none is refused on the way. */
export const chatOpen = (c: RsvpChat | null) => Boolean(c?.in && Date.now() - new Date(c.in).getTime() < 23.5 * 3600_000);
