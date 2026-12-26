/**
 * Every message a guest gets, in one place: the WhatsApp template (with its
 * values) and the branded email for each moment of a booking or ticket.
 * The template names and texts match docs/whatsapp-templates.md.
 */
import { appleWalletReady, googleWalletReady } from '../integrations/wallet.js';
import type { Receipt } from './receipts.js';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { prettyDate } from '../lib/dates.js';
import { egp } from '../lib/http.js';
import { emailParts, type VenueLike, type WaTemplate } from '../integrations/notify.js';
import type { EmailDoc } from '../integrations/email-html.js';

type Res = { code: string; date: string; slotLabel: string; partySize: number; depositAmount: number; depositPaidAt?: Date | null; depositDueAt?: Date | null; minSpend?: number; sitting?: string; menus?: { name: string; qty: number }[] };
type Person = { id?: string; firstName: string };
type Doc = Omit<EmailDoc, 'venue'>;
export type GuestMessage = { kind: string; subject: string; body: string; wa?: WaTemplate; mail: { venue: VenueLike; doc: Doc } };

const app = () => config.publicAppUrl;
const statusPath = (code: string) => `b/${code}`;
const bookPath = (slug: string) => `book/${slug}`;

/** "22:00 to 23:30" → "10:00 PM". */
export function prettyTime(slotLabel: string) {
  const m = /^(\d{1,2}):(\d{2})/.exec(slotLabel);
  if (!m) return slotLabel;
  const h = +m[1] % 24;
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "Iftar, 5:15 PM" when the booking is for a sitting. */
const timeOf = (r: Res) => [r.sitting, prettyTime(r.slotLabel)].filter(Boolean).join(', ');
const guests = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`;

function bookingRows(r: Res, extra: [string, string][] = []): [string, string][] {
  return [['Date', prettyDate(r.date)], ['Time', timeOf(r)], ['Guests', String(r.partySize)],
    ...(r.menus?.length ? [['Set menus', r.menus.map((m) => `${m.qty} x ${m.name}`).join(', ')] as [string, string]] : []), ...extra, ['Booking code', r.code]];
}

/** Signed link that turns off offer emails for one guest. */
export const unsubscribeSig = (guestId: string) => crypto.createHmac('sha256', config.jwtSecret).update(`unsub:${guestId}`).digest('base64url').slice(0, 22);
export const unsubscribeUrl = (guestId: string) => `${app()}/unsubscribe?g=${guestId}&s=${unsubscribeSig(guestId)}`;

export function bookingReceived(v: VenueLike, g: Person, r: Res): GuestMessage {
  const date = prettyDate(r.date), time = timeOf(r);
  return {
    kind: 'booking_received', subject: `Booking request received · ${v.name} · ${date}`,
    body: `Hi ${g.firstName}, we received your booking request at ${v.name} for ${date} at ${time}, ${guests(r.partySize)}. We will confirm it shortly. Track it: ${app()}/${statusPath(r.code)}`,
    wa: { name: 'xtra_booking_received', header: v.name, params: [g.firstName, date, time, String(r.partySize)], button: statusPath(r.code) },
    mail: { venue: v, doc: {
      preheader: `We will confirm your table for ${date} shortly.`, title: `We got your request, ${g.firstName}.`,
      intro: `${v.name} is reviewing your booking. We will message you as soon as it is confirmed.`,
      rows: bookingRows(r), button: { label: 'Track my booking', url: `${app()}/${statusPath(r.code)}` },
    } },
  };
}

/** "Fri 25 Dec, 9:30 PM" in the venue's time. */
const prettyMoment = (d: Date, tz = 'Africa/Cairo') => `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })}`;

/** Accepted, with a deposit to pay before the table is confirmed. */
export function depositDue(v: VenueLike, g: Person, r: Res): GuestMessage {
  const date = prettyDate(r.date), dep = egp(r.depositAmount);
  const by = r.depositDueAt ? prettyMoment(r.depositDueAt) : null;
  return {
    kind: 'booking_accepted', subject: `Pay your deposit to confirm · ${v.name} · ${date}`,
    body: `Hi ${g.firstName}, ${v.name} accepted your booking for ${date}. Pay the ${dep} deposit${by ? ` by ${by}` : ''} to confirm your table. It comes off your bill on the night: ${app()}/${statusPath(r.code)}`,
    wa: { name: 'xtra_booking_deposit', header: v.name, params: [g.firstName, date, dep], button: statusPath(r.code) },
    mail: { venue: v, doc: {
      preheader: `Pay ${dep}${by ? ` by ${by}` : ''} to confirm your table for ${date}.`, title: 'Your table is waiting.',
      intro: `Good news, ${g.firstName}. ${v.name} accepted your booking. Pay the deposit to confirm it. The full amount comes off your bill on the night.${by ? ` We hold your table until ${by}. After that it goes to someone else.` : ''}`,
      rows: bookingRows(r, [['Deposit', dep], ...(by ? [['Pay by', by] as [string, string]] : [])]), button: { label: `Pay ${dep}`, url: `${app()}/${statusPath(r.code)}` },
      note: 'Cancel at least 24 hours before your booking and you get the deposit back.',
    } },
  };
}

/**
 * The booking is off: the venue declined the request or cancelled it. One
 * message for both, with what happens to any deposit.
 */
export function bookingCancelled(v: VenueLike & { slug: string }, g: Person, r: Res, x: { declined?: boolean; reason?: string | null; unpaid?: boolean } = {}): GuestMessage {
  const date = prettyDate(r.date);
  const why = x.declined ? `${v.name} cannot take your booking on this night.${x.reason ? ` ${x.reason}` : ''}` : x.unpaid ? 'The deposit was not paid in time, so your table was released.' : '';
  const money = r.depositPaidAt && r.depositAmount > 0
    ? `Your ${egp(r.depositAmount)} deposit will be refunded to your card within 7 days.`
    : 'No payment was taken.';
  const line = [why, money].filter(Boolean).join(' ');
  return {
    kind: x.declined ? 'booking_declined' : 'booking_cancelled', subject: `${x.declined ? 'About your booking' : 'Booking cancelled'} · ${v.name} · ${date}`,
    body: `Hi ${g.firstName}, your booking at ${v.name} for ${date} has been cancelled. ${line}`,
    wa: { name: 'xtra_booking_cancelled', header: v.name, params: [g.firstName, date, line], button: bookPath(v.slug) },
    mail: { venue: v, doc: {
      preheader: x.declined ? `We could not take your booking for ${date}.` : money,
      title: x.declined ? 'We could not take this booking.' : 'Your booking is cancelled.',
      intro: `Hi ${g.firstName}, ${x.declined ? `sorry, ${why} We would love to host you another night.` : `your booking at ${v.name} for ${date} has been cancelled.${why ? ` ${why}` : ''}`} ${money}`,
      rows: bookingRows(r), button: { label: 'Book another night', url: `${app()}/${bookPath(v.slug)}` },
      note: 'Questions? Just reply to this email.',
    } },
  };
}

/**
 * The booker's one message once the table is confirmed: the booking, their own
 * pass with its QR, and the deposit receipt when one was paid.
 */
export function bookingConfirmed(v: VenueLike, g: Person, r: Res, pass: { name: string; link: string }): GuestMessage {
  const date = prettyDate(r.date), time = timeOf(r), url = `${app()}/p/${pass.link}`;
  const dep = r.depositPaidAt && r.depositAmount > 0 ? egp(r.depositAmount) : null;
  return {
    kind: 'booking_confirmed', subject: `You're booked · ${v.name} · ${date}`,
    body: `Hi ${g.firstName}, your booking at ${v.name} is confirmed for ${date} at ${time}, ${guests(r.partySize)}.${dep ? ` We received your ${dep} deposit, it comes off your bill.` : ''} Your pass for the door: ${url}`,
    wa: { name: 'xtra_booking_pass', header: v.name, params: [g.firstName, date, time], button: `p/${pass.link}` },
    mail: { venue: v, doc: {
      preheader: `${date} at ${time}, ${guests(r.partySize)}. Your pass is inside.`, title: `You're booked, ${g.firstName}.`,
      intro: `Please arrive within 30 minutes of your time and show your pass at the door.${r.partySize > 1 ? ' Guests you added with a phone or email get their own pass.' : ''}`,
      rows: bookingRows(r),
      ...(dep ? { receipt: [['Deposit', dep], ['Paid', dep]] as [string, string][] } : {}),
      passes: [{ caption: pass.name, url }],
      button: { label: 'View my booking', url: `${app()}/${statusPath(r.code)}` },
      note: dep ? 'The deposit comes off your bill on the night. Cancel at least 24 hours before and you get it back.' : undefined,
    } },
  };
}

/**
 * Day-of reminder (only when the venue switches it on). Uses the approved
 * xtra_booking_reminder template; the email also lets them cancel so the
 * table can go to someone else.
 */
export function bookingReminder(v: VenueLike, g: Person, r: Res, passLink: string): GuestMessage {
  const time = timeOf(r), url = `${app()}/p/${passLink}`, manage = `${app()}/${statusPath(r.code)}`;
  return {
    kind: `booking_reminder:${r.code}`, subject: `See you tonight · ${v.name} · ${time}`,
    body: `Hi ${g.firstName}, this is a reminder of your booking tonight at ${v.name} at ${time}. Please have your entry pass ready at the door: ${url}`,
    wa: { name: 'xtra_booking_reminder', header: v.name, params: [g.firstName, time], button: `p/${passLink}` },
    mail: { venue: v, doc: {
      preheader: `Tonight at ${time}. Your pass is inside.`, title: `See you tonight, ${g.firstName}.`,
      intro: `Your table is ready for ${time}, ${guests(r.partySize)}. Show your pass at the door. Plans changed? Cancel from your booking page so we can give the table to someone else.`,
      rows: bookingRows(r),
      button: { label: 'Open my pass', url },
      secondary: { label: 'Cancel my booking', url: manage },
    } },
  };
}

export function bookingPass(v: VenueLike, p: { name: string; link: string }, r: Res, seat: { table?: string | null; title?: string } = {}): GuestMessage {
  // The approved template has no line for the table, so it goes next to the time.
  const date = prettyDate(r.date), clock = timeOf(r), time = seat.table ? `${clock}, table ${seat.table}` : clock, url = `${app()}/p/${p.link}`;
  const first = p.name.split(' ')[0] || p.name;
  return {
    kind: 'booking_pass', subject: `Your pass · ${v.name} · ${date}`,
    body: `Hi ${first}, you are on the guest list at ${v.name} for ${date} at ${time}. Your entry pass is ready, please show it at the door: ${url}`,
    wa: { name: 'xtra_booking_pass', header: v.name, params: [first, date, time], button: `p/${p.link}` },
    mail: { venue: v, doc: {
      preheader: `${date} at ${time}. Your pass is ready.`, title: `You're on the list, ${first}.`,
      intro: 'Your pass is yours only and works once at the door.',
      rows: [...(seat.title ? [['Invitation', seat.title] as [string, string]] : []), ['Date', date], ['Time', clock], ...(seat.table ? [['Table', seat.table] as [string, string]] : [])],
      passes: [{ caption: p.name, url }],
    } },
  };
}

function marketing(kind: string, name: string, v: VenueLike & { slug: string }, g: Person & { id: string }, subject: string, title: string, intro: string, text: string): GuestMessage {
  const url = `${app()}/${bookPath(v.slug)}`;
  return {
    kind, subject, body: `${text} ${url}\nReply STOP to opt out`,
    wa: { name, header: v.name, params: [g.firstName], button: bookPath(v.slug) },
    mail: { venue: v, doc: { preheader: intro, title, intro, button: { label: 'Book a table', url }, unsubscribeUrl: unsubscribeUrl(g.id) } },
  };
}

export const visitThanks = (v: VenueLike & { slug: string }, g: Person & { id: string }) => marketing('visit_thanks', 'xtra_visit_thanks', v, g,
  `Thank you for last night · ${v.name}`, `Thank you, ${g.firstName}.`,
  'It was great having you last night. We hope to see you again soon.',
  `Hi ${g.firstName}, thank you for spending the night at ${v.name}. We hope to see you again soon:`);

export const birthday = (v: VenueLike & { slug: string }, g: Person & { id: string }) => marketing('birthday', 'xtra_birthday', v, g,
  `Celebrate your birthday at ${v.name}`, `Happy early birthday, ${g.firstName}.`,
  'Your birthday is coming up and we would love to celebrate with you. Book your table now.',
  `Hi ${g.firstName}, your birthday is coming up and ${v.name} would love to celebrate with you. Book your table:`);

export const winback = (v: VenueLike & { slug: string }, g: Person & { id: string }) => marketing('winback', 'xtra_winback', v, g,
  `We miss you · ${v.name}`, `It has been a while, ${g.firstName}.`,
  'We miss you. Come back this week, your table is waiting.',
  `Hi ${g.firstName}, it has been a while and ${v.name} misses you. Come back this week:`);

/**
 * An invitation with a picture or a video on top (templates xtra_invite_image / xtra_invite_video,
 * header = the media). {{5}} carries the venue's own message.
 */
export function inviteWa(v: VenueLike, m: { kind: 'image' | 'video'; url: string }, t: { firstName: string; event: string; when: string; message?: string | null; button: string }): WaTemplate {
  return { name: `xtra_invite_${m.kind}`, headerMedia: { type: m.kind, link: m.url },
    params: [t.firstName || 'there', v.name, t.event, t.when, t.message?.trim() || 'Your ticket is free.'], button: t.button };
}

/**
 * An invitation that asks for a reply: two buttons, Attending and Not attending, each opening the
 * guest's own page (/i/...). Templates xtra_rsvp, or xtra_rsvp_image / xtra_rsvp_video with the
 * picture or video on top. {{4}} carries the venue's own message.
 */
export function rsvpInvite(v: VenueLike, x: { firstName: string; event: string; when: string; token: string; note?: string | null; media?: { kind: 'image' | 'video'; url: string } | null; again?: boolean; askPlus: boolean; /** The buttons answer in the chat (templates xtra_rsvp_chat, _image, _video) instead of opening the page. */ chat?: boolean }): GuestMessage {
  const first = x.firstName || 'there', yes = `i/${x.token}/yes`, no = `i/${x.token}/no`;
  const note = x.note?.trim();
  const base = x.chat ? 'xtra_rsvp_chat' : 'xtra_rsvp';
  const media = x.media && (!config.whatsapp.token || waOn(`${base}_${x.media.kind}`)) ? x.media : null;
  const chatWa = { ...(media ? { name: `${base}_${media.kind}`, headerMedia: { type: media.kind, link: media.url } } : { name: base, header: v.name }),
    params: [first, v.name, x.event, x.when, v.address?.trim() || v.name, note || 'We would love to see you there.'], replies: [`rsvp:${x.token}:yes`, `rsvp:${x.token}:no`] };
  return {
    kind: 'invite_rsvp', subject: `${x.again ? 'Are you coming?' : 'You\'re invited'} · ${x.event} · ${x.when}`,
    body: x.chat ? `Dear ${first},\n\n${v.name} reserved a place for you at ${x.event}.\n\nWhen: ${x.when}\nWhere: ${v.address?.trim() || v.name}${note ? `\n\n${note}` : ''}\n\nPlease let us know if you are attending.\n[Attending] [Not attending]`
      : `Hi ${first}, ${v.name} invited you to ${x.event}, ${x.when}.${note ? ` ${note}` : ''} Attending: ${app()}/${yes} Not attending: ${app()}/${no}`,
    wa: x.chat ? chatWa : {
      ...(media ? { name: `xtra_rsvp_${media.kind}`, headerMedia: { type: media.kind, link: media.url }, params: [first, v.name, x.event, x.when, note || 'Your place is free.'] }
        : { name: 'xtra_rsvp', header: v.name, params: [first, x.event, x.when, note || 'Your place is free.'] }),
      button: [yes, no],
    },
    mail: { venue: v, doc: {
      preheader: `${x.event}, ${x.when}. Tell us if you are coming.`, title: x.again ? `Are you coming to ${x.event}?` : `You're invited to ${x.event}.`,
      intro: `Hi ${first}, ${v.name} ${x.again ? 'is still waiting for your reply' : 'has invited you'}. Tell us if you are coming${x.askPlus ? ' and if you are bringing someone' : ''}, and we send you your QR code for the door.`,
      ...(note ? { message: note } : {}), ...(x.media ? { media: x.media } : {}),
      rows: [['Event', x.event], ['When', x.when], ['Venue', v.name]],
      button: { label: 'Attending', url: `${app()}/${yes}?m=1` }, secondary: { label: 'Not attending', url: `${app()}/${no}?m=1` },
    } },
  };
}

/** The guest's QR as a picture (template xtra_ticket_qr), for events that send it in the chat. */
export function qrWa(t: { firstName: string; qrUrl: string; event: string; when: string; type: string }): WaTemplate {
  return { name: 'xtra_ticket_qr', headerMedia: { type: 'image', link: t.qrUrl }, params: [t.firstName || 'there', t.event, t.when, t.type] };
}

/**
 * One ticket, for its holder's WhatsApp. With a wallet set up and xtra_ticket_wallet approved,
 * the message has two buttons: Add to Wallet (w/...) and Open ticket (t/...). Before that, only Open ticket.
 */
export function ticketWa(v: VenueLike, t: { firstName: string; link: string; type: string }, event: string, when: string): WaTemplate {
  if (config.whatsapp.newTemplates.includes('xtra_ticket_wallet') && (appleWalletReady() || googleWalletReady())) {
    return { name: 'xtra_ticket_wallet', header: v.name, params: [t.firstName || 'there', event, when, t.type], button: [`w/${t.link}`, `t/${t.link}`] };
  }
  return { name: 'xtra_ticket', header: v.name, params: [t.firstName || 'there', event, when, t.type], button: `t/${t.link}` };
}

/** The order email: a link to every ticket, and the receipt. */
export function ticketOrderEmail(
  v: VenueLike, o: { code: string; subtotal: number; discount: number; fee: number; feeVat: number; total: number; extras?: { name: string; qty: number; unitPrice: number }[] },
  event: string, when: string, tickets: { name: string; type: string; link: string }[], buyer: string,
  invite?: { note?: string | null; media?: { kind: 'image' | 'video'; url: string } | null; /** They said yes to an invitation that asked. */ replied?: boolean },
): Omit<GuestMessage, 'wa'> {
  const n = tickets.length;
  if (invite?.replied) {
    return {
      kind: 'ticket_invite', subject: `You're on the list · ${event} · ${when}`,
      body: `Hi ${buyer}, you are on the list for ${event} at ${v.name}, ${when}. Your ticket: ${app()}/t/${tickets[0].link}`,
      mail: { venue: v, doc: {
        preheader: `${event}, ${when}. Your ticket is ready.`, title: `See you there, ${buyer}.`,
        intro: `You are on the list for ${event}. Your ticket is below, free of charge. It lets one person in once.`,
        rows: [['Event', event], ['When', when], ['Venue', v.name], ['Invitation', o.code]],
        passes: tickets.map((t) => ({ caption: `${t.name} · ${t.type}`, url: `${app()}/t/${t.link}` })),
        note: 'The venue may ask for an ID at the door.',
      } },
    };
  }
  if (invite) {
    return {
      kind: 'ticket_invite', subject: `You're invited · ${event} · ${when}`,
      body: `Hi ${buyer}, ${v.name} invited you to ${event}, ${when}. Your ${n === 1 ? 'ticket is' : `${n} tickets are`} free. Order ${o.code}.`,
      mail: { venue: v, doc: {
        preheader: `${v.name} invited you. ${event}, ${when}.`, title: `You're invited to ${event}.`,
        intro: `Hi ${buyer}, ${v.name} has invited you${n > 1 ? ` and ${n - 1} ${n === 2 ? 'guest' : 'guests'}` : ''}. ${n === 1 ? 'Your ticket is' : 'Your tickets are'} below, free of charge. Each ticket lets one person in once.`,
        ...(invite.note ? { message: invite.note } : {}), ...(invite.media ? { media: invite.media } : {}),
        rows: [['Event', event], ['When', when], ['Venue', v.name], ['Invitation', o.code]],
        passes: tickets.map((t) => ({ caption: `${t.name} · ${t.type}`, url: `${app()}/t/${t.link}` })),
        note: 'The venue may ask for an ID at the door.',
      } },
    };
  }
  const extras = o.extras ?? [];
  const receipt: [string, string][] = [[`Tickets (${n})`, egp(o.subtotal - extras.reduce((s, x) => s + x.unitPrice * x.qty, 0))], ...extras.map((x) => [`${x.qty} × ${x.name}`, egp(x.unitPrice * x.qty)] as [string, string])];
  if (o.discount) receipt.push(['Discount', `- ${egp(o.discount)}`]);
  if (o.fee) receipt.push(['Booking fee', egp(o.fee)]);
  if (o.feeVat) receipt.push(['VAT on fee', egp(o.feeVat)]);
  receipt.push(['Total paid', egp(o.total)]);
  return {
    kind: 'ticket_order', subject: `Your ${n === 1 ? 'ticket' : `${n} tickets`} · ${event} · ${when}`,
    body: `Hi ${buyer}, your ${n === 1 ? 'ticket is' : 'tickets are'} ready for ${event} at ${v.name}, ${when}. Order ${o.code}.`,
    mail: { venue: v, doc: {
      preheader: `${event}, ${when}. Your tickets are ready.`, title: `You're going to ${event}.`,
      intro: `Hi ${buyer}, here ${n === 1 ? 'is your ticket' : `are your ${n} tickets`}. Each ticket lets one person in once. Guests whose WhatsApp number you added open their own; to give one of yours to a friend, open it and tap Send to a friend.`,
      rows: [['Event', event], ['When', when], ['Venue', v.name], ['Order', o.code]],
      receipt,
      passes: tickets.map((t) => ({ caption: `${t.name} · ${t.type}`, url: `${app()}/t/${t.link}` })),
      note: 'The venue may ask for an ID at the door.',
    } },
  };
}

/** Money back on a ticket order or a deposit. */
export function refundDone(v: VenueLike, g: Person, x: { what: string; amount: number; code: string; method: 'paymob' | 'manual' }): GuestMessage {
  const amount = egp(x.amount);
  const how = x.method === 'paymob'
    ? 'It goes back to the card or wallet you paid with. Banks usually show it within 5 to 14 days.'
    : `${v.name} will give it back to you directly.`;
  return {
    kind: 'refund', subject: `Refund of ${amount} · ${v.name}`,
    body: `Hi ${g.firstName}, ${v.name} refunded ${amount} for your ${x.what} (${x.code}). ${how}`,
    wa: { name: 'xtra_refund', header: v.name, params: [g.firstName, amount, x.what, x.code] },
    mail: { venue: v, doc: {
      preheader: `${amount} is on its way back to you.`, title: `We refunded ${amount}.`,
      intro: `Hi ${g.firstName}, ${v.name} refunded your ${x.what}. ${how}`,
      rows: [['Refund', amount], ['For', x.what], ['Reference', x.code]],
      note: x.what.includes('ticket') ? 'The QR codes of this order no longer work at the door.' : 'Questions? Just reply to this email.',
    } },
  };
}

/** They reached the payment page and did not finish. Only for guests who agreed to offers. */
export function finishOrder(v: VenueLike, g: { id: string; firstName: string }, x: { event: string; when: string; path: string }): GuestMessage {
  const url = `${app()}/${x.path}`;
  return {
    kind: 'ticket_finish', subject: `You did not finish your order · ${x.event}`,
    body: `Hi ${g.firstName}, your order for ${x.event} at ${v.name}, ${x.when}, was not finished and nothing was charged. Tickets are still available: ${url}\nReply STOP to opt out`,
    wa: { name: 'xtra_ticket_finish', header: v.name, params: [g.firstName, x.event, x.when], button: x.path },
    mail: { venue: v, doc: {
      preheader: `Tickets for ${x.event} are still available.`, title: 'Still want to come?',
      intro: `Hi ${g.firstName}, your order for ${x.event} was not finished, so your places were let go and nothing was charged. There are still tickets if you want to come.`,
      rows: [['Event', x.event], ['When', x.when], ['Venue', v.name]],
      button: { label: 'Get my tickets', url },
      note: 'We only remind you once for this event.',
      unsubscribeUrl: unsubscribeUrl(g.id),
    } },
  };
}

/** A place opened up for a guest on an event's waitlist. */
export function waitlistOpen(v: VenueLike, g: Person, x: { event: string; when: string; eventId: string; type?: string | null }): GuestMessage {
  const url = `${app()}/e/${x.eventId}`;
  const what = x.type ? `${x.type} tickets for ${x.event}` : `tickets for ${x.event}`;
  return {
    kind: 'waitlist_open', subject: `Tickets are available again · ${x.event}`,
    body: `Hi ${g.firstName}, good news: ${what} at ${v.name}, ${x.when}, are available again. They go to whoever books first: ${url}`,
    wa: { name: 'xtra_waitlist_open', header: v.name, params: [g.firstName, x.event, x.when], button: `e/${x.eventId}` },
    mail: { venue: v, doc: {
      preheader: `A place opened up for ${x.event}.`, title: 'A place just opened up.',
      intro: `Hi ${g.firstName}, you were on the waitlist and ${what}, ${x.when}, are available again. They go to whoever books first, so be quick.`,
      button: { label: 'Get tickets', url },
      note: 'You got this because you joined the waitlist. We only tell you once.',
    } },
  };
}

/** The event moved to a new date or time. Their ticket and QR stay the same. */
export function eventChanged(v: VenueLike, g: Person, x: { event: string; when: string; was: string; link: string }): GuestMessage {
  const url = `${app()}/t/${x.link}`;
  return {
    kind: 'event_changed', subject: `New time for ${x.event} · ${x.when}`,
    body: `Hi ${g.firstName}, an update on your ticket for ${x.event} at ${v.name}: it is now on ${x.when} (it was ${x.was}). Your ticket and QR code stay the same: ${url}`,
    mail: { venue: v, doc: {
      preheader: `${x.event} is now on ${x.when}.`, title: 'The event has a new time.',
      intro: `Hi ${g.firstName}, ${v.name} moved ${x.event}. Your ticket and QR code stay the same, there is nothing you need to do.`,
      rows: [['Event', x.event], ['New time', x.when], ['Was', x.was]],
      button: { label: 'Open my ticket', url },
      note: 'Can\'t make the new time? Reply to this email and the venue will help you.',
    } },
  };
}

/**
 * The event is off. `line` says why (the venue's words) and what happens to their money.
 * WhatsApp goes with the approved xtra_booking_cancelled, so it works without a new template.
 */
export function eventCancelled(v: VenueLike & { slug: string; features: string[] }, g: Person, x: { event: string; when: string; eventId: string; reason?: string | null; line: string; code?: string }): GuestMessage {
  const reason = x.reason?.trim(), text = [reason, x.line].filter(Boolean).join(' ');
  return {
    kind: 'event_cancelled', subject: `Cancelled: ${x.event} · ${x.when}`,
    body: `Hi ${g.firstName}, ${x.event} at ${v.name} on ${x.when} has been cancelled. ${text}`,
    wa: { name: 'xtra_booking_cancelled', header: v.name, params: [g.firstName, `${x.event}, ${x.when}`, text], button: v.features.includes('reservations') ? bookPath(v.slug) : `e/${x.eventId}` },
    mail: { venue: v, doc: {
      preheader: x.line, title: `${x.event} is cancelled.`,
      intro: `Hi ${g.firstName}, we are sorry. ${v.name} cancelled ${x.event} on ${x.when}, and its tickets no longer work. ${x.line}`,
      ...(reason ? { message: reason } : {}),
      rows: [['Event', x.event], ['Was on', x.when], ...(x.code ? [['Order', x.code] as [string, string]] : [])],
      note: 'Questions? Just reply to this email.',
    } },
  };
}

/** Before the event: when, where and their tickets. Email always; WhatsApp once xtra_event_reminder is approved. */
export function eventReminder(v: VenueLike, g: Person, x: { event: string; when: string; where: string; path: string; tickets: { name: string; type: string; link: string }[] }): GuestMessage {
  const n = x.tickets.length, url = `${app()}/${x.path}`;
  return {
    kind: 'event_reminder', subject: `See you at ${x.event} · ${x.when}`,
    body: `Hi ${g.firstName}, this is a reminder of your ${n === 1 ? 'ticket' : `${n} tickets`} for ${x.event} on ${x.when}. The address is ${x.where}. Please have ${n === 1 ? 'it' : 'them'} ready at the door: ${url}`,
    wa: { name: 'xtra_event_reminder', header: v.name, params: [g.firstName, x.event, x.when, x.where], button: x.path },
    mail: { venue: v, doc: {
      preheader: `${x.when}, ${x.where}. Your ${n === 1 ? 'ticket is' : 'tickets are'} inside.`, title: `See you soon, ${g.firstName}.`,
      intro: `${x.event} is coming up. Open your ${n === 1 ? 'ticket' : 'tickets'} before you leave and have ${n === 1 ? 'it' : 'them'} ready at the door.`,
      rows: [['Event', x.event], ['When', x.when], ['Where', x.where]],
      passes: x.tickets.map((t) => ({ caption: `${t.name} · ${t.type}`, url: `${app()}/t/${t.link}` })),
      ...(v.mapUrl ? { button: { label: 'Get directions', url: v.mapUrl } } : {}),
    } },
  };
}

/** Table waitlist, walk-in at the door: their table is ready now. */
export function tableReady(v: VenueLike, g: Person, x: { partySize: number }): GuestMessage {
  return {
    kind: 'table_ready', subject: `Your table is ready · ${v.name}`,
    body: `Hi ${g.firstName}, your table for ${guests(x.partySize)} at ${v.name} is ready. Please come to the host in the next 15 minutes.`,
    wa: { name: 'xtra_table_ready', header: v.name, params: [g.firstName, String(x.partySize)] },
    mail: { venue: v, doc: {
      preheader: 'Your table is ready. Please come to the host.', title: `Your table is ready, ${g.firstName}.`,
      intro: `Your table for ${guests(x.partySize)} is ready. Please come to the host in the next 15 minutes so we can keep it for you.`,
    } },
  };
}

/** Table waitlist, online: a table opened up on the night they wanted. */
export function tableOpen(v: VenueLike & { slug: string }, g: Person, x: { date: string; partySize: number }): GuestMessage {
  const date = prettyDate(x.date), path = `${bookPath(v.slug)}?date=${x.date}`, url = `${app()}/${path}`;
  return {
    kind: 'table_open', subject: `A table opened up · ${v.name} · ${date}`,
    body: `Hi ${g.firstName}, a table for ${guests(x.partySize)} opened up at ${v.name} on ${date}. It goes to whoever books first: ${url}`,
    wa: { name: 'xtra_table_open', header: v.name, params: [g.firstName, date, String(x.partySize)], button: path },
    mail: { venue: v, doc: {
      preheader: `A table opened up on ${date}.`, title: 'A table just opened up.',
      intro: `Hi ${g.firstName}, you were on the waitlist at ${v.name} and a table for ${guests(x.partySize)} opened up on ${date}. It goes to whoever books first, so be quick.`,
      button: { label: 'Book the table', url },
      note: 'You got this because you joined the waitlist. We only tell you once.',
    } },
  };
}

/** A ticket someone sent to this guest through XTRA. */
export function ticketReceived(v: VenueLike, x: { to: string; from: string; event: string; when: string; type: string; link: string }): GuestMessage {
  const url = `${app()}/t/${x.link}`;
  return {
    kind: 'ticket_transfer', subject: `${x.from} sent you a ticket · ${x.event}`,
    body: `Hi ${x.to}, ${x.from} sent you a ticket for ${x.event} at ${v.name}, ${x.when}. Open it with this WhatsApp number: ${url}`,
    wa: ticketWa(v, { firstName: x.to, link: x.link, type: x.type }, x.event, x.when),
    mail: { venue: v, doc: {
      preheader: `${x.event}, ${x.when}. Your ticket is ready.`, title: `${x.from} sent you a ticket.`,
      intro: `Hi ${x.to}, this ticket for ${x.event} is now yours. It is in your name and lets you in once.`,
      rows: [['Event', x.event], ['When', x.when], ['Ticket', x.type], ['From', x.from]],
      passes: [{ caption: `${x.to} · ${x.type}`, url }],
      note: 'The venue may ask for an ID with this name at the door.',
    } },
  };
}

/** The old holder: their ticket now belongs to someone else. */
export function ticketSent(v: VenueLike, x: { from: string; to: string; event: string; when: string }): GuestMessage {
  return {
    kind: 'ticket_sent', subject: `You sent your ticket to ${x.to} · ${x.event}`,
    body: `Hi ${x.from}, your ticket for ${x.event} at ${v.name}, ${x.when}, now belongs to ${x.to}. Your old QR no longer works.`,
    mail: { venue: v, doc: {
      preheader: `Your ticket is now ${x.to}'s.`, title: `Your ticket is now ${x.to}'s.`,
      intro: `Hi ${x.from}, you sent your ticket for ${x.event}, ${x.when}, to ${x.to}. They got it by WhatsApp and email. Your old QR no longer works at the door.`,
      note: 'Did not do this? Reply to this email straight away.',
    } },
  };
}

/** Email only: what the guest paid at the venue, line by line, with a link to the e-receipt. */
export function billReceipt(v: VenueLike, g: Person, rc: Receipt): GuestMessage {
  const receipt: [string, string][] = rc.lines.map((l) => [`${l.qty} × ${l.name}${l.extras ? ` (${l.extras})` : ''}`, egp(l.total)]);
  const items = receipt.length;
  receipt.push(['Subtotal', egp(rc.subtotal)]);
  if (rc.minSpendTopUp) receipt.push(['Minimum spend top-up', egp(rc.minSpendTopUp)]);
  if (rc.discount) receipt.push([rc.discountPercent ? `Discount ${rc.discountPercent}%` : 'Discount', `- ${egp(rc.discount)}`]);
  if (rc.service) receipt.push([`Service ${rc.serviceRate}%`, egp(rc.service)]);
  if (rc.vat) receipt.push([`VAT ${rc.vatRate}%`, egp(rc.vat)]);
  if (rc.depositCredit) receipt.push(['Deposit paid before', `- ${egp(rc.depositCredit)}`]);
  receipt.push(['Total paid', egp(rc.total)]);
  const meta: [string, string][] = [];
  if (rc.table) meta.push(['Table', rc.table]);
  if (rc.party) meta.push(['Guests', String(rc.party)]);
  if (rc.method) meta.push(['Paid by', rc.payments.length > 1 ? rc.payments.map((p) => p.method).filter((m, i, a) => a.indexOf(m) === i).join(' and ') : rc.method]);
  const when = rc.closed ? `${rc.closed.date}, ${rc.closed.time}` : '';
  return {
    kind: `receipt:${rc.id}`, subject: `Your receipt · ${v.name}${rc.closed ? ` · ${rc.closed.date}` : ''}`,
    body: `Hi ${g.firstName}, thank you for coming to ${v.name}. You paid ${egp(rc.total)}. Your receipt: ${rc.url}`,
    mail: { venue: v, doc: {
      preheader: `You paid ${egp(rc.total)}. Thank you for coming.`, title: `Thank you, ${g.firstName}.`,
      intro: `Here is your receipt from ${v.name}. We hope to see you again soon.`,
      receiptHead: { title: rc.number ? `Receipt no. ${String(rc.number).padStart(4, '0')}` : 'Receipt', right: when, meta },
      receiptItems: items, receipt,
      button: { label: 'View receipt', url: rc.url },
      note: [rc.venue.taxId && `Tax registration no. ${rc.venue.taxId}`, rc.venue.footer].filter(Boolean).join(' · ') || 'Keep this email for your records.',
    } },
  };
}

export { emailParts };

/* ---------- approval events: request to buy ---------- */

type TicketAsk = { event: string; when: string; what: string; eventId: string; code: string };
const requestPath = (x: TicketAsk) => `e/${x.eventId}?req=${x.code}`;

/** The guest sent a request for an approval event. Email only: the page already told them. */
export function ticketRequestReceived(v: VenueLike, g: Person, x: TicketAsk): GuestMessage {
  const url = `${app()}/${requestPath(x)}`;
  return {
    kind: 'ticket_request', subject: `Request received · ${x.event}`,
    body: `Hi ${g.firstName}, ${v.name} received your request for ${x.what} to ${x.event}, ${x.when}. We message you as soon as they reply: ${url}`,
    mail: { venue: v, doc: {
      preheader: `${v.name} will review your request.`, title: 'We received your request.',
      intro: `Hi ${g.firstName}, ${x.event} needs approval from ${v.name} before you pay. They will look at your request soon, and we message you on WhatsApp and email when they reply.`,
      rows: [['Event', x.event], ['When', x.when], ['You asked for', x.what], ['Request', x.code]],
      button: { label: 'See my request', url },
      note: 'Nothing is charged until you are approved and choose to pay.',
    } },
  };
}

/** Approved: the guest can pay now. */
export function ticketRequestApproved(v: VenueLike, g: Person, x: TicketAsk): GuestMessage {
  const url = `${app()}/${requestPath(x)}`;
  return {
    kind: 'ticket_request_approved', subject: `You're approved · ${x.event}`,
    body: `Hi ${g.firstName}, ${v.name} approved your request for ${x.event}, ${x.when}. Pay for your ${x.what} here: ${url}`,
    wa: { name: 'xtra_ticket_approved', header: v.name, params: [g.firstName, x.event, x.when], button: requestPath(x) },
    mail: { venue: v, doc: {
      preheader: `Pay now to get your tickets for ${x.event}.`, title: 'You\'re approved.',
      intro: `Hi ${g.firstName}, ${v.name} approved your request. Pay now to get your tickets. Places are not held, so don't wait too long.`,
      rows: [['Event', x.event], ['When', x.when], ['Tickets', x.what]],
      button: { label: 'Pay now', url },
    } },
  };
}

/** Declined. Nothing was charged. */
export function ticketRequestDeclined(v: VenueLike, g: Person, x: TicketAsk & { reason?: string | null }): GuestMessage {
  const why = x.reason ? ` ${x.reason}` : '';
  return {
    kind: 'ticket_request_declined', subject: `About your request · ${x.event}`,
    body: `Hi ${g.firstName}, sorry, ${v.name} could not approve your request for ${x.event}, ${x.when}.${why} Nothing was charged.`,
    wa: { name: 'xtra_ticket_declined', header: v.name, params: [g.firstName, x.event, x.reason || 'Nothing was charged.'] },
    mail: { venue: v, doc: {
      preheader: `${v.name} could not approve your request.`, title: 'Sorry, not this time.',
      intro: `Hi ${g.firstName}, ${v.name} could not approve your request for ${x.event}, ${x.when}.${why}`,
      note: 'Nothing was charged.',
    } },
  };
}

/* ---------- event F&B ---------- */

type FoodRef = { event: string; slug: string; token: string; code: string; vendor: string; table: string | null; items: { qty: number; name: string; extras: string }[] };
/** The messages with the full order in them, once Meta approved them. Until then the shorter ones go out. */
const waOn = (name: string) => config.whatsapp.newTemplates.includes(name);
const foodPath = (x: FoodRef) => `f/${x.slug}?o=${x.token}`;

/** "2 x Burger (extra cheese), 1 x Fries". WhatsApp takes no line breaks inside a value, and a message has a maximum length. */
function foodItems(x: FoodRef) {
  const all = x.items.map((i) => `${i.qty} x ${i.name}${i.extras ? ` (${i.extras})` : ''}`.replace(/\s+/g, ' ')), out: string[] = [];
  for (const [n, t] of all.entries()) {
    if (out.join(', ').length + t.length > 400) return n ? `${out.join(', ')} and ${all.length - n} more` : `${t.slice(0, 399)}…`;
    out.push(t);
  }
  return out.join(', ');
}

/** The same three lines on every message about an order. */
const foodRows = (x: FoodRef): [string, string][] => [['Order number', x.code], ['Vendor', x.vendor], ['Items', foodItems(x)]];
const foodText = (rows: [string, string][]) => rows.map(([k, t]) => `${k}: ${t}`).join('\n');

/** The order is in. One message for each vendor. */
export function foodReceived(v: VenueLike, g: Person, x: FoodRef & { total: number; paid: boolean }): GuestMessage {
  const url = `${app()}/${foodPath(x)}`;
  const total = !x.total ? 'Free' : `${egp(x.total)}, ${x.paid ? 'paid' : x.table ? 'pay when it arrives' : 'pay when you pick it up'}`;
  const rows: [string, string][] = [...foodRows(x), ['Total', total]];
  return {
    kind: 'food_received', subject: `Order ${x.code} from ${x.vendor} · ${x.event}`,
    body: `Hi ${g.firstName}, your order is confirmed.\n\n${foodText(rows)}\n\nWe will message you as soon as it is ready. ${url}`,
    wa: waOn('xtra_food_order_received')
      ? { name: 'xtra_food_order_received', header: v.name, params: [g.firstName, ...rows.map(([, t]) => t)], button: foodPath(x) }
      : { name: 'xtra_food_received', header: v.name, params: [g.firstName, `${x.code} (${x.vendor})`, x.event], button: foodPath(x) },
    mail: { venue: v, doc: {
      preheader: 'We message you when it is ready.', title: 'Your order is confirmed.',
      intro: `Hi ${g.firstName}, your order at ${x.event} is in. We message you as soon as it is ready.`,
      rows, button: { label: 'Follow my order', url },
    } },
  };
}

/** One vendor's order is ready. */
export function foodReady(v: VenueLike, g: Person, x: FoodRef): GuestMessage {
  const how = x.table ? `It is on its way to table ${x.table}.` : 'Please show this number at the stand to pick it up.', url = `${app()}/${foodPath(x)}`, rows = foodRows(x);
  return {
    kind: 'food_ready', subject: `Order ${x.code} is ready · ${x.vendor}`,
    body: `Hi ${g.firstName}, your order is ready.\n\n${foodText(rows)}\n\n${how} ${url}`,
    wa: waOn('xtra_food_order_ready')
      ? { name: 'xtra_food_order_ready', header: v.name, params: [g.firstName, ...rows.map(([, t]) => t), how], button: foodPath(x) }
      : { name: 'xtra_food_ready', header: v.name, params: [g.firstName, x.code, x.vendor, how], button: foodPath(x) },
    mail: { venue: v, doc: {
      preheader: how, title: `Order ${x.code} is ready.`, intro: `Hi ${g.firstName}, your order from ${x.vendor} is ready. ${how}`,
      rows, button: { label: 'Open my order', url },
    } },
  };
}

/** The vendor could not make it. Money paid online goes back by itself. */
export function foodCancelled(v: VenueLike, g: Person, x: FoodRef & { reason: string; refund: number; free: boolean }): GuestMessage {
  const url = `${app()}/${foodPath(x)}`, reason = x.reason && !/[.!?]$/.test(x.reason) ? `${x.reason}.` : x.reason, rows = foodRows(x);
  const line = [reason, x.refund ? `Your ${egp(x.refund)} goes back to the card or wallet you paid with, usually within 14 days.` : x.free ? 'You can pick something else instead.' : 'You have not been charged.'].filter(Boolean).join(' ').replace(/\s+/g, ' ');
  return {
    kind: 'food_cancelled', subject: `Order ${x.code} was cancelled · ${x.vendor}`,
    body: `Hi ${g.firstName}, we are sorry, your order was cancelled.\n\n${foodText(rows)}\n\n${line} ${url}`,
    wa: waOn('xtra_food_order_cancelled')
      ? { name: 'xtra_food_order_cancelled', header: v.name, params: [g.firstName, ...rows.map(([, t]) => t), line], button: foodPath(x) }
      : { name: 'xtra_food_cancelled', header: v.name, params: [g.firstName, x.vendor, x.code, line], button: foodPath(x) },
    mail: { venue: v, doc: {
      preheader: line, title: `Order ${x.code} was cancelled.`, intro: `Hi ${g.firstName}, sorry, ${x.vendor} had to cancel your order. ${line}`,
      rows, button: { label: 'Order something else', url },
    } },
  };
}
