/**
 * NFC at the door. Two things can be tapped:
 *
 * - a phone, with the ticket in Apple Wallet or Google Wallet. The reader gets
 *   `N.<door token>.<mac>`. The mac only exists inside the wallet pass, so a
 *   screenshot of the QR can never pass for a tap.
 * - a card or wristband linked to one ticket. The reader gets the chip's
 *   serial number (4, 7 or 10 bytes in hex).
 */
import crypto from 'node:crypto';
import { config } from '../config.js';

/** How guests get into an event. */
export const ENTRY = ['qr', 'nfc', 'both'] as const;
export type Entry = (typeof ENTRY)[number];

const mac = (token: string) => crypto.createHmac('sha256', config.jwtSecret).update(`nfc:${token}`).digest('base64url').slice(0, 16);

/** What a wallet pass hands to the reader (43 characters; Apple allows 64 bytes). */
export const nfcValue = (token: string) => `N.${token}.${mac(token)}`;

/** A chip serial as we store it, or null when the text is not one. */
export function tagUid(raw: string): string | null {
  const t = raw.trim();
  if (!/^[0-9a-f]{2}(?:[:\- ]?[0-9a-f]{2})+$/i.test(t)) return null;
  const hex = t.replace(/[^0-9a-f]/gi, '').toUpperCase();
  return [8, 14, 20].includes(hex.length) ? hex : null;
}

export type DoorRead = { via: 'qr' | 'nfc'; token: string } | { via: 'tag'; uid: string } | { via: 'phone' } | { via: 'bad' };

/** What was scanned or tapped at the door. */
export function readDoor(raw: string): DoorRead {
  const uid = tagUid(raw);
  // Phones answer with a random 4-byte serial starting 08 when the reader cannot read their wallet pass.
  if (uid) return uid.length === 8 && uid.startsWith('08') ? { via: 'phone' } : { via: 'tag', uid };
  const m = /^N\.([^.]+)\.([^.]+)$/.exec(raw.trim());
  if (!m) return { via: 'qr', token: raw.trim() };
  const want = Buffer.from(mac(m[1])), got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? { via: 'nfc', token: m[1] } : { via: 'bad' };
}

/** What the XTRA Door app needs to read Google Wallet tickets, or null while it is not set up. */
export function doorReader() {
  const { smartTapCollectorId: collectorId, smartTapKeyVersion: keyVersion, smartTapPrivateKey: raw } = config.googleWallet;
  if (!/^\d+$/.test(collectorId) || !raw) return null;
  const pem = raw.includes('-----') ? raw.replace(/\\n/g, '\n') : Buffer.from(raw, 'base64').toString();
  try {
    const key = crypto.createPrivateKey(pem);
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return { collectorId, keyVersion, key: key.export({ type: 'pkcs8', format: 'der' }).toString('base64') };
  } catch { return null; }
}
