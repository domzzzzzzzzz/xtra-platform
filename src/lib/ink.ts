/** The venue's colour, or XTRA's navy when it has none (or an unreadable one). */
export const brandColor = (c?: string | null) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#12153f');

/** Text that reads well on a colour: white, or navy on a light colour. */
export function inkOn(bg: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(bg.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#12153f' : '#ffffff';
}

/** `a` over `b`, `share` of a. Email clients and pictures get a solid colour instead of opacity. */
export function mix(a: string, b: string, share: number) {
  const at = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(at(a, i) * share + at(b, i) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
}
