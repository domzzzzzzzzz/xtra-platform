/**
 * Branded HTML emails. One layout for every email: the venue's logo and name,
 * a block in the venue's colour with the one thing to remember in big type
 * (the date, the amount, the order number), what to do next with one clear
 * button, the details, and a footer with the address and policies.
 *
 * Built with tables and inline styles so it looks the same in Gmail,
 * Outlook and Apple Mail, in light and dark mode.
 */
import { config } from '../config.js';
import { brandColor, inkOn, mix } from '../lib/ink.js';

export type EmailVenue = {
  name: string;
  logoUrl?: string | null;
  address?: string | null;
  mapUrl?: string | null;
  phone?: string | null;
  color?: string | null;
};

export type EmailDoc = {
  venue: EmailVenue;
  /** Grey line shown next to the subject in the inbox. */
  preheader: string;
  /** The block in the venue's colour: "Booking confirmed" / "Fri 12 Feb" / "Iftar, 5:15 PM". */
  hero?: { label: string; big: string; small?: string };
  /** A wide picture above the block, like the event's poster. */
  poster?: string;
  title: string;
  intro?: string;
  /** Details. A row can end with a quiet link, like Directions next to the address. */
  rows?: [label: string, value: string, link?: { label: string; url: string }][];
  button?: { label: string; url: string };
  /** A quiet text link under the button. */
  secondary?: { label: string; url: string };
  /**
   * Tickets or passes ("Name · Type"), each with an "Open" link; a single one becomes the main button. No QR in email: the QR shows
   * on the pass page once the guest signs in with their WhatsApp number.
   */
  passes?: { caption: string; url: string }[];
  /** Receipt lines under the details; the last one is shown bold as the total. */
  receipt?: [label: string, value: string][];
  /** Top of the receipt card: "Receipt no. 42", the date on the right, then small facts (table, paid by). */
  receiptHead?: { title: string; right?: string; meta?: [label: string, value: string][] };
  /** How many of the first receipt lines are items (shown in ink); the rest are totals (shown grey). */
  receiptItems?: number;
  note?: string;
  /** A picture shown above the title, or a video (email can't play it: a link to watch it). */
  media?: { kind: 'image' | 'video'; url: string };
  /** The venue's own words, shown as they wrote them (line breaks kept). */
  message?: string;
  /** Marketing emails carry an unsubscribe link. */
  unsubscribeUrl?: string;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Images in email need a full https link; inline data: images are blocked by Gmail. */
const absolute = (u?: string | null) => {
  if (!u || u.startsWith('data:')) return null;
  return /^https?:\/\//.test(u) ? u : `${config.publicAppUrl}${u.startsWith('/') ? '' : '/'}${u}`;
};

/** Under the list of passes in every email. */
export const PASS_HELP = 'Open it on your phone and log in with your WhatsApp number to use it at the door. Only that number can open it.';

const INK = '#14162b', GREY = '#696d80', LINE = '#e8e9ee';

export function renderEmail(d: EmailDoc): string {
  const color = brandColor(d.venue.color), ink = inkOn(color), soft = mix(ink, color, 0.74);
  // A pale venue colour is unreadable as a link or a button on white, so those turn navy.
  const strong = ink === '#ffffff' ? color : INK;
  const logo = absolute(d.venue.logoUrl);
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const td = (style: string, html: string, attrs = '') => `<tr><td${attrs} style="${style}">${html}</td></tr>`;
  const table = (html: string, style = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"${style ? ` style="${style}"` : ''}>${html}</table>`;
  const button = (label: string, url: string) => table(`<tr><td align="center" style="background:${strong};border-radius:10px"><a href="${esc(url)}" style="display:block;padding:16px 20px;color:#ffffff;font-size:16px;line-height:20px;font-weight:700;text-decoration:none">${esc(label)}</a></td></tr>`);

  const rows = (d.rows ?? []).map(([k, v, link], i, all) => {
    const line = i < all.length - 1 ? `border-bottom:1px solid ${LINE};` : '';
    return `<tr><td valign="top" style="padding:13px 16px 13px 0;${line}color:${GREY};font-size:14px;line-height:20px;white-space:nowrap">${esc(k)}</td>
          <td valign="top" align="right" style="padding:13px 0;${line}color:${INK};font-size:14px;line-height:20px;font-weight:600">${esc(v)}${link ? `<br><a href="${esc(link.url)}" style="color:${strong};font-weight:600;text-decoration:underline">${esc(link.label)}</a>` : ''}</td></tr>`;
  }).join('');

  const nItems = d.receiptItems ?? 0;
  const rule = `<tr><td colspan="2" style="padding:10px 0 0"><div style="border-top:1px solid #d9dbe3;height:10px;line-height:10px;font-size:0">&nbsp;</div></td></tr>`;
  const receipt = (d.receipt ?? []).map(([k, v], i, all) => {
    const last = i === all.length - 1;
    const s = last ? `padding:2px 0 0;color:${INK};font-size:18px;line-height:24px;font-weight:700` : `padding:4px 0;color:${i < nItems ? INK : GREY};font-size:14px;line-height:20px`;
    return `${(nItems && i === nItems) || last ? rule : ''}<tr><td style="${s}">${esc(k)}</td><td align="right" style="${s};white-space:nowrap">${esc(v)}</td></tr>`;
  }).join('');
  const rh = d.receiptHead;
  const receiptTop = rh ? `<tr><td style="padding:0 0 8px;color:${INK};font-size:14px;font-weight:700">${esc(rh.title)}</td><td align="right" style="padding:0 0 8px;color:${GREY};font-size:13px;white-space:nowrap">${esc(rh.right ?? '')}</td></tr>`
    + (rh.meta ?? []).map(([k, v]) => `<tr><td style="padding:2px 0;color:${GREY};font-size:13px">${esc(k)}</td><td align="right" style="padding:2px 0;color:${INK};font-size:13px;font-weight:600">${esc(v)}</td></tr>`).join('')
    + (rh.meta?.length ? rule : '') : '';

  // One ticket is the button itself; several are a list, each with its own.
  const one = d.passes?.length === 1 && !d.button ? d.passes[0] : null;
  const main = d.button ?? (one ? { label: 'Open my ticket', url: one.url } : null);
  const passes = one ? '' : (d.passes ?? []).map((q) => {
    const [name, ...type] = q.caption.split(' · ');
    return `<tr><td style="padding:14px 16px;border:1px solid ${LINE};border-right:0;border-radius:10px 0 0 10px;color:${INK};font-size:15px;line-height:20px;font-weight:600">${esc(name)}${type.length ? `<div style="color:${GREY};font-size:13px;font-weight:400">${esc(type.join(' · '))}</div>` : ''}</td>
          <td align="right" style="padding:14px 16px;border:1px solid ${LINE};border-left:0;border-radius:0 10px 10px 0;white-space:nowrap"><a href="${esc(q.url)}" style="color:${strong};font-size:14px;font-weight:700;text-decoration:underline">Open ticket</a></td></tr><tr><td colspan="2" style="height:8px;line-height:8px;font-size:0">&nbsp;</td></tr>`;
  }).join('');

  const mediaUrl = absolute(d.media?.url), poster = mediaUrl ? null : absolute(d.poster);
  const picture = mediaUrl && d.media!.kind === 'video'
    ? td('padding:0', `<a href="${esc(mediaUrl)}" style="display:block;background:${INK};padding:44px 20px;text-align:center;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">&#9654;&nbsp; Watch the video</a>`)
    : mediaUrl || poster ? td('padding:0', `<img src="${esc((mediaUrl ?? poster)!)}" alt="" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0">`) : '';
  const hero = d.hero ? td(`background:${color};padding:30px 32px 32px`, `<div style="color:${soft};font-size:14px;line-height:20px;font-weight:600">${esc(d.hero.label)}</div>
      <div style="padding-top:6px;color:${ink};font-size:36px;line-height:42px;font-weight:700;letter-spacing:-.6px">${esc(d.hero.big)}</div>
      ${d.hero.small ? `<div style="padding-top:4px;color:${ink};font-size:18px;line-height:26px;font-weight:600">${esc(d.hero.small)}</div>` : ''}`) : '';
  const app = config.publicAppUrl, quiet = `color:${GREY};text-decoration:underline`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(d.title)}</title></head>
<body style="margin:0;padding:0;background:#f2f3f6;font-family:${font}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(d.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f3f6"><tr><td align="center" style="padding:24px 12px 32px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
    <tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
      ${logo ? `<td style="padding-right:12px"><img src="${esc(logo)}" alt="" height="40" style="display:block;height:40px;width:auto;max-width:160px;border:0;border-radius:8px"></td>` : ''}
      <td style="color:${INK};font-size:17px;line-height:22px;font-weight:700">${esc(d.venue.name)}</td></tr></table></td></tr>
    <tr><td style="background:#ffffff;border-radius:14px;overflow:hidden">${table(`
      ${picture}${hero}
      <tr><td style="padding:28px 32px 30px">${table(`
        ${td(`color:${INK};font-size:20px;line-height:27px;font-weight:700`, esc(d.title))}
        ${d.intro ? td('padding-top:8px;color:#3d4156;font-size:15px;line-height:24px', esc(d.intro)) : ''}
        ${d.message ? td('padding-top:18px', `<div style="background:#f6f7f9;border-radius:10px;padding:16px 18px;color:${INK};font-size:15px;line-height:24px;white-space:pre-wrap">${esc(d.message)}</div>`) : ''}
        ${main ? td('padding-top:22px', button(main.label, main.url)) : ''}
        ${d.secondary ? td('padding-top:14px;font-size:14px;line-height:20px', `<a href="${esc(d.secondary.url)}" style="${quiet}">${esc(d.secondary.label)}</a>`, ' align="center"') : ''}
        ${passes ? td('padding-top:22px', table(passes, 'border-collapse:separate')) : ''}
        ${d.passes?.length ? td(`padding-top:${passes ? 4 : 12}px;color:${GREY};font-size:13px;line-height:20px`, esc(PASS_HELP)) : ''}
        ${rows ? td('padding-top:18px', table(rows)) : ''}
        ${receipt ? td('padding-top:18px', table(td('padding:18px 20px', table(`${receiptTop}${receipt}`)), 'background:#f6f7f9;border-radius:10px')) : ''}
        ${d.note ? td(`padding-top:18px;color:${GREY};font-size:13px;line-height:20px`, esc(d.note)) : ''}
      `)}</td></tr>`)}
    </td></tr>
    <tr><td style="padding:22px 20px 0;color:${GREY};font-size:12px;line-height:20px" align="center">
      <div>${[d.venue.name, d.venue.address, d.venue.phone].filter(Boolean).map((x) => esc(x!)).join(' · ')}</div>
      <div><a href="${app}/terms" style="${quiet}">Terms</a> &nbsp; <a href="${app}/privacy" style="${quiet}">Privacy</a> &nbsp; <a href="${app}/refunds" style="${quiet}">Refunds</a>${d.unsubscribeUrl ? ` &nbsp; <a href="${esc(d.unsubscribeUrl)}" style="${quiet}">Unsubscribe from offers</a>` : ''}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:16px auto 0"><tr>
        <td style="color:${GREY};font-size:11px;padding-right:6px;vertical-align:middle">Powered by</td>
        <td style="vertical-align:middle"><a href="https://xtratickets.com" style="text-decoration:none"><img src="${app}/web/brand/xtra-gray.png" alt="XTRA" width="50" height="11" style="display:block;border:0;width:50px;height:11px"></a></td>
      </tr></table>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** The same email as plain text, for clients that do not show HTML. */
export function renderText(d: EmailDoc): string {
  const out = [d.title, ''];
  if (d.hero) out.push(`${d.hero.label}: ${[d.hero.big, d.hero.small].filter(Boolean).join(', ')}`, '');
  if (d.intro) out.push(d.intro, '');
  if (d.message) out.push(d.message, '');
  for (const [k, v, link] of d.rows ?? []) out.push(`${k}: ${v}${link ? ` (${link.url})` : ''}`);
  if (d.receiptHead) { out.push('', `${d.receiptHead.title}${d.receiptHead.right ? ` · ${d.receiptHead.right}` : ''}`); for (const [k, v] of d.receiptHead.meta ?? []) out.push(`${k}: ${v}`); }
  if (d.receipt?.length) { out.push(''); for (const [k, v] of d.receipt) out.push(`${k}: ${v}`); }
  if (d.button) out.push('', `${d.button.label}: ${d.button.url}`);
  if (d.secondary) out.push(`${d.secondary.label}: ${d.secondary.url}`);
  if (d.passes?.length) {
    out.push('');
    for (const q of d.passes) out.push(`${q.caption}: ${q.url}`);
    out.push(PASS_HELP);
  }
  if (d.note) out.push('', d.note);
  out.push('', `${d.venue.name}${d.venue.address ? `, ${d.venue.address}` : ''}`);
  if (d.unsubscribeUrl) out.push(`Unsubscribe: ${d.unsubscribeUrl}`);
  return out.join('\n');
}
