/**
 * The second set of WhatsApp templates: a picture card on top (message-card.ts), one line
 * that says what happened, the details one under the other, and what to do next.
 * This list is the source of truth for the texts: docs/whatsapp-templates.md repeats it and
 * a test keeps the two the same. Each one replaces an older template, which keeps going
 * out until Meta approves the new one and its name is in WHATSAPP_NEW_TEMPLATES.
 *
 * Meta's rules that shape the texts: a value may not have line breaks, a text may not start
 * or end with a value, and "invitation" or "QR code" change the category.
 */
export type Template = {
  name: string; replaces: string; category: 'Utility' | 'Marketing';
  /** card = the picture from message-card.ts, venue = the venue's name as text, or the message's own picture or video. */
  header: 'card' | 'venue' | 'image' | 'video';
  body: string; samples: string[]; buttons?: { text: string; sample: string }[];
};

const PASS = { text: 'Open pass', sample: 'p/abc123' }, MAP = { text: 'Directions', sample: 'go/lumen-rooftop' };
const TICKET = { text: 'Open ticket', sample: 't/abc123' }, BOOK = { text: 'Book a table', sample: 'book/lumen-rooftop' };
const V = 'Lumen Rooftop', D = 'Sat 5 Dec', T = '10:00 PM', E = 'Afro Night', W = 'Sat 5 Dec, 10:00 PM', A = 'North Coast, Km 125';
/** Label and value lines, numbered from `from`. */
const lines = (from: number, ...labels: string[]) => labels.map((l, i) => `${l}: *{{${from + i}}}*`).join('\n');
const text = (...parts: string[]) => parts.join('\n\n');

const LIST: Template[] = [
  { name: 'xtra2_booking_received', replaces: 'xtra_booking_received', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, *{{2}}* received your booking request.', lines(3, 'Date', 'Time', 'Guests', 'Booking code'), 'We will message you here as soon as it is confirmed.'),
    samples: ['Nour', V, D, T, '4', 'AB12CD'], buttons: [{ text: 'Track booking', sample: 'b/AB12CD' }] },
  { name: 'xtra2_booking_deposit', replaces: 'xtra_booking_deposit', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, *{{2}}* accepted your booking. Please pay the deposit to confirm your table.', lines(3, 'Date', 'Time', 'Guests', 'Deposit', 'Pay by'), 'The deposit comes off your bill.'),
    samples: ['Nour', V, D, T, '4', 'EGP 1,000', 'Thu 3 Dec, 9:30 PM'], buttons: [{ text: 'Pay deposit', sample: 'b/AB12CD' }] },
  { name: 'xtra2_booking_confirmed', replaces: 'xtra_booking_pass', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, your table at *{{2}}* is confirmed.', lines(3, 'Date', 'Time', 'Guests', 'Booking code'), 'Please have your pass open on your phone when you arrive.'),
    samples: ['Nour', V, D, T, '4', 'AB12CD'], buttons: [PASS, MAP] },
  { name: 'xtra2_guest_pass', replaces: 'xtra_booking_pass', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, you are on the guest list at *{{2}}*.', lines(3, 'Date', 'Time'), 'Your pass is ready. Please have it open on your phone when you arrive.'),
    samples: ['Omar', V, D, T], buttons: [PASS, MAP] },
  { name: 'xtra2_booking_today', replaces: 'xtra_booking_reminder', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, this is a reminder of your booking at *{{2}}* today.', lines(3, 'Time', 'Guests', 'Booking code'), 'Please have your pass open on your phone when you arrive.'),
    samples: ['Nour', V, T, '4', 'AB12CD'], buttons: [PASS, MAP] },
  { name: 'xtra2_cancelled', replaces: 'xtra_booking_cancelled', category: 'Utility', header: 'venue',
    body: text('Hi {{1}}, your booking has been cancelled.', lines(2, 'Booking'), '{{3}}', 'If you have any questions, reply to this message.'),
    samples: ['Nour', W, 'Your EGP 1,000 deposit will be refunded to your card within 7 days.'], buttons: [{ text: 'See other dates', sample: 'book/lumen-rooftop' }] },

  { name: 'xtra2_ticket', replaces: 'xtra_ticket', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, your ticket is ready.', lines(2, 'Event', 'When', 'Where', 'Ticket'), 'Please have it open on your phone when you arrive.'),
    samples: ['Nour', E, W, A, 'VIP'], buttons: [TICKET, MAP] },
  { name: 'xtra2_ticket_wallet', replaces: 'xtra_ticket_wallet', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, your ticket is ready.', lines(2, 'Event', 'When', 'Where', 'Ticket'), 'Save it to your phone wallet so it is ready when you arrive.'),
    samples: ['Nour', E, W, A, 'VIP'], buttons: [{ text: 'Add to Wallet', sample: 'w/abc123' }, TICKET, MAP] },
  { name: 'xtra2_tickets', replaces: 'xtra_ticket_order', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, your {{2}} tickets are ready.', lines(3, 'Event', 'When', 'Where', 'Order'), 'Open them and share each one with its guest.'),
    samples: ['Nour', '4', E, W, A, '6JVFCS'], buttons: [{ text: 'Open tickets', sample: 'o/6JVFCS' }, MAP] },
  { name: 'xtra2_ticket_picture', replaces: 'xtra_ticket_qr', category: 'Utility', header: 'image',
    body: text('Hi {{1}}, your ticket is in the picture above.', lines(2, 'Event', 'When', 'Ticket'), 'Please show it at the door when you arrive.'),
    samples: ['Nour', E, W, 'VIP'] },
  ...(['image', 'video'] as const).map((m): Template => ({ name: `xtra2_invite_${m}`, replaces: `xtra_invite_${m}`, category: 'Utility', header: m,
    body: text('Hi {{1}}, your ticket from *{{2}}* is confirmed.', lines(3, 'Event', 'When'), '{{5}}', 'Open your ticket below and show it at the door.'),
    samples: ['Nour', V, E, W, 'Dress code is all white.'], buttons: [TICKET] })),
  { name: 'xtra2_event_reminder', replaces: 'xtra_event_reminder', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, this is a reminder of your ticket.', lines(2, 'Event', 'When', 'Where'), 'Please have your ticket open on your phone when you arrive.'),
    samples: ['Nour', E, W, A], buttons: [TICKET, MAP] },
  { name: 'xtra2_ticket_finish', replaces: 'xtra_ticket_finish', category: 'Marketing', header: 'card',
    body: text('Hi {{1}}, your order was not finished, so nothing was charged.', lines(2, 'Event', 'When'), 'Tickets are still available if you want to come.'),
    samples: ['Nour', E, W], buttons: [{ text: 'Get my tickets', sample: 'e/<event id>' }] },
  { name: 'xtra2_ticket_approved', replaces: 'xtra_ticket_approved', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, *{{2}}* approved your ticket request.', lines(3, 'Event', 'When', 'Tickets'), 'Please complete your payment to receive your tickets.'),
    samples: ['Nour', V, E, W, '2 tickets (VIP)'], buttons: [{ text: 'Pay now', sample: 'e/<event id>?req=AB12CD34EF' }] },
  { name: 'xtra2_ticket_declined', replaces: 'xtra_ticket_declined', category: 'Utility', header: 'venue',
    body: text('Hi {{1}}, an update on your ticket request. It could not be approved this time.', lines(2, 'Event', 'When'), '{{4}}', 'Nothing was charged. Thank you for your interest.'),
    samples: ['Nour', E, W, 'This night is now full.'] },
  { name: 'xtra2_waitlist_open', replaces: 'xtra_waitlist_open', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, an update on your waitlist request: a place is now open.', lines(2, 'Event', 'When'), 'Places are held for whoever completes the booking first.'),
    samples: ['Nour', E, W], buttons: [{ text: 'Get tickets', sample: 'e/<event id>' }] },

  { name: 'xtra2_table_ready', replaces: 'xtra_table_ready', category: 'Utility', header: 'venue',
    body: text('Hi {{1}}, your table is ready.', lines(2, 'Guests'), 'Please come to the host in the next 15 minutes so we can keep it for you.'),
    samples: ['Nour', '4'] },
  { name: 'xtra2_table_open', replaces: 'xtra_table_open', category: 'Utility', header: 'card',
    body: text('Hi {{1}}, an update on your waitlist request: a table is now available at *{{2}}*.', lines(3, 'Date', 'Guests'), 'It is held for whoever completes the booking first.'),
    samples: ['Nour', V, D, '4'], buttons: [{ text: 'Book table', sample: 'book/lumen-rooftop?date=2026-12-05' }] },
  { name: 'xtra2_refund', replaces: 'xtra_refund', category: 'Utility', header: 'venue',
    body: text('Hi {{1}}, your refund has been made.', lines(2, 'Amount', 'For', 'Reference'), '{{5}}', 'If you have any questions, reply to this message.'),
    samples: ['Nour', 'EGP 1,057', '2 tickets to Afro Night', 'Z43E7V', 'It goes back to the card or wallet you paid with. Banks usually show it within 5 to 14 days.'] },

  { name: 'xtra2_visit_thanks', replaces: 'xtra_visit_thanks', category: 'Marketing', header: 'card',
    body: text('Hi {{1}}, thank you for spending the night at *{{2}}*.', 'We hope to see you again soon.'), samples: ['Nour', V], buttons: [{ text: 'Book again', sample: BOOK.sample }] },
  { name: 'xtra2_birthday', replaces: 'xtra_birthday', category: 'Marketing', header: 'card',
    body: text('Hi {{1}}, your birthday is coming up.', '*{{2}}* would love to celebrate it with you. Book your table now.'), samples: ['Nour', V], buttons: [BOOK] },
  { name: 'xtra2_winback', replaces: 'xtra_winback', category: 'Marketing', header: 'card',
    body: text('Hi {{1}}, it has been a while.', '*{{2}}* would love to see you again. Your table is waiting.'), samples: ['Nour', V], buttons: [BOOK] },
  { name: 'xtra2_daily_report', replaces: 'xtra_daily_report', category: 'Utility', header: 'venue',
    body: text('Your account summary for {{1}}.', lines(2, 'Money in', 'Guests served', 'Tickets sold'), 'The full report is in your dashboard.'),
    samples: [D, 'EGP 84,200', '132', '96'] },
];

export const TEMPLATES: ReadonlyMap<string, Template> = new Map(LIST.map((t) => [t.name, t]));
