# WhatsApp templates

Create these in WhatsApp Manager → Message templates. For all of them:

- **Language:** English
- **Header:** Text, `{{1}}` (the venue name, sample `Lumen Rooftop`). Not for `xtra_login_code`.
- **Button:** Visit website, Dynamic, URL `https://hospitality.xtratickets.com/{{1}}`, with the sample path shown.
- **Marketing templates:** add the footer `Reply STOP to opt out`.

| Name | Category | Body | Body samples | Button text | Button sample |
|---|---|---|---|---|---|
| `xtra_login_code` | Authentication | (Meta writes it; "Copy code", security line, expiry 10 minutes) | 123456 | Copy code | |
| `xtra_booking_received` | Utility | Hi {{1}}, we received your booking request for {{2}} at {{3}}, {{4}} guests. We will confirm it shortly. | Nour · Sat 5 Dec · 10:00 PM · 4 | Track booking | b/AB12CD |
| `xtra_booking_deposit` | Utility | Hi {{1}}, your booking for {{2}} is accepted. Pay the {{3}} deposit to confirm your table. It comes off your bill on the night. | Nour · Sat 5 Dec · EGP 1,000 | Pay deposit | b/AB12CD |
| `xtra_booking_cancelled` | Utility | Hi {{1}}, your booking for {{2}} has been cancelled. {{3}} If you have any questions, reply to this message. | Nour · Sat 5 Dec · Your EGP 1,000 deposit will be refunded to your card within 7 days. | Choose another date | book/lumen-rooftop |
| `xtra_booking_pass` | Utility | Hi {{1}}, you are on the guest list for {{2}} at {{3}}. Your entry pass is ready, please show it at the door when you arrive. | Nour · Sat 5 Dec · 10:00 PM | Open pass | p/abc123 |
| `xtra_ticket` | Utility | Hi {{1}}, your {{4}} ticket for {{2}} on {{3}} is ready. Please show the QR code at the door when you arrive. | Nour · Afro Night · Sat 5 Dec, 10:00 pm · VIP | Open ticket | t/abc123 |
| `xtra_ticket_wallet` | Utility | Hi {{1}}, your {{4}} ticket for {{2}} on {{3}} is ready. Save it to your phone wallet and have it ready at the door when you arrive. | Nour · Afro Night · Sat 5 Dec, 10:00 pm · VIP | **Two buttons:** 1. Add to Wallet, 2. Open ticket | 1. w/abc123, 2. t/abc123 |
| `xtra_ticket_order` | Utility | Hi {{1}}, your {{2}} tickets for {{3}} on {{4}} are ready. Open them and share each one with its guest. | Nour · 4 · Afro Night · Sat 5 Dec, 10:00 pm | Open tickets | o/6JVFCS |
| `xtra_visit_thanks` | Marketing | Hi {{1}}, thank you for spending the night with us. We hope to see you again soon. | Nour | Book again | book/lumen-rooftop |
| `xtra_birthday` | Marketing | Hi {{1}}, your birthday is coming up and we would love to celebrate with you. Book your table now. | Nour | Book a table | book/lumen-rooftop |
| `xtra_winback` | Marketing | Hi {{1}}, it has been a while and we miss you. Come back this week, your table is waiting. | Nour | Book a table | book/lumen-rooftop |
| `xtra_ticket_finish` | Marketing | Hi {{1}}, your order for {{2}} on {{3}} was not finished, so nothing was charged. Tickets are still available if you want to come. | Nour · Afro Night · Sat 5 Dec, 10:00 pm | Get my tickets | e/<event id> |
| `xtra_event_reminder` | Utility | Hi {{1}}, this is a reminder of your ticket for {{2}} on {{3}}. The address is {{4}}. Please have your ticket ready at the door when you arrive. | Nour · Afro Night · Sat 5 Dec, 10:00 pm · North Coast, Km 125 | Open ticket | t/abc123 |
| `xtra_refund` | Utility | Hi {{1}}, we refunded {{2}} for your {{3}} (order {{4}}). It goes back to the card or wallet you paid with. Banks usually show it within 5 to 14 days. | Nour · EGP 1,057 · 2 tickets to Afro Night · Z43E7V | | |
| `xtra_waitlist_open` | Utility | Hi {{1}}, an update on your waitlist request for {{2}} on {{3}}: a place is now open. Places are held for whoever completes the booking first. | Nour · Afro Night · Sat 5 Dec, 10:00 pm | Get tickets | e/<event id> |
| `xtra_table_ready` | Utility | Hi {{1}}, your table for {{2}} guests is ready. Please come to the host in the next 15 minutes so we can keep it for you. | Nour · 4 | | |
| `xtra_table_open` | Utility | Hi {{1}}, an update on your waitlist request: a table for {{3}} guests is now available on {{2}}. It is held for whoever completes the booking first. | Nour · Sat 5 Dec · 4 | Book table | book/lumen-rooftop?date=2026-12-05 |
| `xtra_daily_report` | Utility | Your account summary for {{1}}: {{2}} came in, {{3}} guests were served and {{4}} tickets were sold. The full report is in your dashboard. | Sat 5 Dec · EGP 84,200 · 132 · 96 | | |
| `xtra_ticket_approved` | Utility | Hi {{1}}, your ticket request for {{2}} on {{3}} has been approved. Please complete your payment to receive your tickets. | Nour · Warehouse Sessions · Sat 5 Dec, 10:00 pm | Pay now | e/<event id>?req=AB12CD34EF |
| `xtra_ticket_declined` | Utility | Hi {{1}}, an update on your ticket request for {{2}}: it could not be approved this time. {{3}} Thank you for your interest. | Nour · Warehouse Sessions · Nothing was charged. | | |

Guests get one message per moment, on both WhatsApp and email: request received, deposit to pay (only when there is one), confirmed with their pass, cancelled or declined, refunded, and a waitlist place opening. The bill receipt goes by email only. `xtra_booking_pass` carries the booker's confirmation too, and `xtra_booking_cancelled` covers declined requests ({{3}} holds the reason and what happens to the deposit).

No longer used, safe to delete in Meta: `xtra_booking_accepted`, `xtra_deposit_paid`, `xtra_booking_declined`.

`xtra_booking_reminder` is used again, but only by venues that switch on *Remind guests on the day* (Settings → Fewer no-shows). Keep it approved. Body: `Hi {{1}}, this is a reminder of your booking tonight at {{2}}. Please have your entry pass ready at the door.` (samples Nour · 10:00 PM), button *Open pass* `p/abc123`.

The last three (refund, waitlist, morning report) are new. Until Meta approves them, those messages go by email only. Once approved, add their names to `WHATSAPP_NEW_TEMPLATES` in Dokploy, comma separated, for example `xtra_refund,xtra_waitlist_open,xtra_daily_report`, and redeploy.

`xtra_table_ready` and `xtra_table_open` are for the table waitlist (Settings → Waitlist, off by default). They are new too: until approved, the waitlist messages go by email only, and walk-ins without an email get nothing. Add both names to `WHATSAPP_NEW_TEMPLATES` once approved. Ticket transfers reuse the approved `xtra_ticket`.

`xtra_ticket_finish` is the reminder for unfinished orders (an event's Settings → *Remind guests who did not finish*, off by default). It only goes to guests who agreed to offers. Until it is approved and in `WHATSAPP_NEW_TEMPLATES`, the reminder goes by email only.

`xtra_event_reminder` is the reminder before an event (an event's Settings → *Remind guests before the event*, off by default). Not submitted yet. Until it is approved and in `WHATSAPP_NEW_TEMPLATES`, the reminder goes by email, and a guest with no email gets `xtra_ticket` again. Events that send the QR in the chat also send `xtra_ticket_qr` again.

A cancelled event needs no new template: it uses `xtra_booking_cancelled`, with {{2}} = the event and its date, and {{3}} = the venue's own line and what happens to the money.

## Invitations with a picture or video, and the QR in the chat (added 2026-12-12)

These three have a **media header** instead of the venue-name text header. When you create them in WhatsApp Manager, pick Header → Image (or Video) and upload any sample (the event poster, a short MP4, a QR picture). Each message sends its own picture or video.

| Name | Category | Header | Body | Body samples | Button text | Button sample |
|---|---|---|---|---|---|---|
| `xtra_invite_image` | Utility | Image | Hi {{1}}, your ticket from {{2}} for {{3}} on {{4}} is confirmed. Note from the venue: {{5}} Open your ticket below and show it at the door. | Nour · Lumen Rooftop · Sahel Closing Night · Mon 21 Dec, 9:00 pm · Dress code is all white. | Open ticket | t/abc123 |
| `xtra_invite_video` | Utility | Video | (same body as `xtra_invite_image`) | (same) | Open ticket | t/abc123 |
| `xtra_ticket_qr` | Utility | Image | Hi {{1}}, your ticket for {{2}} on {{3}} ({{4}}) is in the picture above. Please show it at the door when you arrive. | Nour · Sahel Closing Night · Mon 21 Dec, 9:00 pm · VIP | | |

- Submitted 2026-12-22. The first texts were reworded because Meta's category check read "invitation" as marketing and "QR code" as a login code. The parameters did not change.
- Header samples: a poster image for `xtra_invite_image`, a short MP4 for `xtra_invite_video`, a QR picture for `xtra_ticket_qr`.
- `{{5}}` is the venue's own message from the Invites screen (line breaks become spaces; empty = "Your ticket is free.").
- The invite button opens `t/<ticket>` for one ticket or `o/<order>` for several.
- `xtra_ticket_qr` goes after the ticket message on events set to *QR in chat* or *Both* (Event → Tickets on WhatsApp). Its picture is `/api/public/qr/<link token>.png`, which answers only for those events.
- Until each one is approved and listed in `WHATSAPP_NEW_TEMPLATES`, the old messages go instead: invitations go without the picture (the email still shows it), and *QR in chat* events still send the link so no guest is left without a ticket.

## Invitations answered inside the chat

Used once replies are connected (above) and `xtra_rsvp_chat` is listed in `WHATSAPP_NEW_TEMPLATES`. Each has **two Custom (quick reply) buttons**: 1. *Attending*, 2. *Not attending*. Body, the same for all three:

```
Dear {{1}},

*{{2}}* reserved a place for you at *{{3}}*.

When: {{4}}
Where: {{5}}

{{6}}

Please let us know if you are attending.
```

Samples: Nour · Lumen Rooftop · Sahel Closing Night · Mon 21 Dec, 9:00 pm · North Coast, Km 125 · Dress code is all white.

| Name | Category | Header |
|---|---|---|
| `xtra_rsvp_chat` | Utility | Text `{{1}}` (venue) |
| `xtra_rsvp_chat_image` | Utility | Image |
| `xtra_rsvp_chat_video` | Utility | Video |

What follows (the +1 question, the number, the guest's pass, the goodbye) are free messages, because the guest just wrote to us. Venues word them in Invites → Replies, with no approval. The +1 has not written to us, so their pass is `xtra_ticket_qr`.

## Invitations answered on a page (added 2026-12-24)

Used while replies are not connected, and by email always.


For events with *Ask guests to reply first* on (Invites → Replies). Each has **two buttons**, both Visit website, Dynamic, URL `https://hospitality.xtratickets.com/{{1}}`: 1. *Attending*, 2. *Not attending*. A tap opens the guest's reply page and answers straight away; the page then asks about a +1.

| Name | Category | Header | Body | Body samples | Button samples |
|---|---|---|---|---|---|
| `xtra_rsvp` | Utility | Text `{{1}}` (venue) | Hi {{1}}, a place is reserved for you at {{2}} on {{3}}. {{4}} Tap a button below to let us know if you are attending. | Nour · Sahel Closing Night · Mon 21 Dec, 9:00 pm · Dress code is all white. | 1. i/abc123/yes, 2. i/abc123/no |
| `xtra_rsvp_image` | Utility | Image | Hi {{1}}, {{2}} reserved a place for you at {{3}} on {{4}}. {{5}} Tap a button below to let us know if you are attending. | Nour · Lumen Rooftop · Sahel Closing Night · Mon 21 Dec, 9:00 pm · Dress code is all white. | (same) |
| `xtra_rsvp_video` | Utility | Video | (same body as `xtra_rsvp_image`) | (same) | (same) |

- Deploy the code before adding the names to `WHATSAPP_NEW_TEMPLATES`: the buttons open `/i/...`.
- Until `xtra_rsvp` is listed, these invitations go by email only, and staff are told so. Until the image or video one is listed, `xtra_rsvp` goes without the picture.
- After a yes, the guest and each +1 get `xtra_ticket_qr` (or the ticket link), each on their own number. With a *QR design* the picture in `xtra_ticket_qr` is the venue's own.

The code that fills them is in `src/modules/guest-messages.ts` and `src/modules/daily-report.ts`. A changed text must match there.

The declined, cancelled, pass, reminder and ticket texts were reworded when they were submitted, because Meta's category check read the first versions as marketing or as a login code. The parameters did not change.

The WhatsApp account also holds other brands' numbers, so the webhook only takes events whose `metadata.phone_number_id` is `WHATSAPP_PHONE_NUMBER_ID`.

## Event F&B (added 2026-12-24)

Submitted to Meta on 2026-12-24 with the texts below. Header is the venue name, like the others.

| Name | Category | Body | Body samples | Button text | Button sample |
|---|---|---|---|---|---|
| `xtra_food_received` | Utility | Hi {{1}}, we received your order {{2}} at {{3}}. We will message you when it is ready. | Nour · 4821 (The Grill), 7730 (Fresh Juice) · Sahel Food Festival | See order | f/sahel-food-festival-ab12?o=abc123 |
| `xtra_food_ready` | Utility | Hi {{1}}, your order {{2}} from {{3}} is ready now. {{4}} Thank you for ordering with us. | Nour · 4821 · The Grill · Please show this number at the stand to pick it up. | See order | f/sahel-food-festival-ab12?o=abc123 |
| `xtra_food_cancelled` | Utility | Hi {{1}}, {{2}} had to cancel your order {{3}}. {{4}} Thank you for understanding. | Nour · The Grill · 4821 · Something ran out. Your EGP 220 goes back to the card or wallet you paid with, usually within 14 days. | See order | f/sahel-food-festival-ab12?o=abc123 |

Meta refuses a text with too many variables for its length, so the ready message has a few more words than the first draft. The parameters did not change.

### Event F&B, with the whole order

These replace the three above once approved and listed in `WHATSAPP_NEW_TEMPLATES`; until then the ones above keep going out. All are Utility, header `{{1}}` = the venue, button *See order* to `{{1}}` like above. An order from two vendors sends one message for each, because each vendor has its own order numbers.

`xtra_food_order_received` (Nour · 12 · The Grill · 2 x Classic burger, 1 x Fries · EGP 320, pay when you pick it up)

```
Hi {{1}}, your order is confirmed.

*Order number: {{2}}*
Vendor: {{3}}
Items: {{4}}
Total: {{5}}

We will message you here as soon as it is ready.
```

`xtra_food_order_ready` (Nour · 12 · The Grill · 2 x Classic burger, 1 x Fries · Please show this number at the stand to pick it up.)

```
Hi {{1}}, your order is ready.

*Order number: {{2}}*
Vendor: {{3}}
Items: {{4}}

{{5}} Thank you for ordering with us.
```

`xtra_food_order_cancelled` (Nour · 12 · The Grill · 2 x Classic burger, 1 x Fries · Something ran out. You have not been charged.)

```
Hi {{1}}, we are sorry, your order was cancelled.

*Order number: {{2}}*
Vendor: {{3}}
Items: {{4}}

{{5}} Thank you for understanding.
```

Add the names to `WHATSAPP_NEW_TEMPLATES` once approved. Until then guests follow the order on the page (and by email when we have one), and the sign-in code still comes by WhatsApp with `xtra_login_code`.

## The new look (added 2026-12-28)

Not submitted to Meta yet. Every message now has a picture card on top (or the venue's name), one line that says what happened, the details one under the other, and buttons. The list lives in `src/modules/wa-templates.ts`; a test keeps this page the same.

- Language English. Buttons are *Visit website*, Dynamic, URL `https://hospitality.xtratickets.com/{{1}}`, in this order.
- Deploy the code first, then add each name to `WHATSAPP_NEW_TEMPLATES` once Meta approves it. Keep the older names there: until its new one is listed, the older template keeps going out, one by one.
- The picture is drawn by us from a signed link (`/api/public/card.jpg?k=...`): the venue's logo and colour, the date or event, and the event's poster or the venue's photo.
- *Directions* opens `/go/<venue>`, which sends the guest to the venue's map link, or to a map search for its address.
- `xtra2_booking_today` takes the place of `xtra_booking_reminder`, which was deleted in Meta on 2026-11-27.
- `xtra2_event_reminder` and `xtra2_ticket_finish` replace two that were never submitted, so submit only the new ones.
- The Marketing ones have the footer `Reply STOP to opt out`.

### `xtra2_booking_received`

Utility. Replaces `xtra_booking_received`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, *{{2}}* received your booking request.

Date: *{{3}}*
Time: *{{4}}*
Guests: *{{5}}*
Booking code: *{{6}}*

We will message you here as soon as it is confirmed.
```

Samples: Nour · Lumen Rooftop · Sat 5 Dec · 10:00 PM · 4 · AB12CD

Buttons: 1. *Track booking* `b/AB12CD`

### `xtra2_booking_deposit`

Utility. Replaces `xtra_booking_deposit`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, *{{2}}* accepted your booking. Please pay the deposit to confirm your table.

Date: *{{3}}*
Time: *{{4}}*
Guests: *{{5}}*
Deposit: *{{6}}*
Pay by: *{{7}}*

The deposit comes off your bill.
```

Samples: Nour · Lumen Rooftop · Sat 5 Dec · 10:00 PM · 4 · EGP 1,000 · Thu 3 Dec, 9:30 PM

Buttons: 1. *Pay deposit* `b/AB12CD`

### `xtra2_booking_confirmed`

Utility. Replaces `xtra_booking_pass`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your table at *{{2}}* is confirmed.

Date: *{{3}}*
Time: *{{4}}*
Guests: *{{5}}*
Booking code: *{{6}}*

Please have your pass open on your phone when you arrive.
```

Samples: Nour · Lumen Rooftop · Sat 5 Dec · 10:00 PM · 4 · AB12CD

Buttons: 1. *Open pass* `p/abc123`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_guest_pass`

Utility. Replaces `xtra_booking_pass`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, you are on the guest list at *{{2}}*.

Date: *{{3}}*
Time: *{{4}}*

Your pass is ready. Please have it open on your phone when you arrive.
```

Samples: Omar · Lumen Rooftop · Sat 5 Dec · 10:00 PM

Buttons: 1. *Open pass* `p/abc123`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_booking_today`

Utility. Replaces `xtra_booking_reminder`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, this is a reminder of your booking at *{{2}}* today.

Time: *{{3}}*
Guests: *{{4}}*
Booking code: *{{5}}*

Please have your pass open on your phone when you arrive.
```

Samples: Nour · Lumen Rooftop · 10:00 PM · 4 · AB12CD

Buttons: 1. *Open pass* `p/abc123`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_cancelled`

Utility. Replaces `xtra_booking_cancelled`. Header: Text `{{1}}` (venue name, sample `Lumen Rooftop`).

```
Hi {{1}}, your booking has been cancelled.

Booking: *{{2}}*

{{3}}

If you have any questions, reply to this message.
```

Samples: Nour · Sat 5 Dec, 10:00 PM · Your EGP 1,000 deposit will be refunded to your card within 7 days.

Buttons: 1. *See other dates* `book/lumen-rooftop`

### `xtra2_ticket`

Utility. Replaces `xtra_ticket`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your ticket is ready.

Event: *{{2}}*
When: *{{3}}*
Where: *{{4}}*
Ticket: *{{5}}*

Please have it open on your phone when you arrive.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM · North Coast, Km 125 · VIP

Buttons: 1. *Open ticket* `t/abc123`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_ticket_wallet`

Utility. Replaces `xtra_ticket_wallet`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your ticket is ready.

Event: *{{2}}*
When: *{{3}}*
Where: *{{4}}*
Ticket: *{{5}}*

Save it to your phone wallet so it is ready when you arrive.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM · North Coast, Km 125 · VIP

Buttons: 1. *Add to Wallet* `w/abc123`, 2. *Open ticket* `t/abc123`, 3. *Directions* `go/lumen-rooftop`

### `xtra2_tickets`

Utility. Replaces `xtra_ticket_order`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your {{2}} tickets are ready.

Event: *{{3}}*
When: *{{4}}*
Where: *{{5}}*
Order: *{{6}}*

Open them and share each one with its guest.
```

Samples: Nour · 4 · Afro Night · Sat 5 Dec, 10:00 PM · North Coast, Km 125 · 6JVFCS

Buttons: 1. *Open tickets* `o/6JVFCS`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_ticket_picture`

Utility. Replaces `xtra_ticket_qr`. Header: Image.

```
Hi {{1}}, your ticket is in the picture above.

Event: *{{2}}*
When: *{{3}}*
Ticket: *{{4}}*

Please show it at the door when you arrive.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM · VIP

### `xtra2_invite_image`

Utility. Replaces `xtra_invite_image`. Header: Image.

```
Hi {{1}}, your ticket from *{{2}}* is confirmed.

Event: *{{3}}*
When: *{{4}}*

{{5}}

Open your ticket below and show it at the door.
```

Samples: Nour · Lumen Rooftop · Afro Night · Sat 5 Dec, 10:00 PM · Dress code is all white.

Buttons: 1. *Open ticket* `t/abc123`

### `xtra2_invite_video`

Utility. Replaces `xtra_invite_video`. Header: Video.

```
Hi {{1}}, your ticket from *{{2}}* is confirmed.

Event: *{{3}}*
When: *{{4}}*

{{5}}

Open your ticket below and show it at the door.
```

Samples: Nour · Lumen Rooftop · Afro Night · Sat 5 Dec, 10:00 PM · Dress code is all white.

Buttons: 1. *Open ticket* `t/abc123`

### `xtra2_event_reminder`

Utility. Replaces `xtra_event_reminder`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, this is a reminder of your ticket.

Event: *{{2}}*
When: *{{3}}*
Where: *{{4}}*

Please have your ticket open on your phone when you arrive.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM · North Coast, Km 125

Buttons: 1. *Open ticket* `t/abc123`, 2. *Directions* `go/lumen-rooftop`

### `xtra2_ticket_finish`

Marketing. Replaces `xtra_ticket_finish`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your order was not finished, so nothing was charged.

Event: *{{2}}*
When: *{{3}}*

Tickets are still available if you want to come.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM

Buttons: 1. *Get my tickets* `e/<event id>`

### `xtra2_ticket_approved`

Utility. Replaces `xtra_ticket_approved`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, *{{2}}* approved your ticket request.

Event: *{{3}}*
When: *{{4}}*
Tickets: *{{5}}*

Please complete your payment to receive your tickets.
```

Samples: Nour · Lumen Rooftop · Afro Night · Sat 5 Dec, 10:00 PM · 2 tickets (VIP)

Buttons: 1. *Pay now* `e/<event id>?req=AB12CD34EF`

### `xtra2_ticket_declined`

Utility. Replaces `xtra_ticket_declined`. Header: Text `{{1}}` (venue name, sample `Lumen Rooftop`).

```
Hi {{1}}, an update on your ticket request. It could not be approved this time.

Event: *{{2}}*
When: *{{3}}*

{{4}}

Nothing was charged. Thank you for your interest.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM · This night is now full.

### `xtra2_waitlist_open`

Utility. Replaces `xtra_waitlist_open`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, an update on your waitlist request: a place is now open.

Event: *{{2}}*
When: *{{3}}*

Places are held for whoever completes the booking first.
```

Samples: Nour · Afro Night · Sat 5 Dec, 10:00 PM

Buttons: 1. *Get tickets* `e/<event id>`

### `xtra2_table_ready`

Utility. Replaces `xtra_table_ready`. Header: Text `{{1}}` (venue name, sample `Lumen Rooftop`).

```
Hi {{1}}, your table is ready.

Guests: *{{2}}*

Please come to the host in the next 15 minutes so we can keep it for you.
```

Samples: Nour · 4

### `xtra2_table_open`

Utility. Replaces `xtra_table_open`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, an update on your waitlist request: a table is now available at *{{2}}*.

Date: *{{3}}*
Guests: *{{4}}*

It is held for whoever completes the booking first.
```

Samples: Nour · Lumen Rooftop · Sat 5 Dec · 4

Buttons: 1. *Book table* `book/lumen-rooftop?date=2026-12-05`

### `xtra2_refund`

Utility. Replaces `xtra_refund`. Header: Text `{{1}}` (venue name, sample `Lumen Rooftop`).

```
Hi {{1}}, your refund has been made.

Amount: *{{2}}*
For: *{{3}}*
Reference: *{{4}}*

{{5}}

If you have any questions, reply to this message.
```

Samples: Nour · EGP 1,057 · 2 tickets to Afro Night · Z43E7V · It goes back to the card or wallet you paid with. Banks usually show it within 5 to 14 days.

### `xtra2_visit_thanks`

Marketing. Replaces `xtra_visit_thanks`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, thank you for spending the night at *{{2}}*.

We hope to see you again soon.
```

Samples: Nour · Lumen Rooftop

Buttons: 1. *Book again* `book/lumen-rooftop`

### `xtra2_birthday`

Marketing. Replaces `xtra_birthday`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, your birthday is coming up.

*{{2}}* would love to celebrate it with you. Book your table now.
```

Samples: Nour · Lumen Rooftop

Buttons: 1. *Book a table* `book/lumen-rooftop`

### `xtra2_winback`

Marketing. Replaces `xtra_winback`. Header: Image (the picture card; sample: any 1200 x 628 JPG).

```
Hi {{1}}, it has been a while.

*{{2}}* would love to see you again. Your table is waiting.
```

Samples: Nour · Lumen Rooftop

Buttons: 1. *Book a table* `book/lumen-rooftop`

### `xtra2_daily_report`

Utility. Replaces `xtra_daily_report`. Header: Text `{{1}}` (venue name, sample `Lumen Rooftop`).

```
Your account summary for {{1}}.

Money in: *{{2}}*
Guests served: *{{3}}*
Tickets sold: *{{4}}*

The full report is in your dashboard.
```

Samples: Sat 5 Dec · EGP 84,200 · 132 · 96

## Replies and read receipts

An XTRA admin connects them on the XTRA admin screen (*Answer invitations inside WhatsApp* → *Connect replies*). Nothing is set in the Meta dashboard and no App secret is needed.

- Connecting sets the address of **our phone number only** (`webhook_configuration.override_callback_uri`) to `/webhooks/whatsapp/<secret>`. The Meta app and the WhatsApp account are shared with other brands, so their address is never changed.
- The address that got the number's events before is kept, and everything that is not an answer to one of our invitations, or a receipt for one of our messages, is passed on to it unchanged, with Meta's own signature. If that system is down we ask Meta to send the call again.
- Messages from people we never wrote to are passed on and not stored here.
- *Disconnect* removes the number's address, so events go back to the shared one.
- With `WHATSAPP_APP_SECRET` set, the signature is checked too.

`xtra_ticket_approved` and `xtra_ticket_declined` are for events with *Approve guests before they pay* on. Until Meta approves them, approved and declined guests are told by email only (the request-received message is always email only). Add both names to `WHATSAPP_NEW_TEMPLATES` once approved.

`xtra_ticket_wallet` replaces `xtra_ticket` once it is approved and listed in `WHATSAPP_NEW_TEMPLATES` (needs Apple or Google Wallet set up). *Add to Wallet* opens `/w/<ticket>`: the guest logs in with their WhatsApp number if they have not yet, and the phone's own wallet opens. Keep `xtra_ticket` approved, it is the fallback. Orders with several tickets still use `xtra_ticket_order`; each ticket's page has the wallet buttons.
