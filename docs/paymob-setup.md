# Paymob setup

Deposits, tickets, bills paid by phone, Event F&B orders and venue plans all go through one Paymob account.
While `PAYMOB_SECRET_KEY` is empty, the app uses its own test checkout, where anyone can press "Pay" for free.

## 1. Four values from the Paymob dashboard

| Variable | Where in Paymob |
| --- | --- |
| `PAYMOB_SECRET_KEY` | Settings, Account info, Secret key |
| `PAYMOB_PUBLIC_KEY` | Settings, Account info, Public key |
| `PAYMOB_HMAC_SECRET` | Settings, Account info, HMAC |
| `PAYMOB_INTEGRATION_IDS` | Developers, Payment integrations. One number per way to pay (cards, wallets, valU), with commas between |

All four come from the same mode. Test keys only work with test integration ids, live keys with live ones.
A checkout with a missing value shows guests "Online payment is not ready yet", and the log names what is missing.

## 2. Put them in the server's environment, then deploy

Nothing is typed in Paymob's callback fields: every payment carries its own addresses
(`/webhooks/paymob` for the result, `/pay/return/...` for the guest).
Settings, Payments shows Paymob as **Live** only with live keys. With test keys it stays **Test mode**.

## 3. Check with test keys first

1. Pay for a ticket and a booking deposit with a Paymob test card. The pass should arrive.
2. Fail one payment, then pay on the same page.
3. Refund the ticket order from the event's orders, and look for it in Paymob.

Then swap in the four live values and repeat step 1 with a small real payment.
