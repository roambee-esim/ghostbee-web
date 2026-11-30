import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { LEFTOVERS } from '../scripts/check-links.mjs';
import { pageToMarkdown } from '../scripts/markdown.mjs';
import { toCatalog, toTeaser } from '../scripts/plans.mjs';
import {
  factsJson,
  type LlmsData,
  llmsFullTxt,
  llmsTxt,
  mdPath,
  openApi,
  priceList,
} from '../src/lib/llms';
import type { Release } from '../src/lib/release';
import { AI_CRAWLERS, agentHeaders, mdPage, robotsTxt } from '../src/worker/headers';
import worker, { type Env } from '../src/worker/index';
import { dist } from './helpers/dist';

/**
 * Files for AI assistants and agents (src/lib/llms.ts, scripts/markdown.mjs, the Worker):
 * llms.txt, llms-full.txt, facts.json, openapi.json, the per-page .md alternates and robots.txt.
 */

/** Claims we never make: "anonymous" as a promise, "untraceable", "100 % private", "x GrapheneOS". */
const BANNED: readonly RegExp[] = [
  ...LEFTOVERS,
  /\buntraceable\b/i,
  /\b100\s?%\s?(?:private|secure|anonymous)\b/i,
  /\bx GrapheneOS\b/i,
  /GrapheneOS[- ]approved/i,
  /official GrapheneOS eSIM/i,
];
const banned = (s: string) => BANNED.filter((r) => r.test(s)).map((r) => String(r));

const plan = (eur: number, gb: number, days: number) => ({
  id: crypto.randomUUID(),
  kind: 'data',
  dataMb: gb * 1024,
  days,
  prices: { EUR: eur, USD: eur + 100 },
});
const SHAPES: [number, number][] = [
  [1, 7],
  [3, 15],
  [5, 30],
  [10, 30],
  [20, 30],
];
const plans = (base: number) => SHAPES.map(([gb, d], i) => plan(base + i * 400, gb, d));
const RESPONSE = {
  version: 'v-test',
  chargeCurrency: 'EUR',
  destinations: [
    { id: 'c:rs', name: 'Serbia', kind: 'country', plans: plans(390), nonstop: null },
    { id: 'r:glb', name: 'Global', kind: 'region', plans: plans(890), nonstop: null },
    {
      id: 'r:eu',
      name: 'Europe',
      kind: 'region',
      plans: plans(290),
      nonstop: {
        kind: 'daily',
        dailyMb: 2048,
        throttleKbps: 1000,
        minDays: 1,
        maxDays: 3,
        fairUse: '2 GB a day at full speed, then up to 1 Mbps for the rest of the day.',
        plans: [1, 3].map((days) => ({
          id: crypto.randomUUID(),
          kind: 'daily',
          days,
          dailyMb: 2048,
          throttleKbps: 1000,
          dataMb: 2048 * days,
          prices: { EUR: 290 * days, USD: 290 * days },
          perDayPrices: { EUR: 290, USD: 290 },
        })),
      },
    },
    { id: 'c:de', name: 'Germany', kind: 'country', plans: plans(490), nonstop: null },
  ],
  featured: {
    groups: [
      { key: 'global', destinationIds: ['r:glb'] },
      { key: 'regions', destinationIds: ['r:eu'] },
      { key: 'nonstop', destinationIds: ['r:eu'] },
      { key: 'countries', destinationIds: ['c:de', 'c:rs'] },
    ],
  },
  assets: [
    { id: 'btc-bitcoin', symbol: 'BTC', network: 'bitcoin', networkName: 'Bitcoin', enabled: true },
    { id: 'x-off', symbol: 'XMR', network: 'monero', networkName: 'Monero', enabled: false },
  ],
  markupPct: 0,
  quoteMinutes: 30,
  credit: { minTopupCents: 2500, maxTopupCents: 200000, maxBalanceCents: 250000 },
};
const RELEASE: Release = {
  package: 'io.ghostbee.app',
  version: '9.8.7',
  versionCode: 42,
  minSdk: 24,
  size: 1234567,
  sha256: 'ab'.repeat(32),
  certSha256: Array(32).fill('CD').join(':'),
  file: 'ghostbee-9.8.7.apk',
  path: '/download/ghostbee-9.8.7.apk',
  url: 'https://ghostbee.io/download/ghostbee-9.8.7.apk',
  releasedAt: '2026-12-24',
};
const DATA: LlmsData = {
  plans: { ...toTeaser(RESPONSE, '2026-12-01'), catalog: toCatalog(RESPONSE) },
  release: RELEASE,
  built: '2026-12-01',
};
const EMPTY: LlmsData = { plans: undefined, release: null, built: '2026-12-01' };

/** Every "€x.xx" in a text. */
const euros = (s: string) => [...s.matchAll(/€(\d+(?:,\d{3})*\.\d{2})/g)].map((m) => m[1]!);
const catalogEuros = () => {
  const c = DATA.plans!.catalog!;
  const xs = c.destinations.flatMap((d) => [
    ...d.plans.map((p) => p.eur),
    ...(d.nonstop?.plans.flatMap((p) => [p.eur, p.perDayEur ?? p.eur]) ?? []),
  ]);
  return new Set(
    [...xs, 25, 2000, 2500].map((n) => n.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')),
  );
};

describe('llms.txt (from build data)', () => {
  const txt = llmsTxt(DATA);

  it('follows llmstxt.org: H1, a blockquote summary, a Last updated date', () => {
    expect(txt.startsWith('# GhostBee\n')).toBe(true);
    expect(txt).toMatch(/^> GhostBee sells Ghost data/m);
    expect(txt).toContain('Last updated: 2026-12-24'); // the newest date: the release
  });

  it('states the key facts plainly', () => {
    for (const s of [
      'GrapheneOS',
      '12-word recovery phrase',
      'no email address, no phone number',
      'crypto',
      'prepaid credit',
      'T&T 2026 Ltd, trading as Roambee',
      'Not affiliated with or endorsed by the GrapheneOS project',
      'IMEI',
      'support@roambee.io',
      "We don't sell plans for sanctioned destinations",
      'there is no iPhone app',
      'https://ghostbee.io/facts.json',
      'https://ghostbee.io/openapi.json',
      'https://ghostbee.io/llms-full.txt',
    ])
      expect(txt).toContain(s);
  });

  it('has the release from the build (version, SHA-256, signing certificate)', () => {
    expect(txt).toContain('Version 9.8.7, released 2026-12-24');
    expect(txt).toContain(RELEASE.sha256);
    expect(txt).toContain(RELEASE.certSha256);
    expect(txt).toContain('https://ghostbee.io/download/latest.json');
  });

  it('has only prices that are in the build-time plan data', () => {
    const known = catalogEuros();
    const found = euros(txt);
    expect(found.length).toBeGreaterThan(3);
    for (const e of found) expect(known, `€${e}`).toContain(e);
    expect(txt).toContain('Global: One eSIM with data in many countries. From €8.90.');
    expect(txt).toContain('Europe from €2.90');
    expect(txt).toContain('Single countries: from €3.90.');
    expect(txt).toContain('from €2.90 a day');
    expect(txt).toContain('Coins and networks offered at checkout: BTC (Bitcoin).');
  });

  it('makes no banned claim', () => {
    expect(banned(txt)).toEqual([]);
    expect(banned(llmsFullTxt(DATA))).toEqual([]);
    expect(banned(llmsTxt(EMPTY))).toEqual([]);
    // The guard itself works.
    expect(banned('GhostBee keeps you anonymous and untraceable')).toHaveLength(2);
    expect(banned('Is GhostBee anonymous? We don’t claim that.')).toEqual([]);
  });

  it('without plan or release data it invents nothing', () => {
    const e = llmsTxt(EMPTY);
    expect(euros(e)).toEqual([]);
    expect(e).toContain('No APK is published in this build');
    expect(e).not.toContain('https://ghostbee.io/download/latest.json');
    expect(factsJson(EMPTY).plans).toBeNull();
    expect(factsJson(EMPTY).app.release).toBeNull();
  });
});

describe('llms-full.txt and the price list', () => {
  it('lists every plan of every destination with its exact price', () => {
    const p = priceList(DATA.plans!.catalog!, '2026-12-01');
    expect(p).toContain('| Destination | 1 GB · 7 days | 3 GB · 15 days | 5 GB · 30 days |');
    expect(p).toContain('| Germany | €4.90 (US$5.90) | €8.90 (US$9.90) | €12.90 (US$13.90) |');
    expect(p).toContain('| Europe | 2 GB | €2.90 (US$2.90) | €8.70 (US$8.70) |');
    for (const e of euros(p)) expect(catalogEuros()).toContain(e);
    expect(p).not.toContain('XMR'); // disabled assets are not offered
  });

  it('has one page marker per English page, filled in after the build', () => {
    const full = llmsFullTxt(DATA);
    expect(full).toContain('<!-- ghost:page /index.md -->');
    expect(full).toContain('<!-- ghost:page /guide/esim.md -->');
    expect(full).toContain('<!-- ghost:page /guide/how-esim-works.md -->');
  });
});

describe('facts.json', () => {
  it('is structured, small and honest', () => {
    const f = factsJson(DATA);
    expect(f.product.account).toMatchObject({ recoveryPhraseWords: 12, email: false });
    expect(f.product.payment.card).toBe(false);
    expect(f.plans?.fromEur).toEqual({ global: 8.9, country: 3.9, nonstopPerDay: 2.9 });
    expect(f.plans?.destinations.find((d) => d.id === 'r:eu')).toMatchObject({
      fromEur: 2.9,
      nonstopFromEurPerDay: 2.9,
    });
    expect(f.app.release?.version).toBe('9.8.7');
    expect(f.legal.companyNumber).toBe('17490180');
    expect(f.privacy.anonymous).toMatch(/^Not claimed/);
    expect(JSON.stringify(f)).not.toMatch(/utm_|gclid|fbclid/);
  });
});

describe('openapi.json', () => {
  const doc = JSON.parse(JSON.stringify(openApi(DATA)));

  it('is OpenAPI 3.1 for https://ghostbee.io/api with only GET endpoints', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers).toEqual([{ url: 'https://ghostbee.io/api' }]);
    const ops = Object.values(doc.paths as Record<string, Record<string, unknown>>).flatMap((p) =>
      Object.keys(p),
    );
    expect(ops.length).toBeGreaterThan(0);
    for (const m of ops) expect(m).toBe('get');
  });

  it('documents only public, unauthenticated, read-only routes', () => {
    expect(Object.keys(doc.paths)).toEqual(['/v1/ghost/plans']);
    for (const x of ['pow', 'signup', 'signin', 'checkout', 'orders', 'credit', 'session'])
      expect(Object.keys(doc.paths).join(' ')).not.toContain(x);
    expect(doc.components.securitySchemes).toBeUndefined();
    expect(JSON.stringify(doc)).not.toMatch(/"security"|"(?:post|put|patch|delete)"/);
  });

  it('describes the real response shape', () => {
    const shape = doc.components.schemas.PlansResponse;
    expect(shape.required.sort()).toEqual(Object.keys(RESPONSE).sort());
    const dest = doc.components.schemas.Destination;
    expect(dest.required.sort()).toEqual(Object.keys(RESPONSE.destinations[0]!).sort());
    const p = doc.components.schemas.Plan;
    expect(p.required.sort()).toEqual(Object.keys(RESPONSE.destinations[0]!.plans[0]!).sort());
    const ns = doc.components.schemas.NonstopPlan;
    expect(ns.required.sort()).toEqual(
      Object.keys(RESPONSE.destinations[2]!.nonstop!.plans[0]!).sort(),
    );
  });
});

describe('Markdown alternates (converter)', () => {
  const html = `<!doctype html><html lang="de" dir="ltr"><head><title>T | GhostBee</title>
    <meta name="description" content="D &amp; more"><link rel="canonical" href="https://ghostbee.io/de/guide/x"></head>
    <body><header>nav</header><main id="main"><nav class="crumbs"><a href="/">GhostBee</a></nav>
    <h1>Titel</h1><p class="lede">Ein <strong>Satz</strong> mit <a href="/de/guide/esim">Link</a>.</p>
    <section><h2 id="h-a"><span>1. Schritt</span> <span class="chip chip--warning">Warnung</span></h2>
    <ol class="steps"><li><p>Öffne <strong>Einstellungen</strong>.</p></li><li><p>Weiter</p></li></ol>
    <div class="callout" role="note"><span class="chip">Hinweis</span><p>Wichtig.</p></div>
    <div class="term"><p class="term__label">Beispiel</p><div class="term__row"><code id="c" dir="ltr">LPA:1$…</code><button hidden>Copy</button></div></div>
    <table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1 | 2</td><td>3</td></tr></tbody></table>
    <dl><div><dt>Version</dt><dd>1.0</dd></div></dl>
    <details><summary>Frage?</summary><div class="faq__a"><p>Antwort.</p></div></details>
    <p hidden>versteckt</p><p aria-hidden="true">deko</p><div data-md="skip"><p>UI</p></div>
    <button>Klick</button><script>alert(1)</script><svg><text>x</text></svg>
    <figure class="shot"><img src="/shots/a.webp" alt="Bild"><figcaption>Bild</figcaption></figure>
    </section></main><footer><div class="foot__legal"><p>GhostBee is a trading name of T&amp;T 2026 Ltd.</p></div></footer></body></html>`;
  const { md, meta } = pageToMarkdown(html);

  it('keeps the content and its structure, in the page language', () => {
    expect(meta).toEqual({
      title: 'T | GhostBee',
      description: 'D & more',
      url: 'https://ghostbee.io/de/guide/x',
      lang: 'de',
    });
    expect(md).toMatch(/^---\ntitle: "T \| GhostBee"\n/);
    expect(md).toContain('language: de');
    expect(md).toContain('# Titel');
    expect(md).toContain('Ein **Satz** mit [Link](https://ghostbee.io/de/guide/esim).');
    expect(md).toContain('## 1. Schritt (Warnung)');
    expect(md).toContain('1. Öffne **Einstellungen**.\n2. Weiter');
    expect(md).toContain('> **Hinweis:** Wichtig.');
    expect(md).toContain('Beispiel\n\n```\nLPA:1$…\n```');
    expect(md).toContain('| A | B |\n| --- | --- |\n| 1 \\| 2 | 3 |');
    expect(md).toContain('- **Version**: 1.0');
    expect(md).toContain('**Frage?**\n\nAntwort.');
    expect(md).toContain('![Bild](https://ghostbee.io/shots/a.webp)');
    expect(md).toMatch(/---\n\nGhostBee is a trading name of T&T 2026 Ltd\.\n$/);
  });

  it('drops what a reader without JavaScript never sees', () => {
    for (const s of ['versteckt', 'deko', 'UI', 'Klick', 'Copy', 'alert', 'nav', 'GhostBee](https'])
      expect(md).not.toContain(s);
  });

  it('names each page’s file after the HTML file', () => {
    expect(mdPath('/')).toBe('/index.md');
    expect(mdPath('/de')).toBe('/de.md');
    expect(mdPath('/guide/esim')).toBe('/guide/esim.md');
    expect(mdPage('/index.md')).toBe('/');
    expect(mdPage('/de/guide/esim.md')).toBe('/de/guide/esim');
  });
});

describe('Worker: agent files and robots.txt', () => {
  const assets = (type: string) =>
    ({
      fetch: async () => new Response('x', { headers: { 'content-type': type } }),
    }) as unknown as Fetcher;
  const get = (path: string, type: string) =>
    worker.fetch(new Request(`https://ghostbee.io${path}`), {
      ASSETS: assets(type),
      PUBLIC_LAUNCH: 'true',
    } as Env);

  it('serves .md as text/markdown with the security headers and a canonical Link', async () => {
    const res = await get('/de/guide/esim.md', 'application/octet-stream');
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('link')).toBe('<https://ghostbee.io/de/guide/esim>; rel="canonical"');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await get('/index.md', 'text/plain')).headers.get('link')).toBe(
      '<https://ghostbee.io>; rel="canonical"',
    );
  });

  it('serves llms.txt, llms-full.txt, facts.json and openapi.json with a charset', async () => {
    expect((await get('/llms.txt', 'text/plain')).headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect((await get('/llms-full.txt', 'text/plain')).headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    for (const p of ['/facts.json', '/openapi.json']) {
      const r = await get(p, 'application/json');
      expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(r.headers.get('access-control-allow-origin')).toBe('*');
    }
    expect(agentHeaders('/guide/esim', 200)).toEqual({});
    expect(agentHeaders('/guide/esim.md', 404)).toEqual({});
  });

  it('robots.txt names the AI crawlers, keeps /api/ out and points at llms.txt and the sitemap', () => {
    const r = robotsTxt(true);
    for (const ua of [
      'OAI-SearchBot',
      'ChatGPT-User',
      'GPTBot',
      'PerplexityBot',
      'Perplexity-User',
      'ClaudeBot',
      'Claude-SearchBot',
      'Claude-User',
      'Google-Extended',
      'Googlebot',
      'Bingbot',
      'Applebot',
      'Applebot-Extended',
      'DuckAssistBot',
      'MistralAI-User',
      'meta-externalagent',
      'CCBot',
    ])
      expect(r).toContain(`User-agent: ${ua}\n`);
    expect(AI_CRAWLERS).toHaveLength(17);
    expect(r).toContain('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /api-apk/\n');
    expect(r).toContain('# Plain-text summary for AI assistants: https://ghostbee.io/llms.txt');
    expect(r).toContain('Sitemap: https://ghostbee.io/sitemap.xml\n');
    expect(robotsTxt(false)).toBe('User-agent: *\nDisallow: /\n');
  });
});

/* ---- the launch build ---------------------------------------------------------------------- */

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );

let out = '';
beforeAll(async () => {
  out = await dist('launched');
}, 240_000);

describe('launch build: agent files', () => {
  const read = (f: string) => readFileSync(join(out, f), 'utf8');

  it('has llms.txt, llms-full.txt (filled, under 2 MB), facts.json and openapi.json', () => {
    for (const f of ['llms.txt', 'llms-full.txt', 'facts.json', 'openapi.json'])
      expect(existsSync(join(out, f)), f).toBe(true);
    const full = read('llms-full.txt');
    expect(full).not.toContain('<!-- ghost:page');
    expect(full).toContain('Source: https://ghostbee.io/guide/esim\n\n');
    expect(full).toContain('# eSIM on GrapheneOS');
    expect(statSync(join(out, 'llms-full.txt')).size).toBeLessThan(2 * 1024 * 1024);
    expect(banned(read('llms.txt'))).toEqual([]);
    expect(banned(full)).toEqual([]);
    JSON.parse(read('facts.json'));
    expect(JSON.parse(read('openapi.json')).openapi).toBe('3.1.0');
  });

  it('every ghostbee.io link in llms.txt and llms-full.txt resolves in dist', () => {
    const worker = [/^\/api\//, /^\/robots\.txt$/];
    const missing: string[] = [];
    for (const f of ['llms.txt', 'llms-full.txt']) {
      for (const m of read(f).matchAll(/https:\/\/ghostbee\.io(\/[^\s)<>`"'|,;]*)?/g)) {
        const path = decodeURIComponent((m[1] ?? '/').replace(/[#?].*$/, '').replace(/\.$/, ''));
        if (worker.some((r) => r.test(path))) continue;
        const p = path === '/' ? 'index.html' : path.slice(1);
        if (
          ![p, `${p}.html`].some((c) => existsSync(join(out, c)) && statSync(join(out, c)).isFile())
        )
          missing.push(`${f}: ${path}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('every indexable page has its .md alternate, linked from its head, same language', () => {
    let n = 0;
    for (const f of walk(out).filter((x) => x.endsWith('.html'))) {
      const rel = relative(out, f);
      const html = readFileSync(f, 'utf8');
      const head = html.slice(0, html.indexOf('</head>'));
      const href = /<link rel="alternate" type="text\/markdown" href="([^"]+)"/.exec(head)?.[1];
      if (rel === '404.html' || /<meta name="robots" content="noindex/.test(head)) {
        expect(href, rel).toBeUndefined();
        continue;
      }
      expect(href, rel).toBe(`/${rel.replace(/\.html$/, '.md')}`);
      const md = readFileSync(join(out, href!), 'utf8');
      const canon = /<link rel="canonical" href="([^"]+)"/.exec(head)![1]!;
      expect(md).toContain(`\nurl: ${canon}\n`);
      expect(md).toContain(`\nlanguage: ${/<html lang="([^"]+)"/.exec(html)![1]}\n`);
      expect(md).toMatch(/\n# \S/);
      n++;
    }
    expect(n).toBeGreaterThan(100);
    const de = read('de/guide/esim.md');
    expect(de).toContain('language: de');
    expect(de).not.toContain('<button');
  });

  it('the home page answers the first questions in plain HTML text (no FAQPage markup)', () => {
    const html = read('index.html');
    for (const s of ['What is GhostBee?', 'Which phones does it work on?', 'How do I pay?'])
      expect(html).toContain(s);
    expect(html).toContain('Is GhostBee anonymous?');
    expect(html).not.toContain('FAQPage');
    expect(read('index.md')).toContain('**Is GhostBee anonymous?**');
  });
});
