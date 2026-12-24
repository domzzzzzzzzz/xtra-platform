import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('web page scripts', () => {
  const tags = [...readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];

  it('loads start.js last, so guest pages start once every file is there', () => {
    expect(tags.at(-1)?.[1]).toBe('/web/start.js');
  });

  it("keeps every script out of Cloudflare's Rocket Loader", () => {
    expect(tags.filter((t) => !t[0].includes('data-cfasync="false"')).map((t) => t[1])).toEqual([]);
  });
});
