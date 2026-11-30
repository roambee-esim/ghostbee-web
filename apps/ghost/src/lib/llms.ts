/**
 * Files for AI assistants and agents (docs/runbooks/ghost.md, "AI discoverability"), all built at
 * build time from the same data as the pages, so they never drift:
 *
 *   /llms.txt        a short English summary (llmstxt.org): what GhostBee is, key facts with the
 *                    real "from" prices, how it works, the app release, privacy, limits, URLs
 *   /llms-full.txt   the same facts, the full price list, then every indexable English page as
 *                    Markdown (the pages are filled in by scripts/markdown.mjs after the build:
 *                    PAGE_MARKER lines below)
 *   /facts.json      the same facts as structured JSON (plans, prices, devices, app, support, legal)
 *   /openapi.json    OpenAPI 3.1 of the public read-only Ghost API endpoint (GET plans)
 *
 * Sources: src/data/plans.json (scripts/plans.mjs, the live Ghost plans endpoint at build time),
 * src/data/release.json (scripts/release.mjs, the same data as /download/latest.json), the `ghost`
 * i18n catalog (EN), the guide registry and the guide library. Honest wording only: no
 * "anonymous" promise, no "untraceable", no "x GrapheneOS", no invented price. Tested in
 * test/llms.test.ts.
 */
import { kitApps } from '../components/appkit/catalog';
import { appsTr } from '../components/appkit/i18n';
import { OFFICIAL_INSTALLER } from '../components/installer/links';
import { FAMILIES, WALLPAPERS } from '../components/wallpapers/data';
import { ANDROID_CERT_SHA256, ANDROID_PACKAGE } from '../worker/assetlinks';
import { GUIDE } from './guide';
import {
  CHECKED,
  DEFAULT,
  type GhostLocale,
  LOCALES_BUILT,
  localePath,
  tr as makeTr,
  nativeName,
} from './i18n';
import {
  builtGuides,
  guideText,
  LIBRARY_CATEGORIES,
  type LibraryGuide,
  plain,
  ui,
} from './library';
import { RELEASE, type Release } from './release';
import { PLANS, type Plans } from './seo';
import { COMPANY, MAIN_URL, SAME_AS, SECURITY_EMAIL, SITE_URL, SUPPORT_EMAIL } from './site';

type Catalog = NonNullable<Plans['catalog']>;
type Destination = Catalog['destinations'][number];

export interface LlmsData {
  plans?: Plans;
  release: Release | null;
  /** Build date (YYYY-MM-DD): the fallback for "Last updated". */
  built: string;
}

const today = () =>
  new Date(
    process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now(),
  )
    .toISOString()
    .slice(0, 10);

export const defaultData = (): LlmsData => ({ plans: PLANS, release: RELEASE, built: today() });

const EN = makeTr(DEFAULT);
const t = EN.t;
const list = EN.list;

/** Absolute URL of a page path in a locale (`/` → https://ghostbee.io). */
export const abs = (path: string, locale: GhostLocale = DEFAULT): string => {
  const p = localePath(locale, path);
  return `${SITE_URL}${p === '/' ? '' : p}`;
};

/**
 * The Markdown alternate of a page (its locale path): `/` → `/index.md`, `/de` → `/de.md`,
 * `/guide/esim` → `/guide/esim.md`. The same file name as the built HTML (`build.format: 'file'`).
 */
export const mdPath = (localizedPath: string): string =>
  localizedPath === '/' ? '/index.md' : `${localizedPath}.md`;

/** scripts/markdown.mjs replaces each of these lines with that page's English Markdown. */
export const PAGE_MARKER = (path: string) => `<!-- ghost:page ${mdPath(path)} -->`;

const money = (n: number, currency = 'EUR') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(n);
const join = (xs: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(xs);
const gb = (n: number) => `${n} GB`;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/* ---- plan facts ------------------------------------------------------------------------------ */

const minOrNull = (xs: number[]) => (xs.length ? Math.min(...xs) : null);
const isGlobal = (d: Destination) => d.id === 'r:glb' || d.id === 'r:glp';
const lowest = (d: Destination) =>
  d.plans.length ? Math.min(...d.plans.map((p) => p.eur)) : undefined;

/** The plan sizes most destinations have ("1 GB / 7 days"), in size order. */
export function commonShapes(c: Catalog): { gb: number; days: number; count: number }[] {
  const n = new Map<string, { gb: number; days: number; count: number }>();
  for (const d of c.destinations)
    for (const p of d.plans) {
      const k = `${p.gb}/${p.days}`;
      const e = n.get(k) ?? { gb: p.gb, days: p.days, count: 0 };
      e.count++;
      n.set(k, e);
    }
  const half = c.destinations.length / 2;
  return [...n.values()].filter((s) => s.count >= half).sort((a, b) => a.gb - b.gb);
}

export interface NonstopFacts {
  destinations: Destination[];
  fromPerDayEur?: number;
  /** Full-speed GB a day → destination names (the standard amount has the most). */
  byDaily: { gb: number; names: string[] }[];
  lengths: number[];
  throttleKbps?: number;
  fairUse?: string;
}

export function nonstopFacts(c: Catalog): NonstopFacts {
  const ds = c.destinations.filter((d) => d.nonstop);
  const per = ds.flatMap((d) => d.nonstop!.plans.flatMap((p) => p.perDayEur ?? []));
  const by = new Map<number, string[]>();
  for (const d of ds) by.set(d.nonstop!.dailyGb, [...(by.get(d.nonstop!.dailyGb) ?? []), d.name]);
  return {
    destinations: ds,
    fromPerDayEur: per.length ? Math.min(...per) : undefined,
    byDaily: [...by.entries()]
      .map(([g, names]) => ({ gb: g, names }))
      .sort((a, b) => b.names.length - a.names.length),
    lengths: [...new Set(ds.flatMap((d) => d.nonstop!.plans.map((p) => p.days)))].sort(
      (a, b) => a - b,
    ),
    throttleKbps: ds[0]?.nonstop?.throttleKbps,
    fairUse: ds[0]?.nonstop?.fairUse,
  };
}

const speed = (kbps: number) => (kbps >= 1000 ? `${kbps / 1000} Mbps` : `${kbps} kbps`);

function nonstopLine(c: Catalog): string | undefined {
  const n = nonstopFacts(c);
  if (!n.destinations.length) return undefined;
  const [std, ...other] = n.byDaily;
  const others = other.map((o) => `${gb(o.gb)} in ${join(o.names)}`);
  return `Nonstop (daily data): ${gb(std!.gb)} a day at full speed${others.length ? ` (${others.join('; ')})` : ''}${n.throttleKbps ? `, then up to ${speed(n.throttleKbps)} for the rest of the day` : ''}; ${join(n.lengths.map(String))} days; ${n.destinations.length} destinations${n.fromPerDayEur !== undefined ? `; from ${money(n.fromPerDayEur)} a day` : ''}.`;
}

function coinsLine(c: Catalog): string {
  const by = new Map<string, string[]>();
  for (const a of c.assets) by.set(a.symbol, [...(by.get(a.symbol) ?? []), a.network]);
  return join([...by.entries()].map(([s, nets]) => `${s} (${nets.join(', ')})`));
}

/* ---- sections -------------------------------------------------------------------------------- */

/** "Last updated": the newest date the facts depend on (prices, release, guides, path checks). */
export function lastUpdated(d: LlmsData = defaultData()): string {
  const dates = [
    d.plans?.asOf,
    d.release?.releasedAt,
    CHECKED.toISOString().slice(0, 10),
    ...builtGuides().map((g) => g.en?.meta.factsChecked),
  ].filter((x): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x));
  return dates.sort().at(-1) ?? d.built;
}

const summary = () =>
  `> GhostBee sells Ghost data: prepaid eSIM data plans, made for Pixel phones running GrapheneOS. An account is a handle you make up and a 12-word recovery phrase (a passkey is optional): no email address, no phone number, no name. Plans are priced in EUR and paid in crypto, or from prepaid credit topped up in crypto. GhostBee is a Roambee product: ${COMPANY.name}, trading as Roambee (company no. ${COMPANY.number}, England and Wales). Not affiliated with or endorsed by the GrapheneOS project.`;

function machineReadable(r: Release | null): string {
  return `Machine-readable:
- Facts as JSON: ${SITE_URL}/facts.json
- Public API (read-only, OpenAPI 3.1): ${SITE_URL}/openapi.json
- Every page as Markdown: the page URL + \`.md\` (home: ${SITE_URL}/index.md, e.g. ${SITE_URL}/guide/esim.md, ${SITE_URL}/de/guide/esim.md); each HTML page links its own with \`<link rel="alternate" type="text/markdown">\`
- Full text with every price and every English page: ${SITE_URL}/llms-full.txt${r ? `\n- App release file: ${SITE_URL}/download/latest.json` : ''}`;
}

function whoFor(): string {
  return `## Who it is for
- People with a Pixel phone on GrapheneOS, or about to install it, who want mobile data without giving an email address, a phone number or a name.
- People who can pay in crypto: there is no card payment.
- Not a fit for: calls and SMS on the eSIM (it is data only and has no phone number), iPhone (the app is for Android only), or hiding a phone from the mobile network: no eSIM can do that (see Privacy below).`;
}

function keyFacts(d: LlmsData): string {
  const c = d.plans?.catalog;
  const lines: string[] = [];
  lines.push(
    `- Data only: ${t('home.what.items.2.b')} ${t('guide.esim.lede')} GhostBee eSIMs need data roaming on for that eSIM.`,
  );
  if (c && d.plans) {
    const regions = c.destinations.filter((x) => x.kind === 'region');
    const countries = c.destinations.filter((x) => x.kind === 'country');
    const shapes = commonShapes(c);
    const glb = c.destinations.find((x) => x.id === 'r:glb');
    const glbFrom = glb && lowest(glb);
    const regional = regions
      .filter((r) => !isGlobal(r))
      .flatMap((r) => {
        const f = lowest(r);
        return f === undefined ? [] : [`${r.name} from ${money(f)}`];
      });
    const cFrom = Math.min(...countries.flatMap((x) => lowest(x) ?? []));
    lines.push(
      `- Plans on sale (prices as of ${d.plans.asOf}): ${countries.length} single-country plans and ${regions.length} regional plans (including Global). Most destinations offer ${join(shapes.map((s) => `${gb(s.gb)} / ${days(s.days)}`))}; some have fewer or other sizes (full list: ${SITE_URL}/llms-full.txt).`,
    );
    if (glbFrom !== undefined)
      lines.push(`- Global: ${t('home.plans.global')} From ${money(glbFrom)}.`);
    if (regional.length) lines.push(`- Regional: ${regional.join('; ')}.`);
    if (Number.isFinite(cFrom)) lines.push(`- Single countries: from ${money(cFrom)}.`);
    const ns = nonstopLine(c);
    if (ns) lines.push(`- ${ns}`);
    lines.push('- Prices are charged in EUR; USD amounts are for orientation only.');
  } else {
    lines.push(`- Plans and prices: ${t('home.plans.pending')}`);
  }
  lines.push(`- Payment: ${t('guide.account.pay.p.0')} ${t('guide.account.pay.p.1')}`);
  if (c?.assets.length) lines.push(`- Coins and networks offered at checkout: ${coinsLine(c)}.`);
  lines.push(`- Prepaid credit: ${list<string>('guide.account.credit.p').join(' ')}`);
  lines.push(
    `- Account: ${list<string>('guide.account.handle.p')[0]} ${list<string>('guide.account.phrase.p').join(' ')}`,
  );
  lines.push(`- Passkey (optional): ${list<string>('guide.account.passkey.p')[0]}`);
  return `## Key facts\n${lines.join('\n')}`;
}

function howItWorks(): string {
  return `## How it works
1. Choose a Pixel that GrapheneOS supports and install GrapheneOS with the official web installer (guide: ${abs('/guide/pixel')}, ${abs('/guide/install')}), or with the GhostBee setup wizard (Beta, unofficial): ${abs('/install')}.
2. Install the GhostBee app (APK, below), create an account with a handle, and write the 12-word recovery phrase down on paper.
3. Pick a plan in the app and pay in crypto, or from prepaid credit.
4. On the phone: ${t('guide.esim.lede')} Turn on Roaming for that eSIM (guide: ${abs('/guide/esim')}).
5. If you also have a main SIM, it keeps working for calls and texts; choose the GhostBee eSIM for mobile data.`;
}

function appSection(r: Release | null): string {
  const cert = r?.certSha256 ?? ANDROID_CERT_SHA256[0];
  const lines = r
    ? [
        `- GhostBee for Android (package \`${ANDROID_PACKAGE}\`), an APK signed by us. Version ${r.version}, released ${r.releasedAt}, ${r.size} bytes.`,
        `- Download: ${r.url} (latest: ${SITE_URL}/download/ghostbee.apk, release file: ${SITE_URL}/download/latest.json)`,
        `- APK SHA-256: \`${r.sha256}\``,
      ]
    : [
        `- GhostBee for Android (package \`${ANDROID_PACKAGE}\`): ${t('home.download.body')}`,
        '- No APK is published in this build of the site.',
      ];
  if (cert) lines.push(`- Signing certificate SHA-256: \`${cert}\``);
  lines.push(
    `- Works on: ${t('download.requiresValue')} No Google Play services needed. Not in Google Play.`,
    `- What the app asks for: ${list<string>('guide.download.perms.list').join(' ')}`,
    `- Obtainium can also install and update it: source URL ${abs('/guide/download')}${r ? ` (or the release file ${SITE_URL}/download/latest.json)` : ''}. ${t('guide.download.obtainiumLive.note')}`,
    `- Source code: ${t('guide.download.source.p.0')}`,
    `- Download and verification guide: ${abs('/guide/download')}`,
  );
  return `## The app\n${lines.join('\n')}`;
}

function toolsSection(): string {
  const apps = appsTr(DEFAULT).t;
  const kit = kitApps().length;
  return `## Setup wizard, App Kit and wallpapers (free, no account)
- [Setup wizard (Beta)](${abs('/install')}): ${t('home.paths.wizard')} ${t('installer.meta.description')} ${t('installer.hero.unofficial')} ${t('installer.hero.recommend')} Browsers: ${t('browserSupport.supported.installer')}
- [Visual guide](${abs('/install/visual')}): ${t('visualizer.metaDescription')}
- [App Kit](${abs('/apps')}): ${apps('meta.description')} ${kit} apps in the catalog.
- [Wallpapers](${abs('/wallpapers')}): ${WALLPAPERS.length} wallpapers in ${FAMILIES.length} series. ${t('wallpapers.meta.description')}`;
}

function rows(key: string): string[] {
  return list<{ d: string; n: string }>(`home.table.${key}.rows`).map((r) => `${r.d}: ${r.n}`);
}

function privacySection(): string {
  const faq = list<{ q: string; a: string }>('guide.privacy.faq');
  const anon = faq.find((f) => /anonymous/i.test(f.q));
  return `## Privacy, plainly
- ${anon ? `${anon.q} ${anon.a}` : t('home.table.lede')}
- We keep: ${rows('keep').join(' ')}
- We never ask for: ${rows('never').join(' ')}
- We don't store: ${rows('notStored').join(' ')}
- Others still see: ${rows('others').join(' ')}
- This site: ${t('footer.noTracking')} The pages work with JavaScript turned off.
- Privacy FAQ: ${abs('/guide/privacy')}; what the network sees: ${abs('/guide/what-the-network-sees')}`;
}

function limitsSection(): string {
  return `## Limits
- Made for Pixel phones on GrapheneOS. The app is an Android APK (Android 7 or newer); there is no iPhone app.
- Data only: no phone number, no calls or SMS on the eSIM.
- Crypto only (or credit topped up in crypto): no card, no bank transfer.
- We don't sell plans for sanctioned destinations, and we check the addresses a payment comes from against a local copy of the US sanctions list (OFAC SDN).
- Lost phrase and no passkey: the account can't be restored. eSIMs already on the phone keep working.
- The setup wizard is Beta and not yet tested on every Pixel model; the official GrapheneOS installer is the safest choice.`;
}

function supportSection(): string {
  return `## Support and legal
- Support: ${SUPPORT_EMAIL}. ${t('footer.support.phrase')}
- Security reports: ${SECURITY_EMAIL} (${SITE_URL}/.well-known/security.txt)
- ${t('footer.company')} GhostBee is a Roambee product (${MAIN_URL}).
- ${t('footer.trademark')}
- Legal texts (on roambee.io; the English text is binding): terms ${MAIN_URL}/legal/terms, refund policy ${MAIN_URL}/legal/refund, privacy notice ${MAIN_URL}/legal/privacy.${SAME_AS.length ? `\n- Official profiles: ${SAME_AS.join(', ')}` : ''}`;
}

const langLinks = (path: string) =>
  LOCALES_BUILT.filter((l) => l !== DEFAULT)
    .map((l) => `[${nativeName(l)}](${abs(path, l)})`)
    .join(' · ');

function pagesSection(): string {
  const main = [
    { path: '/', name: 'Home', note: t('home.metaDescription') },
    { path: '/guide', name: t('guide.hub.title'), note: t('guide.hub.metaDescription') },
    { path: '/guide/esim', name: t('guide.esim.title'), note: t('guide.esim.metaDescription') },
    {
      path: '/guide/privacy',
      name: t('guide.privacy.title'),
      note: t('guide.privacy.metaDescription'),
    },
    { path: '/guide/download', name: t('guide.download.title'), note: t('guide.download.summary') },
    { path: '/install', name: t('installer.name'), note: t('installer.meta.description') },
  ];
  return `## Main pages (with language versions)
${main.map((p) => `- [${p.name}](${abs(p.path)}): ${p.note}\n  - ${langLinks(p.path)}`).join('\n')}

Languages: ${LOCALES_BUILT.map((l) => `${nativeName(l)} (${l === DEFAULT ? '/' : `/${l}`})`).join(', ')}. Every page exists in each language at /<code>/<path>. Library guides not yet translated show the English text in other languages and are marked noindex there.`;
}

function pathSection(): string {
  return `## The guide, step by step (from Pixel to eSIM)
${GUIDE.map((s, i) => `${i + 1}. [${t(`guide.${s.key}.title`)}](${abs(s.path)}): ${t(`guide.${s.key}.summary`)}`).join('\n')}`;
}

function librarySection(guides: LibraryGuide[] = builtGuides()): string {
  const u = ui(DEFAULT);
  return `## Guide library
${LIBRARY_CATEGORIES.flatMap((cat) => {
  const gs = guides.filter((g) => g.cat === cat);
  if (!gs.length) return [];
  return [
    `### ${u(`categories.${cat}.name`)}\n${gs
      .map((g) => {
        const { text } = guideText(g, DEFAULT);
        return `- [${plain(text.title)}](${abs(`/guide/${g.slug}`)}): ${plain(text.summary)}`;
      })
      .join('\n')}`,
  ];
}).join('\n\n')}`;
}

/* ---- files ----------------------------------------------------------------------------------- */

export function llmsTxt(d: LlmsData = defaultData()): string {
  return `# GhostBee

Last updated: ${lastUpdated(d)}

${summary()}

${machineReadable(d.release)}

${whoFor()}

${keyFacts(d)}

${howItWorks()}

${appSection(d.release)}

${toolsSection()}

${privacySection()}

${limitsSection()}

${supportSection()}

${pagesSection()}

${pathSection()}

${librarySection()}

## Optional
- [Donate](${abs('/donate')}): ${t('donate.metaDescription')}
- [Sitemap](${SITE_URL}/sitemap.xml)
- [Third-party licences](${SITE_URL}/licenses.txt)
`;
}

const cell = (eur: number, usd?: number) =>
  `${money(eur)}${usd !== undefined ? ` (${money(usd, 'USD')})` : ''}`;

/** Markdown tables of every plan on sale: data plans by size, then Nonstop by length. */
export function priceList(c: Catalog, asOf: string): string {
  const sizes = [...new Set(c.destinations.flatMap((x) => x.plans.map((p) => p.gb)))].sort(
    (a, b) => a - b,
  );
  const usual = new Map(commonShapes(c).map((s) => [s.gb, s.days]));
  const head = `| Destination | ${sizes.map((s) => `${gb(s)}${usual.has(s) ? ` · ${days(usual.get(s)!)}` : ''}`).join(' | ')} |\n|---|${sizes.map(() => '---').join('|')}|`;
  const row = (x: Destination) =>
    `| ${x.name} | ${sizes
      .map((s) => {
        const ps = x.plans.filter((p) => p.gb === s);
        return ps.length
          ? ps
              .map(
                (p) =>
                  `${cell(p.eur, p.usd)}${p.days !== usual.get(s) ? ` · ${days(p.days)}` : ''}`,
              )
              .join(' / ')
          : '—';
      })
      .join(' | ')} |`;
  const regions = c.destinations.filter((x) => x.kind === 'region');
  const countries = c.destinations.filter((x) => x.kind === 'country');
  const n = nonstopFacts(c);
  const nsHead = `| Destination | Full speed a day | ${n.lengths.map(days).join(' | ')} |\n|---|---|${n.lengths.map(() => '---').join('|')}|`;
  const nsRow = (x: Destination) =>
    `| ${x.name} | ${gb(x.nonstop!.dailyGb)} | ${n.lengths
      .map((l) => {
        const p = x.nonstop!.plans.find((y) => y.days === l);
        return p ? cell(p.eur, p.usd) : '—';
      })
      .join(' | ')} |`;
  const credit = c.credit
    ? `\n### Prepaid credit\n- Top-up: any whole-euro amount from ${money(c.credit.minTopupEur)} to ${money(c.credit.maxTopupEur)}, paid in crypto; balance up to ${money(c.credit.maxBalanceEur)}. Credit is in EUR and never expires.\n`
    : '';
  return `## Price list (as of ${asOf})
Charged in EUR; USD in brackets for orientation. Every plan is data only, valid for the days shown. Source: GET ${SITE_URL}/api/v1/ghost/plans (${SITE_URL}/openapi.json).

### Global and regional plans
${head}
${regions.map(row).join('\n')}

### Single-country plans
${head}
${countries.map(row).join('\n')}
${
  n.destinations.length
    ? `
### Nonstop (daily data)
${n.fairUse ? `${n.fairUse}\n\n` : ''}${nsHead}
${n.destinations.map(nsRow).join('\n')}
`
    : ''
}
### Crypto coins and networks
${c.assets.map((a) => `- ${a.symbol} on ${a.network}${a.minOrderEur !== undefined ? ` (orders from ${money(a.minOrderEur)})` : ''}`).join('\n')}
${credit}`;
}

/**
 * The English pages of /llms-full.txt, in reading order (each is a PAGE_MARKER line). The
 * wallpaper gallery is left out (a list of image links; summarised above, own page /wallpapers.md).
 */
export function fullPages(guides: LibraryGuide[] = builtGuides()): string[] {
  return [
    '/',
    '/guide',
    ...GUIDE.map((s) => s.path),
    ...LIBRARY_CATEGORIES.flatMap((cat) =>
      guides.filter((g) => g.cat === cat).map((g) => `/guide/${g.slug}`),
    ),
    '/install',
    '/install/visual',
    '/apps',
    '/donate',
    '/legal/installer-terms',
    '/legal/installer-privacy',
  ];
}

export function llmsFullTxt(d: LlmsData = defaultData()): string {
  const c = d.plans?.catalog;
  return `# GhostBee: full text

Last updated: ${lastUpdated(d)}

${summary()}

This file has the facts of ${SITE_URL}/llms.txt, the full price list, and then the text of every English page as Markdown (each page is also at its URL + \`.md\`). Other languages: ${LOCALES_BUILT.filter(
    (l) => l !== DEFAULT,
  )
    .map((l) => `${nativeName(l)} /${l}`)
    .join(', ')}.

${machineReadable(d.release)}

${whoFor()}

${keyFacts(d)}

${howItWorks()}

${appSection(d.release)}

${toolsSection()}

${privacySection()}

${limitsSection()}

${supportSection()}

${c && d.plans ? priceList(c, d.plans.asOf) : `## Price list\n${t('home.plans.pending')}\n`}
# Pages

${fullPages()
  .map((p) => PAGE_MARKER(p))
  .join('\n\n---\n\n')}
`;
}

/** /facts.json: the same facts, structured, for agents. */
export function factsJson(d: LlmsData = defaultData()) {
  const c = d.plans?.catalog;
  const r = d.release;
  const n = c ? nonstopFacts(c) : undefined;
  return {
    $comment:
      'GhostBee facts for AI assistants and agents, built from the same data as the site. Human summary: https://ghostbee.io/llms.txt',
    name: 'GhostBee',
    description: t('home.metaDescription'),
    url: SITE_URL,
    lastUpdated: lastUpdated(d),
    product: {
      what: 'Ghost data: prepaid, data-only eSIM plans, made for Pixel phones running GrapheneOS.',
      account: {
        handle: true,
        recoveryPhraseWords: 12,
        passkey: 'optional',
        email: false,
        phoneNumber: false,
        name: false,
      },
      payment: {
        methods: ['crypto', 'prepaid credit (topped up in crypto)'],
        card: false,
        priceCurrency: 'EUR',
        assets: c?.assets ?? [],
        credit: c?.credit ?? null,
      },
      phoneNumber: false,
      dataRoamingRequired: true,
      sanctionedDestinationsSold: false,
    },
    devices: {
      madeFor: 'Google Pixel phones running GrapheneOS',
      grapheneosSupported: list<string>('guide.pixel.supported.list'),
      app: 'Android 7 or newer (APK); no iPhone app; no Google Play services needed',
      guide: abs('/guide/pixel'),
    },
    plans: c
      ? {
          asOf: d.plans!.asOf,
          currency: 'EUR',
          source: `${SITE_URL}/api/v1/ghost/plans`,
          usualSizes: commonShapes(c).map(({ gb, days }) => ({ gb, days })),
          fromEur: {
            global: (() => {
              const g = c.destinations.find((x) => x.id === 'r:glb');
              return g ? (lowest(g) ?? null) : null;
            })(),
            country: d.plans!.countriesFromEur ?? null,
            nonstopPerDay: n?.fromPerDayEur ?? null,
          },
          nonstop: n?.destinations.length
            ? {
                dailyGb: n.byDaily.map((b) => ({ gb: b.gb, destinations: b.names.length })),
                throttleKbps: n.throttleKbps ?? null,
                lengthsDays: n.lengths,
                destinations: n.destinations.length,
              }
            : null,
          full: `${SITE_URL}/llms-full.txt`,
          destinations: c.destinations.map((x) => ({
            id: x.id,
            name: x.name,
            kind: x.kind,
            fromEur: lowest(x) ?? null,
            sizesGb: x.plans.map((p) => p.gb),
            nonstopFromEurPerDay: minOrNull(
              x.nonstop?.plans.flatMap((p) => p.perDayEur ?? []) ?? [],
            ),
          })),
        }
      : null,
    app: {
      platform: 'Android',
      package: ANDROID_PACKAGE,
      signingCertSha256: r?.certSha256 ?? ANDROID_CERT_SHA256[0] ?? null,
      release: r
        ? {
            version: r.version,
            versionCode: r.versionCode,
            releasedAt: r.releasedAt,
            size: r.size,
            sha256: r.sha256,
            url: r.url,
          }
        : null,
      releaseFile: r ? `${SITE_URL}/download/latest.json` : null,
      obtainiumSource: abs('/guide/download'),
      guide: abs('/guide/download'),
    },
    tools: {
      setupWizard: { url: abs('/install'), status: 'beta', official: false, openSource: 'MIT' },
      officialInstaller: OFFICIAL_INSTALLER,
      appKit: { url: abs('/apps'), apps: kitApps().length },
      wallpapers: { url: abs('/wallpapers'), count: WALLPAPERS.length },
    },
    privacy: {
      faq: abs('/guide/privacy'),
      keep: list<{ d: string }>('home.table.keep.rows').map((x) => x.d),
      neverAskFor: list<{ d: string }>('home.table.never.rows').map((x) => x.d),
      notStored: list<{ d: string }>('home.table.notStored.rows').map((x) => x.d),
      othersSee: list<{ d: string; n: string }>('home.table.others.rows').map(
        (x) => `${x.d}: ${x.n}`,
      ),
      cookies: false,
      analytics: false,
      thirdPartyRequests: false,
      anonymous:
        'Not claimed. The account is not tied to an identity, but mobile networks see the IMEI and cell location, the eSIM supplier sees data usage, and many crypto payments are public.',
    },
    languages: LOCALES_BUILT.map((l) => ({
      code: l,
      name: nativeName(l),
      home: abs('/', l),
    })),
    support: { email: SUPPORT_EMAIL, security: SECURITY_EMAIL },
    legal: {
      entity: COMPANY.name,
      tradingAs: ['Roambee', 'GhostBee'],
      companyNumber: COMPANY.number,
      address: `${COMPANY.street}, ${COMPANY.city} ${COMPANY.postcode}, United Kingdom`,
      parentBrand: MAIN_URL,
      terms: `${MAIN_URL}/legal/terms`,
      refund: `${MAIN_URL}/legal/refund`,
      privacy: `${MAIN_URL}/legal/privacy`,
      grapheneos: t('footer.trademark'),
    },
    links: {
      llms: `${SITE_URL}/llms.txt`,
      llmsFull: `${SITE_URL}/llms-full.txt`,
      openapi: `${SITE_URL}/openapi.json`,
      sitemap: `${SITE_URL}/sitemap.xml`,
    },
  };
}

/* ---- OpenAPI ----------------------------------------------------------------------------------- */

const EUR_USD = {
  type: 'object',
  required: ['EUR', 'USD'],
  properties: {
    EUR: { type: 'integer', minimum: 0, description: 'Minor units (cents).' },
    USD: { type: 'integer', minimum: 0, description: 'Minor units (cents), for orientation.' },
  },
} as const;

/**
 * OpenAPI 3.1 of what an agent may call: only the public, unauthenticated, read-only Ghost
 * endpoint `GET /v1/ghost/plans` (packages/shared/src/ghost-routes.ts `plans`, schema
 * `GhostPlansResponse` in ghost.ts). Proof-of-work, sign-in, checkout, orders and credit are left
 * out on purpose (they need a session or create something).
 */
export function openApi(d: LlmsData = defaultData()) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'GhostBee public API',
      version: d.plans?.asOf ?? d.built,
      summary: 'Read-only GhostBee plan list (eSIM for GrapheneOS).',
      description:
        'The public, read-only part of the GhostBee API. No key, no cookies, no tracking parameters. The ghostbee.io proxy forwards no IP address, user agent or country to the API, and requests are rate-limited. Everything else (accounts, checkout, orders) needs the GhostBee app and is not described here.',
      contact: { name: 'GhostBee support', email: SUPPORT_EMAIL, url: SITE_URL },
      termsOfService: `${MAIN_URL}/legal/terms`,
    },
    servers: [{ url: `${SITE_URL}/api` }],
    externalDocs: { description: 'Summary for AI assistants', url: `${SITE_URL}/llms.txt` },
    paths: {
      '/v1/ghost/plans': {
        get: {
          operationId: 'listPlans',
          summary: 'Destinations with data plans and Nonstop daily plans, with prices.',
          description:
            'Every destination on sale with its data plans and, where offered, Nonstop daily plans. Prices are the roambee.io list prices in EUR and USD minor units (no regional tiers, promotions or gifts). Orders are charged in EUR. Also lists the display order, the crypto assets on offer and the prepaid credit limits. Cached for 5 minutes.',
          tags: ['plans'],
          responses: {
            '200': {
              description: 'The plan list.',
              headers: {
                'Cache-Control': { schema: { type: 'string' }, description: 'public, 5 minutes' },
              },
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/PlansResponse' } },
              },
            },
            '429': {
              description: 'Too many requests; retry after the Retry-After seconds.',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/Error' } },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Plan: {
          type: 'object',
          required: ['id', 'kind', 'dataMb', 'days', 'prices'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            kind: { const: 'data' },
            dataMb: { type: 'integer', minimum: 1 },
            days: { type: 'integer', minimum: 1 },
            prices: EUR_USD,
          },
        },
        NonstopPlan: {
          type: 'object',
          required: [
            'id',
            'kind',
            'days',
            'dailyMb',
            'throttleKbps',
            'dataMb',
            'prices',
            'perDayPrices',
          ],
          properties: {
            id: { type: 'string', format: 'uuid' },
            kind: { const: 'daily' },
            days: { type: 'integer', minimum: 1 },
            dailyMb: { type: 'integer', minimum: 1, description: 'Full-speed data a day.' },
            throttleKbps: {
              type: 'integer',
              minimum: 1,
              description: 'Speed after the daily amount.',
            },
            dataMb: { type: 'integer', minimum: 1, description: 'dailyMb × days.' },
            prices: EUR_USD,
            perDayPrices: EUR_USD,
          },
        },
        Nonstop: {
          type: 'object',
          required: ['kind', 'dailyMb', 'throttleKbps', 'minDays', 'maxDays', 'fairUse', 'plans'],
          properties: {
            kind: { const: 'daily' },
            dailyMb: { type: 'integer', minimum: 1 },
            throttleKbps: { type: 'integer', minimum: 1 },
            minDays: { type: 'integer', minimum: 1 },
            maxDays: { type: 'integer', minimum: 1 },
            fairUse: { type: 'string', description: 'English fair-use line.' },
            plans: {
              type: 'array',
              minItems: 1,
              items: { $ref: '#/components/schemas/NonstopPlan' },
            },
          },
        },
        Destination: {
          type: 'object',
          required: ['id', 'name', 'kind', 'plans', 'nonstop'],
          properties: {
            id: {
              type: 'string',
              description: '`c:<iso2>` for a country, `r:<code>` for a region (`r:glb` Global).',
            },
            name: { type: 'string', description: 'English name.' },
            kind: { enum: ['country', 'region'] },
            plans: { type: 'array', items: { $ref: '#/components/schemas/Plan' } },
            nonstop: {
              oneOf: [{ $ref: '#/components/schemas/Nonstop' }, { type: 'null' }],
            },
          },
        },
        CryptoAsset: {
          type: 'object',
          required: ['id', 'symbol', 'network', 'networkName', 'decimals', 'enabled'],
          properties: {
            id: { type: 'string' },
            symbol: { type: 'string' },
            network: { type: 'string' },
            networkName: { type: 'string' },
            decimals: { type: 'integer' },
            contract: { type: ['string', 'null'] },
            icon: { type: 'string' },
            networkIcon: { type: 'string' },
            confirmationsRequired: { type: 'integer' },
            enabled: { type: 'boolean' },
            minOrderEurCents: { type: 'integer', minimum: 0 },
          },
        },
        PlansResponse: {
          type: 'object',
          required: [
            'version',
            'chargeCurrency',
            'destinations',
            'featured',
            'assets',
            'markupPct',
            'quoteMinutes',
            'credit',
          ],
          properties: {
            version: { type: 'string' },
            chargeCurrency: { const: 'EUR' },
            destinations: { type: 'array', items: { $ref: '#/components/schemas/Destination' } },
            featured: {
              type: 'object',
              required: ['groups'],
              properties: {
                groups: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['key', 'destinationIds'],
                    properties: {
                      key: { enum: ['global', 'regions', 'nonstop', 'countries'] },
                      destinationIds: { type: 'array', items: { type: 'string' } },
                    },
                  },
                },
              },
            },
            assets: { type: 'array', items: { $ref: '#/components/schemas/CryptoAsset' } },
            markupPct: { type: 'number' },
            quoteMinutes: { type: 'integer', minimum: 1 },
            credit: {
              type: 'object',
              required: [
                'minTopupCents',
                'maxTopupCents',
                'presetsCents',
                'topupAmountsCents',
                'maxBalanceCents',
              ],
              properties: {
                minTopupCents: { type: 'integer', minimum: 1 },
                maxTopupCents: { type: 'integer', minimum: 1 },
                presetsCents: { type: 'array', items: { type: 'integer', minimum: 1 } },
                topupAmountsCents: {
                  type: 'array',
                  items: { type: 'integer', minimum: 1 },
                  deprecated: true,
                },
                maxBalanceCents: { type: 'integer', minimum: 1 },
              },
            },
          },
        },
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string' }, message: { type: 'string' } },
            },
          },
        },
      },
    },
  };
}
