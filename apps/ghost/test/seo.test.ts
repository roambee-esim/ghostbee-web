import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkDist } from '../scripts/check-dist.mjs';
import { checkLd } from '../scripts/check-seo.mjs';
import { buildSitemaps, collectPages } from '../scripts/sitemap.mjs';
import { GUIDE, GUIDE_CATEGORIES, guidesByCategory } from '../src/lib/guide';
import { alternates, LOCALES_BUILT, tr } from '../src/lib/i18n';
import { cardKicker, cardTitle, OG_CARDS, ogCard } from '../src/lib/og';
import { absUrl, jsonLd, ldJson, lowestPrice, ogLocale, seoTitle, textWidth } from '../src/lib/seo';
import { INDEXNOW_KEY } from '../src/lib/site';
import { robotsTxt } from '../src/worker/headers';

/** SEO units: sitemaps (on a small fixture site), robots, hreflang, JSON-LD, IndexNow key. */

const SITE = 'https://ghostbee.io';
const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
type Node = Record<string, unknown> & { '@type': string };
const graph = (v: ReturnType<typeof jsonLd>) => v['@graph'] as Node[];
const node = (v: ReturnType<typeof jsonLd>, type: string) =>
  graph(v).find((n) => n['@type'] === type);

describe('robots.txt', () => {
  it('disallows everything before launch and names the sitemap index after', () => {
    expect(robotsTxt(false)).toBe('User-agent: *\nDisallow: /\n');
    const open = robotsTxt(true);
    expect(open).toContain('Allow: /\n');
    expect(open).toContain('Disallow: /api/\n');
    expect(open).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  });
});

describe('hreflang alternates', () => {
  it('lists every built locale once plus x-default → EN', () => {
    const a = alternates('/guide/esim');
    expect(a).toHaveLength(LOCALES.length + 1);
    expect(new Set(a.map((x) => x.hreflang)).size).toBe(a.length);
    expect(a.at(-1)).toEqual({ hreflang: 'x-default', href: '/guide/esim' });
    expect(a.find((x) => x.href === '/de/guide/esim')).toBeTruthy();
    expect(LOCALES_BUILT).toEqual(LOCALES);
  });

  it('can be limited to the locales with their own text (EN and x-default always stay)', () => {
    expect(alternates('/guide/buy-a-pixel', ['en', 'de'])).toEqual([
      { hreflang: 'en', href: '/guide/buy-a-pixel' },
      { hreflang: 'de', href: '/de/guide/buy-a-pixel' },
      { hreflang: 'x-default', href: '/guide/buy-a-pixel' },
    ]);
    expect(alternates('/guide/buy-a-pixel', ['fr']).map((a) => a.hreflang)).toEqual([
      'en',
      'fr',
      'x-default',
    ]);
  });
});

describe('sitemaps', () => {
  const dist = mkdtempSync(join(tmpdir(), 'ghost-sitemap-'));
  afterAll(() => rmSync(dist, { recursive: true, force: true }));
  const page = (lang: string, path: string, extra = '') => {
    const links = ['en', 'de']
      .map((l) => {
        const p = l === 'en' ? path : `/${l}${path === '/' ? '' : path}`;
        return `<link rel="alternate" hreflang="${l}" href="${SITE}${p === '/' ? '' : p}">`;
      })
      .join('');
    const self = lang === 'en' ? path : `/${lang}${path === '/' ? '' : path}`;
    return `<!doctype html><html lang="${lang}" dir="ltr"><head><title>x</title>${extra}<link rel="canonical" href="${SITE}${self === '/' ? '' : self}">${links}<link rel="alternate" hreflang="x-default" href="${SITE}${path === '/' ? '' : path}"></head><body></body></html>`;
  };
  mkdirSync(join(dist, 'guide'), { recursive: true });
  mkdirSync(join(dist, 'de/guide'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), page('en', '/'));
  writeFileSync(join(dist, 'guide.html'), page('en', '/guide'));
  writeFileSync(join(dist, 'guide/esim.html'), page('en', '/guide/esim'));
  writeFileSync(join(dist, 'de.html'), page('de', '/'));
  writeFileSync(join(dist, 'de/guide.html'), page('de', '/guide'));
  writeFileSync(join(dist, 'de/guide/esim.html'), page('de', '/guide/esim'));
  writeFileSync(join(dist, '404.html'), page('en', '/404'));
  writeFileSync(
    join(dist, 'guide/hidden.html'),
    page('en', '/guide/hidden', '<meta name="robots" content="noindex, nofollow">'),
  );
  // A library guide shown in English inside another locale (Base `noindex`).
  writeFileSync(
    join(dist, 'de/guide/fallback.html'),
    page('de', '/guide/fallback', '<meta name="robots" content="noindex, follow">'),
  );

  it('reads pages from the built HTML (no 404, no noindex), canonical as <loc>', () => {
    const pages = collectPages(dist, SITE);
    expect(pages.map((p) => p.loc)).toEqual([
      SITE,
      `${SITE}/de`,
      `${SITE}/de/guide`,
      `${SITE}/de/guide/esim`,
      `${SITE}/guide`,
      `${SITE}/guide/esim`,
    ]);
    expect(pages.find((p) => p.loc === `${SITE}/de/guide`)?.lang).toBe('de');
  });

  it('writes a sitemap index of per-locale sitemaps with hreflang alternates incl. x-default', () => {
    const files = buildSitemaps(collectPages(dist, SITE), { site: SITE, lastmod: '2026-11-29' });
    expect(Object.keys(files).sort()).toEqual(['sitemap-de.xml', 'sitemap-en.xml', 'sitemap.xml']);
    const index = files['sitemap.xml']!;
    expect(index).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(index).toContain(`<loc>${SITE}/sitemap-en.xml</loc>`);
    expect(index).toContain(`<loc>${SITE}/sitemap-de.xml</loc>`);
    expect(index).toContain('<lastmod>2026-11-29</lastmod>');
    // EN first in the index.
    expect(index.indexOf('sitemap-en')).toBeLessThan(index.indexOf('sitemap-de'));

    const en = files['sitemap-en.xml']!;
    expect(en).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(en).not.toContain('/de/guide</loc>');
    expect(en).toContain(`<loc>${SITE}/guide/esim</loc>`);
    expect(en).toContain(
      `<xhtml:link rel="alternate" hreflang="de" href="${SITE}/de/guide/esim"/>`,
    );
    expect(en).toContain(
      `<xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/guide/esim"/>`,
    );
    // Well-formed enough for crawlers: balanced <url> elements, XML declaration, no raw "&".
    for (const xml of Object.values(files)) {
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
      expect(xml.match(/<url>/g)?.length ?? 0).toBe(xml.match(/<\/url>/g)?.length ?? 0);
      expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    }
    expect(files['sitemap-de.xml']!.match(/<url>/g)).toHaveLength(3);
    expect(files['sitemap-de.xml']).not.toContain('/de/guide/fallback');
  });
});

describe('noindex after launch (EN-fallback guide pages)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghost-noindex-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const html = (robots: string) =>
    `<!doctype html><html lang="de" dir="ltr"><head><title>x</title>${robots}</head><body></body></html>`;

  it('allows only the intentional "noindex, follow" once launched', () => {
    writeFileSync(join(dir, 'a.html'), html('<meta name="robots" content="noindex, follow">'));
    writeFileSync(join(dir, 'b.html'), html('<meta name="robots" content="noindex, nofollow">'));
    writeFileSync(join(dir, 'sitemap.xml'), '<sitemapindex></sitemapindex>');
    expect(checkDist(dir, { launched: true })).toEqual(['b.html: noindex after launch']);
  });
});

describe('JSON-LD', () => {
  const en = tr('en');
  const de = tr('de');
  const home = jsonLd(en, { path: '/', title: 'GhostBee', description: 'd' }, { kind: 'home' });

  it('describes the organisation: GhostBee, a trading name of T&T 2026 Ltd', () => {
    expect(home['@context']).toBe('https://schema.org');
    const org = node(home, 'Organization')!;
    expect(org.name).toBe('GhostBee');
    expect(org.url).toBe(SITE);
    const parent = org.parentOrganization as Record<string, unknown>;
    expect(parent.name).toBe('T&T 2026 Ltd');
    expect((parent.identifier as Record<string, unknown>).value).toBe('17490180');
    expect((parent.address as Record<string, unknown>).postalCode).toBe('WC2H 9JQ');
    expect(node(home, 'WebSite')!.publisher).toEqual({ '@id': `${SITE}/#org` });
  });

  it('describes the Android app (free) with no invented ratings or prices', () => {
    const app = node(home, 'MobileApplication')!;
    expect(app.operatingSystem).toBe('Android (GrapheneOS)');
    expect(app).not.toHaveProperty('aggregateRating');
    expect(app).not.toHaveProperty('review');
    expect(app.offers).toEqual({ '@type': 'Offer', price: '0', priceCurrency: 'EUR' });
    // No release.json / plans.json in the repo: no version, no plans product.
    expect(app).not.toHaveProperty('softwareVersion');
    expect(node(home, 'Product')).toBeUndefined();
    const withData = jsonLd(
      en,
      { path: '/', title: 't', description: 'd' },
      { kind: 'home' },
      {
        release: {
          package: 'io.ghostbee.app',
          version: '0.3.0',
          versionCode: 3,
          minSdk: 24,
          size: 25_000_000,
          sha256: 'x',
          certSha256: 'y',
          file: 'ghostbee-0.3.0.apk',
          path: '/download/ghostbee-0.3.0.apk',
          url: `${SITE}/download/ghostbee-0.3.0.apk`,
          releasedAt: '2026-11-30',
        },
        plans: { asOf: '2026-12-01', globalFromEur: 9.9, plans: [{ gb: 1, days: 7, eur: 4.9 }] },
      },
    );
    expect(node(withData, 'MobileApplication')).toMatchObject({
      softwareVersion: '0.3.0',
      fileSize: '23.8 MB',
      downloadUrl: `${SITE}/download/ghostbee-0.3.0.apk`,
      softwareRequirements: 'Android 7.0+',
      datePublished: '2026-11-30',
    });
    expect(node(withData, 'Product')!.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: '4.90',
      priceCurrency: 'EUR',
    });
    expect(JSON.stringify(withData)).not.toMatch(/aggregateRating|"review/i);
  });

  it('gives the page its social card and /wallpapers an ImageGallery of ImageObjects', () => {
    const image = {
      url: `${SITE}/og/de/wallpapers.jpg`,
      alt: 'a',
      width: 1200,
      height: 630,
      type: 'image/jpeg',
    };
    const g = jsonLd(de, { path: '/wallpapers', title: 't', description: 'd', image });
    const page = node(g, 'ImageGallery')!;
    expect(page.primaryImageOfPage).toEqual({ '@id': `${SITE}/de/wallpapers#card` });
    const media = page.associatedMedia as Record<string, unknown>[];
    expect(media.length).toBeGreaterThan(50);
    expect(media[0]).toMatchObject({ '@type': 'ImageObject', encodingFormat: 'image/webp' });
    expect(String(media[0]!.contentUrl)).toMatch(/^https:\/\/ghostbee\.io\/wallpapers\/phone\//);
    expect(checkLd(g)).toEqual([]);
  });

  it('only uses schema.org types and properties from the allowlist, with no ratings', () => {
    const graphs = [
      home,
      jsonLd(
        de,
        { path: '/guide', title: 't', description: 'd' },
        { kind: 'hub', crumbs: [{ name: 'A', path: '/guide' }] },
      ),
      jsonLd(
        tr('ar'),
        { path: '/install', title: 't', description: 'd' },
        { crumbs: [{ name: 'I', path: '/install' }] },
      ),
      jsonLd(
        en,
        { path: '/guide/download', title: 't', description: 'd' },
        { kind: 'guide', app: true, modified: '2026-11-29' },
      ),
    ];
    for (const g of graphs) expect(checkLd(g)).toEqual([]);
    expect(
      checkLd({ '@context': 'https://schema.org', '@graph': [{ '@type': 'Review' }] }),
    ).not.toEqual([]);
    expect(
      checkLd({
        '@context': 'https://schema.org',
        '@graph': [{ '@type': 'WebPage', aggregateRating: {} }],
      }),
    ).not.toEqual([]);
    expect(
      checkLd({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage', foo: 1 }] }),
    ).not.toEqual([]);
  });

  it('shortens an over-long title by its trailing site name, counting CJK as double width', () => {
    expect(seoTitle('Short | GhostBee')).toBe('Short | GhostBee');
    const long = 'Consommation de données, économiseur de données et partage de connexion';
    expect(seoTitle(`${long} | GhostBee`)).toBe(long);
    expect(
      seoTitle('A very long title without any separator in it that goes on and on and on'),
    ).toBe('A very long title without any separator in it that goes on and on and on');
    expect(textWidth('中文')).toBe(4);
    expect(textWidth('ab')).toBe(2);
  });

  it('gives every page its own card and an EN-fallback page the EN one', () => {
    const own = ogCard(tr('ar'), { path: '/guide/esim', title: 'عنوان', kicker: 'الدليل' });
    expect(own).toMatchObject({ url: `${SITE}/og/ar/guide/esim.jpg`, width: 1200, height: 630 });
    expect(OG_CARDS.get('og/ar/guide/esim.jpg')).toMatchObject({ dir: 'rtl', title: 'عنوان' });
    const fb = ogCard(tr('de'), {
      path: '/guide/x-fallback',
      title: 'T',
      kicker: 'K',
      fallback: true,
    });
    expect(fb.url).toBe(`${SITE}/og/en/guide/x-fallback.jpg`);
    expect(OG_CARDS.has('og/de/guide/x-fallback.jpg')).toBe(false);
    expect(ogCard(en, { path: '/', title: 'eSIM', kicker: 'Ghost data' }).url).toBe(
      `${SITE}/og/en/home.jpg`,
    );
    expect(cardTitle('eSIM on GrapheneOS | GhostBee', 'GhostBee')).toBe('eSIM on GrapheneOS');
    expect(
      cardKicker(
        en,
        [
          { name: 'Guide', path: '/guide' },
          { name: 'eSIM', path: '/guide/esim' },
        ],
        'x',
      ),
    ).toBe('Guide');
  });

  it('maps og:locale to language_TERRITORY', () => {
    expect(LOCALES.map((l) => ogLocale(l as never))).toEqual([
      'en_GB',
      'zh_CN',
      'hi_IN',
      'es_ES',
      'ar_AR',
      'fr_FR',
      'bn_BD',
      'pt_BR',
      'de_DE',
      'ru_RU',
    ]);
  });

  it('puts a HowTo over every guide step on the hub, in the page locale', () => {
    const hub = jsonLd(de, { path: '/guide', title: 't', description: 'd' }, { kind: 'hub' });
    const how = node(hub, 'HowTo')!;
    const steps = how.step as Record<string, unknown>[];
    expect(steps).toHaveLength(GUIDE.length);
    expect(steps[0]).toMatchObject({ position: 1, url: `${SITE}/de/guide/pixel` });
    expect(how.inLanguage).toBe('de');
    expect(graph(hub).some((n) => n['@type'] === 'FAQPage')).toBe(false);
  });

  it('gives guide pages a BreadcrumbList and a TechArticle', () => {
    const g = jsonLd(
      de,
      { path: '/guide/esim', title: 'eSIM', description: 'd' },
      {
        kind: 'guide',
        crumbs: [
          { name: 'Anleitung', path: '/guide' },
          { name: 'eSIM', path: '/guide/esim' },
        ],
        modified: '2026-11-29',
      },
    );
    const bc = node(g, 'BreadcrumbList')!;
    const items = bc.itemListElement as Record<string, unknown>[];
    expect(items.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(items.map((i) => i.item)).toEqual([
      `${SITE}/de`,
      `${SITE}/de/guide`,
      `${SITE}/de/guide/esim`,
    ]);
    const art = node(g, 'TechArticle')!;
    expect(art).toMatchObject({ headline: 'eSIM', inLanguage: 'de', dateModified: '2026-11-29' });
    expect(node(g, 'WebPage')!.breadcrumb).toEqual({ '@id': bc['@id'] });
    // Every @id reference points at a node of the graph.
    const ids = new Set(graph(g).map((n) => n['@id']));
    const refs = JSON.stringify(g).match(/\{"@id":"[^"]+"\}/g) ?? [];
    for (const r of refs) expect(ids.has(JSON.parse(r)['@id'])).toBe(true);
  });

  it('serialises safely for a <script> data block', () => {
    const s = ldJson({ a: '</script><script>alert(1)</script>', b: 'x y' });
    expect(s).not.toContain('<');
    expect(s).not.toContain(' ');
    expect(JSON.parse(s)).toEqual({ a: '</script><script>alert(1)</script>', b: 'x y' });
  });

  it('builds absolute canonical URLs per locale', () => {
    expect(absUrl(en, '/')).toBe(SITE);
    expect(absUrl(de, '/')).toBe(`${SITE}/de`);
    expect(absUrl(tr('ar'), '/guide')).toBe(`${SITE}/ar/guide`);
  });

  it('takes the lowest real price only', () => {
    expect(lowestPrice(undefined)).toBeUndefined();
    expect(lowestPrice({ asOf: 'x' })).toBeUndefined();
    expect(
      lowestPrice({ asOf: 'x', regions: [{ id: 'r:eu', fromEur: 5.9 }], globalFromEur: 9.9 }),
    ).toBe(5.9);
  });
});

describe('guides registry', () => {
  it('puts every guide in a known category with a name in every locale', () => {
    for (const s of GUIDE) expect(GUIDE_CATEGORIES).toContain(s.category);
    expect(guidesByCategory().flatMap((c) => c.steps.map((s) => s.key))).toEqual(
      GUIDE.map((s) => s.key),
    );
    for (const l of LOCALES) {
      const cat = JSON.parse(
        readFileSync(
          new URL(`../../../packages/i18n/locales/${l}/ghost.json`, import.meta.url),
          'utf8',
        ),
      ).guide.categories;
      for (const c of GUIDE_CATEGORIES) expect(cat?.[c], `${l} ${c}`).toBeTruthy();
    }
  });
});

describe('IndexNow', () => {
  it('serves the key file at /<key>.txt with the key as its body', () => {
    expect(INDEXNOW_KEY).toMatch(/^[0-9a-f]{32}$/);
    const body = readFileSync(new URL(`../public/${INDEXNOW_KEY}.txt`, import.meta.url), 'utf8');
    expect(body.trim()).toBe(INDEXNOW_KEY);
  });
});
