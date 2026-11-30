import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkSeo } from '../scripts/check-seo.mjs';
import { dist } from './helpers/dist';

/**
 * SEO checks of a built site (scripts/check-seo.mjs): first on a tiny fixture site, so each rule
 * is shown to fail when it should, then on the real launched build.
 */
const SITE = 'https://ghostbee.io';

function page(o: {
  lang: string;
  path: string;
  title?: string;
  description?: string;
  og?: string | null;
  alternates?: [string, string][];
  ld?: string;
  robots?: string;
  links?: string[];
}) {
  const url = `${SITE}${o.path === '/' ? '' : o.path}`;
  const og =
    o.og === null
      ? ''
      : `<meta property="og:image" content="${o.og ?? `${SITE}/og/x.jpg`}"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="a"><meta name="twitter:image" content="${o.og ?? `${SITE}/og/x.jpg`}">`;
  const alts = (o.alternates ?? [])
    .map(([h, p]) => `<link rel="alternate" hreflang="${h}" href="${SITE}${p === '/' ? '' : p}">`)
    .join('');
  const ld =
    o.ld ?? '{"@context":"https://schema.org","@graph":[{"@type":"WebPage","@id":"x#webpage"}]}';
  return `<!doctype html><html lang="${o.lang}" dir="ltr"><head><title>${o.title ?? o.path}</title><meta name="description" content="${o.description ?? `d ${o.path}`}">${o.robots ?? ''}<link rel="canonical" href="${url}">${alts}${og}<script type="application/ld+json">${ld}</script></head><body>${(o.links ?? []).map((l) => `<a href="${l}">x</a>`).join('')}</body></html>`;
}

describe('check-seo on a fixture site', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghost-seo-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const pair: [string, string][] = [
    ['en', '/a'],
    ['de', '/de/a'],
    ['x-default', '/a'],
  ];
  const write = (file: string, html: string) => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), html);
  };
  const reset = () => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'og'), { recursive: true });
    writeFileSync(join(dir, 'og/x.jpg'), 'jpg');
    write(
      'index.html',
      page({
        lang: 'en',
        path: '/',
        alternates: [
          ['en', '/'],
          ['x-default', '/'],
        ],
        links: ['/a', '/de/a'],
      }),
    );
    write('a.html', page({ lang: 'en', path: '/a', alternates: pair }));
    write('de/a.html', page({ lang: 'de', path: '/de/a', alternates: pair }));
    write(
      '404.html',
      page({ lang: 'en', path: '/404', robots: '<meta name="robots" content="noindex, follow">' }),
    );
  };

  it('passes a correct site', () => {
    reset();
    expect(checkSeo(dir, { launched: true })).toEqual([]);
  });

  it('fails on a missing og:image or a card that is not in dist', () => {
    reset();
    write('a.html', page({ lang: 'en', path: '/a', alternates: pair, og: null }));
    write(
      'de/a.html',
      page({ lang: 'de', path: '/de/a', alternates: pair, og: `${SITE}/og/missing.jpg` }),
    );
    const p = checkSeo(dir, { launched: true });
    expect(p).toContain('a.html: missing og:image');
    expect(p).toContain(`de/a.html: og:image ${SITE}/og/missing.jpg is not in dist`);
  });

  it('fails on a duplicate title or description within a locale (not across locales)', () => {
    reset();
    write(
      'b.html',
      page({
        lang: 'en',
        path: '/b',
        title: '/a',
        description: 'd /a',
        alternates: [
          ['en', '/b'],
          ['x-default', '/b'],
        ],
      }),
    );
    write(
      'index.html',
      page({
        lang: 'en',
        path: '/',
        alternates: [
          ['en', '/'],
          ['x-default', '/'],
        ],
        links: ['/a', '/b', '/de/a'],
      }),
    );
    const p = checkSeo(dir, { launched: true });
    expect(p.some((x) => /duplicate title/.test(x))).toBe(true);
    expect(p.some((x) => /duplicate description/.test(x))).toBe(true);
    expect(p.filter((x) => x.startsWith('de/'))).toEqual([]);
  });

  it('fails on broken hreflang reciprocity and hreflang to a noindex page', () => {
    reset();
    write(
      'de/a.html',
      page({
        lang: 'de',
        path: '/de/a',
        alternates: [
          ['de', '/de/a'],
          ['x-default', '/a'],
        ],
      }),
    );
    let p = checkSeo(dir, { launched: true });
    expect(p).toContain(`a.html: hreflang de → ${SITE}/de/a does not link back`);
    reset();
    write(
      'de/a.html',
      page({ lang: 'de', path: '/de/a', robots: '<meta name="robots" content="noindex, follow">' }),
    );
    p = checkSeo(dir, { launched: true });
    expect(p).toContain(`a.html: hreflang de → ${SITE}/de/a: a noindex page`);
  });

  it('fails on JSON-LD that does not parse, an unknown type or a rating', () => {
    reset();
    write('a.html', page({ lang: 'en', path: '/a', alternates: pair, ld: '{"@context":' }));
    write(
      'de/a.html',
      page({
        lang: 'de',
        path: '/de/a',
        alternates: pair,
        ld: '{"@context":"https://schema.org","@graph":[{"@type":"Product","aggregateRating":{"@type":"AggregateRating"}}]}',
      }),
    );
    const p = checkSeo(dir, { launched: true });
    expect(p).toContain('a.html: JSON-LD does not parse');
    expect(p).toContain('de/a.html: JSON-LD has aggregateRating (no ratings or reviews)');
  });

  it('fails on a 404 without noindex and on an orphan page', () => {
    reset();
    write('404.html', page({ lang: 'en', path: '/404' }));
    write(
      'index.html',
      page({
        lang: 'en',
        path: '/',
        alternates: [
          ['en', '/'],
          ['x-default', '/'],
        ],
        links: ['/a'],
      }),
    );
    const p = checkSeo(dir, { launched: true });
    expect(p).toContain('404.html: 404 page without noindex');
    expect(p).toContain('de/a.html: orphan (no other page links to it)');
  });
});

describe('check-seo on the launched build', () => {
  let out = '';
  beforeAll(async () => {
    out = await dist('launched');
  }, 240_000);

  it('has no SEO problem: cards, unique meta, reciprocal hreflang, valid JSON-LD, no orphans', () => {
    expect(checkSeo(out, { launched: true })).toEqual([]);
  });

  it('writes lastmod on every sitemap URL and the wallpapers as image entries', () => {
    const en = readFileSync(join(out, 'sitemap-en.xml'), 'utf8');
    expect(en).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(en.match(/<url>/g)?.length).toBe(en.match(/<lastmod>/g)?.length);
    expect(en).toMatch(
      /<loc>https:\/\/ghostbee\.io\/guide\/esim<\/loc>\n {4}<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/,
    );
    const wp = en.slice(en.indexOf('<loc>https://ghostbee.io/wallpapers</loc>'));
    expect(wp.slice(0, wp.indexOf('</url>'))).toMatch(
      /<image:loc>https:\/\/ghostbee\.io\/wallpapers\/phone\/[\w-]+\.webp<\/image:loc>/,
    );
    expect(en).not.toContain('/404');
  });
});
