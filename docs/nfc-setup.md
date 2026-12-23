# NFC entry: setup

Each event has **Entry at the door**: QR (default), NFC, or Both. What can be tapped, and with what:

| Guest taps | Reader at the door | Needs |
| --- | --- | --- |
| NFC card or wristband (NTAG213/215/216) | An Android phone with NFC, in Chrome, on the Door screen. Or a USB/Bluetooth reader | Nothing. Works today |
| iPhone or Apple Watch (Apple Wallet) | A reader certified for Apple VAS, such as Dot Origin VTAP100 | Apple's NFC certificate + `APPLE_NFC_PUBLIC_KEY` |
| Android phone (Google Wallet) | The same reader (Google Smart Tap) | Smart Tap set up in the Google Wallet console + `GOOGLE_SMART_TAP_ISSUER_ID` |

An iPhone cannot read NFC from a web page, and no phone browser can read another phone's wallet pass. An Android phone with the XTRA Door app can read Google Wallet (below). Apple Wallet needs a certified reader.

## Cards and wristbands

1. Event → Entry at the door → **NFC** or **Both**.
2. Door → **Scan or tap**, hold the new wristband to the back of the Android phone (allow NFC the first time), pick the guest, **Link**.
3. Next tap lets them in, once. Links are per event, so wristbands can be used again at the next event.

A wristband is known by its chip's serial number. It works once per event, and stops working when the ticket is sent to someone else.

## Phones (Apple Wallet and Google Wallet)

One key pair for the readers. Keep `nfc.pem` private: it goes only on the readers.

```
openssl ecparam -genkey -name prime256v1 -noout -out nfc.pem
# Apple: public key, compressed, one line
openssl ec -in nfc.pem -pubout -conv_form compressed | grep -v -- ----- | tr -d '\n'
# Google: public key as a PEM file
openssl ec -in nfc.pem -pubout -out nfc-public.pem
```

**Apple.** Ask for an NFC certificate at https://developer.apple.com/contact/passkit/ (account holder, describe the use: event entry at venues in Egypt). Apple decides case by case. Once approved, create a new certificate for the Pass Type ID with NFC, replace `APPLE_PASS_P12`, then set `APPLE_NFC_PUBLIC_KEY`. Do not set the key before the certificate is replaced: iPhones refuse NFC passes signed without it.

**Google.** In the Google Wallet console, set the issuer up as a redemption issuer for Smart Tap: add `nfc-public.pem` as an authentication key with version 1, and note the **Collector ID**. Set `GOOGLE_SMART_TAP_ISSUER_ID` to the redemption issuer's ID.

Redeploy. The event setting then says which phones can tap. Passes saved earlier update when the event's entry setting is changed.

## Reader (VTAP100)

Works as a keyboard: plug it into the door laptop or tablet and keep the Door screen open. Copy `nfc.pem` to the reader as `private1.pem`, with this `config.txt`, then restart it:

```
!VTAPconfig
VAS1MerchantID=pass.com.xtratickets.hospitality
VAS1KeySlot=1
ST1CollectorID=<Collector ID>
ST1KeySlot=1
ST1KeyVersion=1
NFCType2=U
KBLogMode=1
KBSource=A1
```

The reader must press Enter after each read, and send card serial numbers in hex. Check both, and the settings above, against the VTAP configuration guide for your model: this has not been tried on a real reader yet.

## XTRA Door (Android app)

`android/` is the Door screen of the website in an app that also reads **Google Wallet tickets**, cards and wristbands with the phone's own NFC, and QR codes with the camera. It does not read Apple Wallet: iPhone guests show the QR, so keep those events on **Both**.

1. On the server set `GOOGLE_SMART_TAP_COLLECTOR_ID` and `GOOGLE_SMART_TAP_PRIVATE_KEY` (the readers' `private1.pem`: the PEM itself, or base64 of the file on one line), then redeploy. The key version is 1 unless `GOOGLE_SMART_TAP_KEY_VERSION` says otherwise.
2. Build: `android/build.sh` (packages and signing are explained at its top). Always sign with the same key, or phones refuse the update. Raise `versionCode` in `AndroidManifest.xml` for each release.
3. Install the APK on an Android 8+ phone with NFC, sign in with a door account, and hold the guest's phone back to back.

The app gets the reader key after a staff account with the Door permission signs in, and keeps it in memory only. The key can read XTRA tickets from a phone held against the reader, nothing else. If it ever leaks, add a new key in the Google Wallet console under the next version and change both variables.

The protocol code (`SmartTap.java`) follows Google's own sample app and is tested against a simulated wallet. Google certifies terminals for its partners; this app is not certified.
