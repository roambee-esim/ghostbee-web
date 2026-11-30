import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkDist } from '../scripts/check-dist.mjs';
import { dist } from './helpers/dist';

/** Build smoke test: a full `astro build` (shared, test/helpers/dist.ts), then the postbuild checks. */
const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
let out = '';
/** The same site built for launch (PUBLIC_LAUNCH=true), with its sitemaps. */
let launchedOut = '';
const page = (p: string) => readFileSync(join(out, p), 'utf8');

beforeAll(async () => {
  out = await dist('preview');
  launchedOut = await dist('launched');
}, 240_000);

describe('ghost build', () => {
  it('passes the dist checks (CSP-safe, no third-party requests, noindex)', () => {
    expect(checkDist(out, { launched: false, seo: true })).toEqual([]);
  });

  it('builds every page in all 10 locales, EN at the root', () => {
    for (const l of LOCALES) {
      const prefix = l === 'en' ? '' : `${l}/`;
      expect(existsSync(join(out, l === 'en' ? 'index.html' : `${l}.html`))).toBe(true);
      for (const p of ['guide', 'guide/pixel', 'guide/esim', 'guide/download'])
        expect(existsSync(join(out, `${prefix}${p}.html`))).toBe(true);
    }
    expect(existsSync(join(out, 'sitemap.xml'))).toBe(false);
  });

  it('sets lang/dir from the registry and links every locale with hreflang + x-default', () => {
    expect(page('ar.html')).toContain('<html lang="ar" dir="rtl"');
    expect(page('de/guide/esim.html')).toContain('<html lang="de" dir="ltr"');
    const html = page('index.html');
    for (const l of LOCALES) expect(html).toMatch(new RegExp(`hreflang="${l}`));
    expect(html).toContain('hreflang="x-default" href="https://ghostbee.io"');
  });

  it('keeps the honest wording and the trademark line', () => {
    const html = page('index.html');
    expect(html).toContain('GrapheneOS is a trademark of the GrapheneOS project.');
    expect(html).toContain(
      'GhostBee is a trading name of T&amp;T 2026 Ltd (company no. 17490180, 71-75 Shelton Street, Covent Garden, London WC2H 9JQ, UK), which also trades as Roambee.',
    );
    expect(html).toContain(
      'GhostBee is not affiliated with or endorsed by the GrapheneOS project.',
    );
    expect(html).not.toMatch(/untraceable|100% anonymous/i);
    expect(html).not.toMatch(/x GrapheneOS/);
  });

  it('is GhostBee on ghostbee.io: title, wordmark, canonical, og:url (no Roambee Ghost)', () => {
    const html = page('index.html');
    expect(html).toContain('<title>GhostBee: eSIM for GrapheneOS</title>');
    expect(html).toMatch(/class="mark__word"[^>]*>ghostbee<span class="mark__cur"/);
    expect(html).toContain('<meta property="og:site_name" content="GhostBee"');
    expect(html).toContain('<link rel="canonical" href="https://ghostbee.io"');
    expect(html).toContain('<meta property="og:url" content="https://ghostbee.io"');
    // Every page has its own social card, rendered at build time (scripts/og.mjs).
    expect(html).toContain(
      '<meta property="og:image" content="https://ghostbee.io/og/en/home.jpg"',
    );
    expect(page('ar/guide/esim.html')).toContain(
      '<meta property="og:image" content="https://ghostbee.io/og/ar/guide/esim.jpg"',
    );
    for (const f of [
      'og/en/home.jpg',
      'og/ar/guide/esim.jpg',
      'og/zh/guide.jpg',
      'og/bn/donate.jpg',
    ]) {
      const jpg = readFileSync(join(out, f));
      expect(jpg.subarray(0, 3).toString('hex'), f).toBe('ffd8ff');
      expect(jpg.length, f).toBeLessThan(80 * 1024);
    }
    expect(page('de/guide/esim.html')).toContain(
      '<link rel="canonical" href="https://ghostbee.io/de/guide/esim"',
    );
    for (const f of ['index.html', 'de.html', 'guide/download.html', 'ar/guide/account.html'])
      expect(page(f), f).not.toMatch(/Roambee Ghost|ghost\.roambee\.io|io\.roambee\.ghost/);
  });

  it('orders the plans teaser like the app: Global, regions, Nonstop, countries', () => {
    const html = page('index.html');
    const at = (needle: string) => html.indexOf(needle);
    expect(at('pt__item--global')).toBeGreaterThan(-1);
    expect(at('pt__item--global')).toBeLessThan(at('pt__item--regions'));
    expect(at('pt__item--regions')).toBeLessThan(at('pt__item--nonstop'));
    expect(at('pt__item--nonstop')).toBeLessThan(at('Plans for single countries'));
    // No invented prices before the plans go live.
    expect(html).toContain('Prices appear here when GhostBee plans go live.');
    expect(page('de.html')).toContain('Weltweit');
  });

  it('lists the accepted coins with their marks, and never promises a "GhostBee eSIM" name', () => {
    const html = page('guide/account.html');
    for (const s of ['BTC', 'USDT', 'USDC', 'TRX', 'TON']) expect(html).toContain(`>${s}<`);
    expect(html).toContain('class="cmark');
    // Prepaid credit: limits and the refund rule, honestly.
    expect(html).toContain('from €25 to €2,000');
    expect(html).toContain('up to €2,500');
    expect(html).toContain('only to the address it came from');
    const esim = page('guide/esim.html');
    expect(esim).toContain('the eSIM you just added');
    expect(esim).not.toMatch(/open the GhostBee eSIM|for the GhostBee eSIM/);
  });

  it('ships the icon licences (Tabler MIT) at /licenses.txt, linked from the footer', () => {
    const txt = readFileSync(join(out, 'licenses.txt'), 'utf8');
    expect(txt).toContain('Tabler Icons');
    expect(txt).toContain('MIT License');
    expect(txt).toContain('Paweł Kuna');
    expect(txt).toContain('web3icons');
    expect(page('index.html')).toContain('href="/licenses.txt"');
  });

  it('ships SEO metadata: JSON-LD graph, OG / Twitter per locale, og:locale alternates', () => {
    const ld = (f: string) => {
      const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page(f));
      expect(m, f).toBeTruthy();
      return JSON.parse(m![1]!) as { '@graph': { '@type': string }[] };
    };
    const types = (f: string) => ld(f)['@graph'].map((n) => n['@type']);
    expect(types('index.html')).toEqual(
      expect.arrayContaining(['Organization', 'WebSite', 'WebPage', 'MobileApplication']),
    );
    expect(types('de/guide.html')).toContain('HowTo');
    expect(types('ar/guide/esim.html')).toEqual(
      expect.arrayContaining(['BreadcrumbList', 'TechArticle']),
    );
    expect(types('guide/download.html')).toContain('MobileApplication');
    expect(types('wallpapers.html')).toContain('ImageGallery');
    expect(types('install.html')).toContain('WebApplication');
    expect(types('legal/installer-terms.html')).toContain('BreadcrumbList');
    for (const f of ['index.html', 'de/guide/esim.html'])
      expect(JSON.stringify(ld(f)), f).not.toMatch(/aggregateRating|FAQPage/);
    const de = page('de/guide/esim.html');
    expect(de).toContain('<meta property="og:type" content="article"');
    expect(de).toMatch(/<meta name="twitter:title" content="[^"]+"/);
    expect(de).toContain('<meta property="og:locale" content="de_DE"');
    expect((de.match(/og:locale:alternate/g) ?? []).length).toBe(LOCALES.length - 1);
    expect(page('404.html')).not.toContain('application/ld+json');
  });

  it('renders the HUD footer: start here + library categories, every locale, status line, legal lines', () => {
    const html = page('de/guide/esim.html');
    const foot = html.slice(html.indexOf('<footer'));
    expect(foot).toContain('href="/de/guide#start"');
    for (const c of ['phone', 'daily', 'apps', 'esim', 'nonumber', 'crypto', 'account', 'travel'])
      expect(foot).toContain(`href="/de/guide#lib-${c}"`);
    for (const l of LOCALES) {
      const href = l === 'en' ? '/guide/esim' : `/${l}/guide/esim`;
      expect(foot).toContain(`href="${href}" hreflang="${l}"`);
    }
    expect(foot).toContain('href="mailto:support@roambee.io"');
    expect(foot).toContain('href="mailto:security@roambee.io"');
    // Privacy, terms, refund and contact visible on every page (not only in an accordion).
    const must = foot.slice(foot.indexOf('class="foot__must"'));
    for (const d of ['privacy', 'terms', 'refund'])
      expect(must).toContain(`href="https://roambee.io/legal/${d}"`);
    expect(must).toMatch(/<span>Kontakt:<\/span>\s*<a href="mailto:support@roambee\.io"/);
    expect(foot).toContain('href="/.well-known/security.txt"');
    expect(foot).toContain('/brand/ghost-mark-512.png');
    expect(foot).toMatch(/class="foot__sys"/);
    expect(foot).toContain('GrapheneOS ist eine Marke');
    expect((foot.match(/<details class="fcol/g) ?? []).length).toBe(5);
    for (const f of ['index.html', 'ar.html', 'guide/download.html', '404.html'])
      expect(page(f), f).toContain('class="foot__must"');
  });

  it('every in-site #anchor the footer links to exists on its target page', () => {
    for (const l of LOCALES) {
      const file = l === 'en' ? 'guide/esim.html' : `${l}/guide/esim.html`;
      const html = page(file);
      const foot = html.slice(html.indexOf('<footer'));
      for (const m of foot.matchAll(/href="(\/[^"#]*)#([^"]+)"/g)) {
        const target = m[1] === '/' ? 'index.html' : `${m[1]!.slice(1)}.html`;
        expect(page(target), `${file} → ${m[1]}#${m[2]}`).toContain(`id="${m[2]}"`);
      }
    }
  });

  it('copies the security.txt and the IndexNow key file', () => {
    expect(readFileSync(join(out, '.well-known/security.txt'), 'utf8')).toContain(
      'Contact: mailto:security@roambee.io',
    );
    expect(existsSync(join(out, '147456ce10b564d14d900e0c3b29af88.txt'))).toBe(true);
  });

  it('launch build: indexable, sitemaps, no "in development" strip anywhere', () => {
    expect(checkDist(launchedOut, { launched: true, seo: true })).toEqual([]);
    const lp = (p: string) => readFileSync(join(launchedOut, p), 'utf8');
    for (const f of [
      'index.html',
      'de.html',
      'guide.html',
      'ar/guide/esim.html',
      'guide/download.html',
    ]) {
      const html = lp(f);
      expect(html, f).not.toContain('noindex');
      expect(html, f).not.toContain('class="status"');
      expect(html, f).not.toContain('In development');
    }
    expect(lp('de.html')).not.toMatch(/In Entwicklung/);
    const index = lp('sitemap.xml');
    expect(index.match(/<sitemap>/g)).toHaveLength(LOCALES.length);
    const en = lp('sitemap-en.xml');
    expect(en).toContain('<loc>https://ghostbee.io/guide/esim</loc>');
    expect(en).toContain('hreflang="x-default" href="https://ghostbee.io/guide/esim"');
    // The pre-launch build keeps the strip.
    expect(page('guide.html')).toContain('class="status"');
    // The home hero never links straight to the APK (ads land here): only to /guide/download.
    const hero = lp('index.html').slice(0, lp('index.html').indexOf('</section>'));
    expect(hero).toContain('href="/guide/download"');
    expect(hero).not.toMatch(/href="[^"]*\.apk"/);
  });
});
