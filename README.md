# XTRA platform

The backend and web app for XTRA, a hospitality system sold to venues in Egypt: reservations
with a seat map, door check-in, ordering and bills, white-label ticketing, promo
codes, payments, guest accounts, community tiers and WhatsApp/email marketing.

Stack: Node.js 22, TypeScript, Fastify, PostgreSQL (Drizzle ORM), Zod, Vitest.

## Run it

```bash
cp .env.example .env
docker compose up -d        # or any Postgres 16
npm install
npm run seed                # creates the XTRA admin and a demo venue "lumen-rooftop"
npm run dev                 # http://localhost:3000
```

Open http://localhost:3000 and sign in with the XTRA admin (`SUPER_ADMIN_EMAIL` /
`SUPER_ADMIN_PASSWORD`, `admin@xtra.eg` / `admin1234` by default).

## The web app (`web/`)

One page, no build step, served by the same server:

| Address | Who | What |
| --- | --- | --- |
| `/` | Staff | Floor, bookings, door scanner, orders and bills, kitchen and bar screen, F&B, events, marketing, guests, community, booking page, floor map, settings |
| `/book/:slug` | Guests | Booking page of a venue |
| `/b/:code` | Guests | Booking status, deposit payment, QR pass |
| `/e/:eventId` | Guests | Ticket page: seat map (theatre rows, standing, tables or a mix), 10-minute hold from the first pick, promo code, Paymob checkout |
| `/o/:code` | Guests | Ticket order: payment status and every ticket |
| `/t/:token`, `/p/:token` | Guests | One ticket or booking pass with its QR |
| `/me` | Guests | Account, signed in with a WhatsApp code |
| `/pl/:token` | Promoters | Their private guest list page: add names for tonight or tomorrow, see who came and what they earned this month |

Staff screens show what each role may use. Built-in roles: owner and manager
(everything), door (floor, bookings, door), waiter (floor, orders). A venue can
also make its own roles and pick exactly which screens they open.

**XTRA admin** (super admins only, in the staff app): create venues with their
owner account, switch modules on or off per venue (reservations, ordering,
tickets, marketing, guest list, community), build roles and add accounts.
Every `/venues/:id/...` route is checked against `src/lib/access.ts` (screen
permission + venue module), and guest pages of a module that is off return 404. The QR libraries are vendored in
`web/vendor` (MIT).

Tests need a database called `xtra_test` (`createdb xtra_test`), then `npm test`.

Without Paymob / WhatsApp / email keys everything still works: payments open a
built-in test checkout at `/dev/pay/:id`, and messages are saved to the
`messages` table instead of being sent. Add keys in `.env` to go live.

## Rules the code follows

- Money is integer piastres (EGP 1 = 100). Percentages are basis points (5% = 500).
- Each venue is a tenant; staff only see venues they belong to. Roles: owner, manager, door, waiter. XTRA admins see everything.
- Guests are one profile per phone number across the platform. What a venue knows about them (tags, visits, spend, points) is per venue.
- **Table bill**: items, plus a top-up to the area's minimum spend, plus service (12% default) on that, plus VAT (14%) on base + service, minus the paid deposit.
- **Tickets**: promo % comes off the ticket price, the booking fee (platform default 5%, editable by XTRA admins, can be overridden per venue or event) is on the discounted price, and 14% VAT is on the fee only. A 100% code makes the order free.
- **Holds**: the first seat a guest taps holds it for 10 minutes; adding or dropping seats keeps the same clock. Other guests see held seats as "on hold". Expired holds free the seats and the promo use (a sweeper runs every 20 seconds).
- **Prices that change by themselves** (an event's Tickets tab, *Early price*): each ticket type can have up to 6 prices before the regular one. Each ends on a date, after a number is sold, or whichever comes first. The number counts orders bought or being paid for, not invitations. An order that crosses a price pays each ticket at its own price, and a refund can bring an earlier price back (`priceNow` and `priceRuns` in `src/lib/pricing.ts`).
- **Add-ons** (Tickets tab): parking, drinks, anything sold with the ticket, with an optional stock. They carry the booking fee but no promo discount, count as the venue's sales, and show at the door as *Hand over* until someone presses *Given*.
- **Sell at the door** (an event's Settings, off by default): anyone with the Door screen sells tickets for cash, card machine or InstaPay. No booking fee, and no `payments` row, so the money is not in what XTRA owes the venue.
- **Unfinished orders** (an event's Settings, off by default): a guest who reached the payment page and left gets one message, 30 minutes or more after the hold ended, between 10 AM and 11 PM, and only if they agreed to offers (`src/modules/unfinished.ts`).
- **Ad tracking** (Settings → Venue): the venue's own Meta and TikTok pixels run on its `/e/` and `/o/` pages only (`web/pixels.js`). PageView, ViewContent, InitiateCheckout and Purchase with the amount; no personal details.
- **Corporate / private events**: switch an event to *Invitation only* and nothing is sold. Sections can be *free seating* (sit anywhere in the section) or own seats. Invite one person to a zone or a seat picked on the map, or paste a list: own-seat sections hand out the next free seats row by row (`POST /venues/:id/events/:eventId/invites/bulk`).
- **The menu**: screens that belong together share one item and show as tabs under its heading (`HUBS` and `SETS` in `web/app.js`): *Guests* holds Promoters and Community, *Messages* holds Marketing, *Settings* holds the venue's settings, Booking page and Floor map. Each tab still needs its own permission.
- **One page per event**: Overview, Guests (buyers, requests, waitlist), Invites, Food, Tickets and Settings are tabs of the event. *Invites* and *Event F&B* stay in the menu too and open the same things. Food set up in Event F&B is tied to an event with `eventId` (`PATCH /venues/:id/food-events/:id`).
- **Staff sign-in**: 10 wrong passwords for an account from one address, or 60 from one address, block it for 15 minutes.
- **Replies to invitations** (Invites → Replies, per event, off by default): the invitation has two buttons, *Attending* and *Not attending* (`/i/:token`). After *Attending* the guest says if they bring anyone (0 to 5, or a number per guest) and gives each +1's WhatsApp number; then the guest and each +1 get their own QR on their own number. *Not attending* frees the place. Guests who stop before the +1 question get their QR after 10 minutes. The words, a reply deadline and whether the +1's name is asked are set per event, and staff can answer for a guest. The guest's place is held from the invitation; a +1 takes one when added.
- **QR design** (Invites → QR design, per event): the venue's own picture with the QR, guest name and ticket type placed by dragging. It is what guests get in the chat and see on their ticket (`src/modules/ticket-design.ts`).
- **Passes**: every ticket QR is tied to its seat, table or standing zone. Opening the pass shows the map with a walking route from the entrance.
- **Kitchen and bar**: each menu item goes to the kitchen or the bar. One *Send* from a waiter is one ticket number; the Kitchen screen shows it once per station, oldest first, turning yellow after 10 minutes and red after 20. *Ready* shows on the waiter's order. A device can print every new ticket (80 mm); Chrome started with `--kiosk-printing` prints without a dialog. Every venue gets a ready-made *Kitchen* role that only opens this screen.
- **Sharing**: Booking page → *Share* gives one link per place (`?src=instagram|google|whatsapp|tiktok|qr|website`), a QR PNG and a website button (`<script src="/embed.js" data-venue="slug">`, optional `data-label`, `data-color`, `data-inline`). The booking's source is saved and Reports show where bookings come from. `/book/:slug` and `/e/:id` are served with their own title, preview picture and schema.org data (Restaurant + ReserveAction, Event) so links look right on WhatsApp, Instagram and Google. Reserve with Google itself needs Google's partner program; until then the Google link goes in the Business Profile's booking link.
- **Fewer no-shows** (Settings, all off by default): a reminder on the day (2, 3 or 5 hours before, WhatsApp `xtra_booking_reminder` + email with a cancel link), at 6 AM confirmed bookings nobody checked in for become no-shows, and a guest with 2/3/5 no-shows is blocked from booking (blocked guests show under Guests → Blocked; untag to unblock). Guests can cancel from `/b/:code` (`POST /public/bookings/:code/cancel`) unless they paid a deposit.
- **Promoters**: each has a link code. A booking or ticket order made from `/book/:slug?ref=CODE` or `/e/:id?ref=CODE` is theirs. Their guest list names show at the door. Commission is per guest who came in (booked guests who arrived, names checked in, tickets sold) or a % of what their guests spent (table bills + ticket sales).
- **XTRA billing**: each venue has a plan (monthly price, Trial / Active / Paused). On the 1st XTRA invoices every active venue (price + 14% VAT, number `XTRA-YYYYMM-NNN`), emails it with a Paymob pay link, and the owner sees it under Settings → *Plan and invoices*. Money guests pay online (deposits, tickets, bills; booking fees stay with XTRA, minus refunds) is the venue's settlement; Admin records each payout and both sides see what is still owed.
- **Split bills**: a bill can be paid in parts: split evenly, by items (service and VAT shared the same way), or any amount, each part by its own method. It closes when the parts reach the total and the table is free. Every bill keeps its payments in `tab_payments`, and reports count money by method from there.
- **End of night** (Orders → End of night, needs Reports): money in by method for the night (until 6 AM), bills still open, items removed after they were sent, and a cash count that shows short/over. Each close is saved (`shift_closes`) and can be printed.
- **F&B** (its own screen, for roles with Settings): the night's orders with where each came from (waiter or table QR) and its status, best sellers and sales per vendor; and in its other tabs the menu, vendors, stock, and *Table QR*: the settings of table ordering, the QR cards to print and a live preview of the guest menu page. Numbers come from `GET /venues/:id/fnb?night=`.
- **Extras**: a menu item can have sets of extras (pick one, must pick one, or pick any), each choice with its own price. The price is added to the line and copied onto the bill.
- **Guest profiles and VIPs**: each guest's profile shows visits, total spend (bills and tickets), spend per visit, average bill, first visit, bookings kept vs cancelled, no-shows, what they usually order, recent bills and ticket orders. Guests get the VIP tag by themselves at 10 visits or EGP 25,000 (Settings → VIP guests, both editable, on by default). Each guest is tagged once: if staff take the tag off, it stays off. A ticket scan counts a visit (once a night).
- **Packages**: reservations, invitations and tickets (`ticketing`) and food and drinks (`ordering`) each work alone or together. Switch them per venue in XTRA admin → venue → Package. The Floor needs reservations or food and drinks; the Door needs reservations or tickets. What is off is hidden from staff and refused by the API. Without food and drinks, seating a booking opens no bill, and staff tap *They left, free the table* instead.
- **Sittings** (Settings → Sittings): named parts of a night, like Iftar and Suhoor, with a first and last date. On those nights guests pick a sitting instead of a time, and each table can be booked once per sitting. A sitting can set its own minimum and deposit per guest (empty = the area's) and can require a set menu for every guest. Sittings on the same nights can't overlap. A sitting with bookings can be switched off but not deleted.
- **A host's guests at the host's tables** (a booking, *Invite guests to this booking*): for a company that books an iftar and invites people to it. The booking can hold several tables (`extraTables`, one bill on the main one; a QR order from any of them reaches the same bill and the kitchen sees which table). Staff paste names and numbers or use a sheet; each guest is asked Attending / Not attending and for a +1, in the WhatsApp chat or on `/i/<token>`, and then gets a pass that says their table. Everyone who has not said no holds a place, up to the size of the booking and the chairs at its tables; a +1 sits with their guest. When the booking changes tables, its guests move and their passes follow. Per booking: the invitation's title and message, how many a guest may bring, ask first or send the pass straight away, and whether the host can invite from their own booking page (`/b/<code>`, after a WhatsApp sign in). It needs only the reservations package and uses templates that are already approved (`xtra_rsvp*`, `xtra_booking_pass`, `xtra_booking_cancelled`).
- **Set menus** (Settings → Set menus): a price per guest, picked with the booking. The name and price are copied onto the booking, so later changes don't touch it. When the table is seated they go on its first bill, ready for the waiter to send to the kitchen; with food and drinks off they stay on the booking only.
- **How far ahead guests book**: 7 nights unless the venue changes it. A sitting with a last date opens all its nights at once.
- **Table waitlist** (Settings → Waitlist, off by default): full nights show *Join the waitlist* on the booking page; the door adds walk-ins (Door or Floor → Waitlist). When a booking is cancelled, declined or a no-show, or a bill is paid and the table frees, the first guest waiting for that night whose party fits gets one WhatsApp + email (`xtra_table_open` with a booking link, or `xtra_table_ready` for walk-ins). A guest who books leaves the list.
- **Door**: the Door screen shows how many people are inside now, live on every door phone: scanned passes, tickets and guest list names, plus walk-ins counted with **+**, minus people out (**−**), against the venue's capacity. Guests turned away are logged with why. With *Check ID at the door* on, a scan first shows the name, VIP, visits and age (when known) and lets the guest in only after *ID matches*. Every QR works once.
- **Ticket transfer**: a guest who can't go opens their ticket and taps *Send to a friend*, confirms with a WhatsApp code sent to the number on the ticket, and types the friend's name and number. The ticket moves to the friend with a new QR, the old QR and its wallet pass stop working (the door says who has it now), and the buyer's order page no longer shows it. Once per ticket, before the event starts; invitations can't be sent on. Events can switch it off; managers can still change a name (`POST /venues/:id/events/:eventId/tickets/:ticketId/transfer`).
- **Entry at the door** (per event): QR (default), NFC or Both. NFC is a card or wristband linked to a guest on the Door screen (read by an Android phone in Chrome or a USB reader), or the guest's phone wallet once Apple and Google approve it. NFC only: tickets show no QR and a scanned QR is refused; finding a guest by name always works. Setup: `docs/nfc-setup.md`. `android/` is XTRA Door, the Android scanner app that reads Google Wallet tickets, cards, wristbands and QR.
- **Cancel an event** (event → Settings → *Cancel this event*, cannot be undone): sales stop and every QR stops working at once, then each paid order is refunded in full (booking fee included, as the refund policy says) and each guest gets one message by WhatsApp and email. Money paid at the door is listed for the venue to give back itself. Orders where someone already came in are told but not refunded; staff decide on each. A refund that does not go through is never retried by itself: it shows on the event page with the reason and *Try again*. The work survives a restart, and an order paid in the moment of cancelling is refunded within a minute (`src/modules/event-cancel.ts`).
- **Reminder before an event** (event → Settings, off by default): the day before, 6 or 3 hours before, everyone with a ticket gets one message with the time, the place and their ticket. Not between midnight and 10 AM, not to guests who got their ticket after it was due, and again if the event moves (`src/modules/event-reminders.ts`).
- **Marketing** only reaches guests who opted in on that channel (Law 151/2020).

## API map

All under `/api`. Staff send `Authorization: Bearer <token>` from `/auth/login`.

| Area | Endpoints |
| --- | --- |
| Sign in | `POST /auth/login`, `GET /auth/me`, guest: `POST /guest/otp`, `POST /guest/verify`, `GET/PATCH /guest/me` |
| XTRA admin | `GET/PUT /admin/settings` (booking fee, VAT on fees), `GET/POST /admin/venues` (onboard venue + owner) |
| Settings | `GET/PATCH /venues/:id`, staff `GET/POST/DELETE /venues/:id/staff`, time slots `GET/PUT /venues/:id/slots`, `GET/POST/PATCH/DELETE /venues/:id/sittings` and `/set-menus` |
| Floor map | `GET/PUT /venues/:id/floor` (whole map: zones, tables, sofas, chairs, bar, DJ...), `PATCH /venues/:id/floor/:itemId` (switch a chair on/off) |
| Bookings | `GET/POST /venues/:id/reservations`, `.../:rid/accept`, `/decline`, `/table`, `/cancel`, `/no-show`, `/complete`, live map `GET /venues/:id/tonight` |
| Door | `POST /venues/:id/checkin` with the QR token (booking passes and tickets) |
| Ordering | menu `GET/POST/PATCH /venues/:id/menu` (station kitchen/bar, extras), bills `GET/POST /venues/:id/tabs`, `.../:tabId/items` (with extras and a note), `/send` (one ticket number), `/remove`, `/items/:itemId/void`, `/pay` |
| Event F&B | many vendors at one event, separate from the venue's own F&B (feature `event_food`). Guest page `/f/:slug` (`web/food.*`, sign-in by WhatsApp number). An event is paid, or free with limits for each guest by type (food, drink, dessert, in total), counted by number over the whole event; each vendor and each section of its menu can have a limit too (`PUT .../food-events/:id/limits`): `GET /public/food/:slug`, `GET/POST .../orders`, `GET /public/food-order/:token`, `POST .../pay`; every vendor counts its own orders (1, 2, 3), and the guest, the vendor and the WhatsApp message show the same number; vendor screen `/v/:token` (`web/vendor.*`, private link, no account): `GET /vendor/:token`, `POST .../status`, `.../orders/:id/move`, `.../orders/:id/cancel`, `.../items`; staff `GET/POST/PATCH/DELETE /venues/:id/food-events`, `.../:id/vendors`, `.../vendors/:vendorId/new-link`, `.../orders/:orderId/cancel`, `.../refund` |
| Table QR | guest menu website `/q/:token` (`web/table.*`): `GET /public/table/:token`, `/live`, `POST .../order`, `/call`, `/bill`, `/pay` (all or a share); staff `GET /venues/:id/table-calls`, `POST .../:callId/done`; vendors `GET/POST/PATCH/DELETE /venues/:id/vendors`, `POST .../:vendorId/status` |
| Split bills and end of night | `POST .../tabs/:tabId/payments` `{method, amount, label}` (closes the bill when the parts reach the total), `DELETE .../payments/:paymentId` (managers), `GET /venues/:id/shift?night=`, `POST .../shift/close` `{countedCash, note}`, `GET .../shift/history` |
| Promoters and guest list | `GET/POST /venues/:id/promoters`, `PATCH .../:promoterId` (code, commission, active, `newLink`), `GET/POST /venues/:id/guestlist?night=`, `DELETE .../:entryId`, `POST .../:entryId/checkin`; promoter page `GET /public/promoter/:token`, `POST/DELETE .../guests` |
| XTRA billing | Admin: `GET /admin/billing`, `PUT /admin/venues/:id/plan`, `GET /admin/venues/:id/billing`, `POST .../invoices`, `POST /admin/invoices/:id/status`, `POST/DELETE .../payouts`; owner: `GET /venues/:id/billing`, `POST .../billing/invoices/:invoiceId/pay` |
| Kitchen and bar | `GET /venues/:id/kitchen?station=kitchen\|bar\|all` (open tickets + ready in the last 20 min), `POST .../kitchen/:ticketNo/ready` `{station, ready}` |
| Events | `GET/POST/PATCH /venues/:id/events`, seat map `PUT .../:eventId/map`, `GET .../sales`, `GET .../tickets` |
| Cancel an event | `GET /venues/:id/events/:eventId/cancel` (what will happen, then how far it got), `POST .../cancel` `{reason, expect}`, `POST .../cancel/retry` (refunds that failed) |
| Promo codes | `GET/POST /venues/:id/promos`, `POST /venues/:id/promos/batch` (unique single-use codes, optionally locked to phones), `PATCH .../:promoId` |
| Guests | `GET /venues/:id/guests?q=&tag=`, `GET/PATCH .../:guestId`, `POST .../:guestId/points`, tiers `GET/PUT /venues/:id/tiers` |
| Campaigns | `GET/POST/PATCH /venues/:id/campaigns`, `POST .../audience` (count), `POST .../:cid/send` |
| Guest pages | `GET /public/venues/:slug`, `/slots?date=`, `POST /public/venues/:slug/bookings`, status `GET /public/bookings/:code`, deposit `POST .../pay`, pass `GET /public/pass/:token`, QR image `GET /public/qr/:token.png` |
| Guest tickets | `GET /public/venues/:slug/events`, `GET /public/events/:id`, `POST .../hold`, `GET /public/orders/:code`, `POST .../promo`, `POST .../checkout` |
| Webhooks | `POST /webhooks/paymob` (HMAC checked) |

## Accounts needed to go live

| Service | Used for | Env vars |
| --- | --- | --- |
| Paymob | Deposits, tickets, bill links (card, wallets, InstaPay, valU...) | `PAYMOB_*` |
| WhatsApp Business (Meta Cloud API) | Booking updates, passes, tickets, campaigns | `WHATSAPP_*` |
| Resend (or any email API) | Emails | `RESEND_API_KEY`, `EMAIL_FROM` |
| Google Wallet issuer | "Add to Google Wallet" | `GOOGLE_WALLET_*` |
| Apple Developer (Pass Type ID) | "Add to Apple Wallet" | `APPLE_PASS_P12`, `APPLE_PASS_P12_PASSWORD` |

## Next

- Instalments (valU, Souhoola, Sympl...): once Paymob enables a provider on the live account, add its integration id to `PAYMOB_INTEGRATION_IDS` and it shows on Paymob's payment page. No code change.
- Paymob split payouts to each venue's sub-account.
- Hosting (e.g. Railway / Render / AWS Bahrain) and a real domain for guest links.

## Images and location

- Venues upload images from the staff app (event cover on the event screen, venue photo in Settings). The browser shrinks them, then `POST /api/venues/:venueId/media` stores them in Postgres (`media` table, 3 MB max, JPG/PNG/WebP). They are served at `/media/:id` with a long cache.
- Paste a Google Maps link in Settings → Location. The server reads the pin from it (short `maps.app.goo.gl` links are followed) and guest pages show a map with a Directions button.
- Guest pages are phone first; on tablet and desktop the ticket page and booking page switch to a wide layout.

## Wallet passes

Booking passes, tickets and invitations can be added to Apple Wallet and Google Wallet. Each wallet switches on by itself once its env vars are set (step by step: `docs/wallet-setup.md`). Until then guests get their QR by WhatsApp/email and on the pass page.

- The pass carries the venue's name, logo and colour, the event poster (Apple strip / Google hero), date and time, the QR, and the place: Section / Row / Seat, Section / Table, Free seating, or Area / Table / Party for bookings.
- Buttons: on the pass page (`/p/:token`, `/t/:token`) and under every QR in pass, reminder, ticket and invitation emails. Links: `GET /api/public/pass/:token/apple.pkpass` and `GET /api/public/pass/:token/google` (redirects to a freshly signed Save link).
- Updates: when a booking's table changes, a booking is cancelled or marked no-show, an invitation is cancelled, an event's name/time/poster/colour/status changes, a seat map edit renames a sold seat's section or label, or the venue's name/logo/colour/address changes, saved passes update. Apple: phones register at `/api/wallet/apple/v1/...` (Apple's pass web service, needs https) and get an APNs push; Google: the saved pass is patched through the Wallet REST API. Cancelled passes show as void / inactive.
- **Apple**: `APPLE_PASS_P12` (the .p12 exported from Keychain, base64) and `APPLE_PASS_P12_PASSWORD`. The Pass Type ID and Team ID are read from the certificate (`APPLE_PASS_TYPE_ID` / `APPLE_TEAM_ID` override). PEM instead of .p12 also works: `APPLE_PASS_CERT`, `APPLE_PASS_KEY`, `APPLE_PASS_KEY_PASSPHRASE`. The Apple WWDR G4 certificate is downloaded from Apple on first use (`APPLE_WWDR_CERT` overrides).
- **Google**: `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_WALLET_PRIVATE_KEY` (from the service account JSON key; `\n` escapes allowed). The Save link carries the pass class, so nothing else needs creating in the console.

## Reports

`GET /api/venues/:venueId/reports?from=YYYY-MM-DD&to=YYYY-MM-DD` (default: last 30 nights; a night runs until 6 AM Cairo time). Needs the `reports` permission (owners and managers have it). Money in per night, payment methods, deposits, bookings and no-shows, covers, top guests, best sellers and ticket sales per event. The staff app's Reports screen also downloads a CSV.

## Policies

`/terms`, `/privacy` and `/refunds` are linked from the booking, ticket and checkout pages. Set `LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `SUPPORT_EMAIL` and `SUPPORT_PHONE` so they show your company and contact details. Have a lawyer review them.

## WhatsApp templates and inbox

WhatsApp only lets a business start a chat with a Meta-approved template, so every guest message names one. The list, texts and samples are in `docs/whatsapp-templates.md`; the code that fills them is `src/modules/guest-messages.ts`. `WHATSAPP_TEMPLATE_LANGUAGE` (default `en`) sets the language code.

Guest replies come in once an XTRA admin connects them on the XTRA admin screen; see *Replies and read receipts* in the same document for how the number is shared with another system. An answer to an invitation is handled in the chat (`src/modules/rsvp-chat.ts`). A reply goes to the venue that last wrote to that number, shows in **Messages → WhatsApp chats**, and staff with the Messages permission can answer while the chat is open (24 hours after the guest's last message). The list holds every guest a WhatsApp message went to or came from (never login codes); photos, voice notes and files are fetched from Meta when a chat is opened, not stored. XTRA admins can switch to *Whole Xtra number*, which adds people no venue of ours ever wrote to, such as customers of the xtratickets website; their messages are still passed on to that system. The screen is `web/chat.js`. Delivery and read receipts update each message. "STOP" turns off WhatsApp offers for that guest.

Emails are branded HTML (`src/integrations/email-html.ts`) sent as "<Venue> via XTRA", with replies going to the venue's email. Offer emails carry a signed unsubscribe link (`/unsubscribe`). Email goes by SMTP when `MAIL_HOST`, `MAIL_USERNAME` and `MAIL_PASSWORD` are set (also `MAIL_PORT`, default 465, `MAIL_FROM`, `MAIL_SSL_ENABLE`, default true, `MAIL_STARTTLS_ENABLE`, default false). Otherwise it goes through Resend (`RESEND_API_KEY`, `EMAIL_FROM`), and with neither it is only logged.

XTRA admins can check a channel with `POST /api/admin/test-message {channel, to}`.
