import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkLinks, LEFTOVERS, visibleText } from '../scripts/check-links.mjs';
import { dist } from './helpers/dist';

/** Crawl of the launch build (scripts/check-links.mjs): links, anchors, sitemaps, wording. */
let out = '';
beforeAll(async () => {
  out = await dist('launched');
}, 240_000);

describe('site crawl (launch build)', () => {
  it('every internal link and #anchor resolves, sitemaps match the pages, no leftovers', () => {
    expect(checkLinks(out, { launched: true })).toEqual([]);
  });

  it('the 404 page language links go to each locale home', () => {
    const html = readFileSync(join(out, '404.html'), 'utf8');
    expect(html).toContain('href="/de" hreflang="de"');
    expect(html).not.toMatch(/href="\/\w\w\/404"/);
  });

  it('flags the wording we never use, allows the honest FAQ question', () => {
    const hit = (s: string) => LEFTOVERS.some((r) => r.test(s));
    expect(hit('Roambee Ghost is here')).toBe(true);
    expect(hit('Your travel data stays')).toBe(true);
    expect(hit('Roambee x GrapheneOS')).toBe(true);
    expect(hit('Stay anonymous online')).toBe(true);
    expect(hit('Is GhostBee anonymous? We do not claim that.')).toBe(false);
    expect(hit('GhostBee is not anonymous.')).toBe(false);
    expect(visibleText('<head><title>Roambee Ghost</title></head><p>a &amp; b</p>')).toBe(
      ' a & b ',
    );
  });
});
