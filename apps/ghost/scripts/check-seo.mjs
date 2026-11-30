/**
 * SEO checks over a built ghost site (run by scripts/check-dist.mjs with `seo: true`, i.e. by
 * scripts/postbuild.mjs and the build tests). Returns a list of problems (empty = OK):
 *
 * - social card: every page has og:image (a card under /og/ that exists in dist, at most
 *   25 MiB), its type, width, height and alt, and twitter:image is the same card;
 * - no duplicate <title> or meta description within a locale;
 * - canonical: the page's own URL (from its file path);
 * - hreflang (indexable pages): the page lists itself and x-default; every alternate is a built,
 *   indexable page that lists this page back with the same hreflang (reciprocal); a noindex page
 *   has no hreflang at all;
 * - JSON-LD: parses, every node type is a schema.org type we use (SCHEMA below) with only
 *   properties of that type, every `{"@id"}` reference is a node of the graph, and there is no
 *   rating or review of any kind;
 * - 404.html is noindex; after launch, every indexable page except home is linked from at least
 *   one other page (no orphans).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SITE = 'https://ghostbee.io';
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

/**
 * schema.org types used on ghostbee.io and the properties we may set on each (a subset of the
 * schema.org vocabulary, https://schema.org/<Type>). A new type or property must be added here
 * after checking it on schema.org.
 */
const THING = ['@type', '@id', 'name', 'description', 'url', 'image', 'alternateName', 'sameAs'];
const CREATIVE = [
  ...THING,
  'inLanguage',
  'isPartOf',
  'publisher',
  'author',
  'dateModified',
  'datePublished',
  'about',
  'headline',
  'mainEntityOfPage',
  'isAccessibleForFree',
  'offers',
  'creditText',
  'copyrightHolder',
  'acquireLicensePage',
  'license',
];
const PAGE = [...CREATIVE, 'breadcrumb', 'primaryImageOfPage', 'mainEntity', 'associatedMedia'];
const APP = [
  ...CREATIVE,
  'applicationCategory',
  'operatingSystem',
  'softwareVersion',
  'downloadUrl',
  'installUrl',
  'fileSize',
  'softwareRequirements',
  'browserRequirements',
];
export const SCHEMA = {
  Organization: [
    ...THING,
    'logo',
    'email',
    'contactPoint',
    'parentOrganization',
    'legalName',
    'identifier',
    'address',
  ],
  WebSite: [...CREATIVE],
  WebPage: PAGE,
  CollectionPage: PAGE,
  ImageGallery: PAGE,
  ImageObject: [
    ...CREATIVE,
    'contentUrl',
    'thumbnailUrl',
    'width',
    'height',
    'encodingFormat',
    'caption',
  ],
  BreadcrumbList: [...THING, 'itemListElement'],
  ListItem: [...THING, 'position', 'item'],
  MobileApplication: APP,
  SoftwareApplication: APP,
  WebApplication: APP,
  Product: [...THING, 'brand', 'offers'],
  Offer: [...THING, 'price', 'priceCurrency', 'availability'],
  AggregateOffer: [...THING, 'lowPrice', 'highPrice', 'priceCurrency', 'offerCount'],
  HowTo: [...CREATIVE, 'step'],
  HowToStep: [...CREATIVE, 'position', 'text'],
  TechArticle: CREATIVE,
  ContactPoint: [...THING, 'contactType', 'email'],
  PropertyValue: [...THING, 'propertyID', 'value'],
  PostalAddress: [...THING, 'streetAddress', 'addressLocality', 'postalCode', 'addressCountry'],
};
const FORBIDDEN = /^(?:aggregateRating|review|reviews|ratingValue|reviewRating)$/;
const FORBIDDEN_TYPES = /^(?:Review|AggregateRating|Rating|FAQPage)$/;

const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );
const unesc = (s) =>
  s.replace(
    /&(amp|lt|gt|quot|#39|apos);/g,
    (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e],
  );
const meta = (head, attr, name) =>
  new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(head)?.[1];

/** Problems of one JSON-LD value (`where`: the page, for messages). */
export function checkLd(ld, where = '') {
  const problems = [];
  const bad = (m) => problems.push(`${where}JSON-LD ${m}`);
  if (ld?.['@context'] !== 'https://schema.org') bad('without schema.org @context');
  const ids = new Set();
  const refs = [];
  const visit = (v, top) => {
    if (Array.isArray(v)) {
      for (const x of v) visit(x, false);
      return;
    }
    if (!v || typeof v !== 'object') return;
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === '@id') {
      refs.push(v['@id']);
      return;
    }
    for (const k of keys) if (FORBIDDEN.test(k)) bad(`has ${k} (no ratings or reviews)`);
    const type = v['@type'];
    if (!top) {
      if (typeof type !== 'string')
        bad(`node without a single @type: ${JSON.stringify(v).slice(0, 80)}`);
      else if (FORBIDDEN_TYPES.test(type)) bad(`has a ${type}`);
      else if (!SCHEMA[type]) bad(`unknown type ${type}`);
      else
        for (const k of keys)
          if (!SCHEMA[type].includes(k)) bad(`${type} has no property ${k} (schema.org/${type})`);
      if (v['@id']) ids.add(v['@id']);
    }
    for (const k of keys) if (k !== '@context' && k !== '@graph') visit(v[k], false);
    if (top) visit(v['@graph'] ?? [], false);
  };
  visit(ld, true);
  for (const r of refs) if (!ids.has(r)) bad(`reference to ${r} with no such node`);
  return problems;
}

/** The canonical URL of a built file: `de/guide/esim.html` → https://ghostbee.io/de/guide/esim. */
export const urlOf = (rel) => {
  const p = rel.replace(/\.html$/, '').replace(/(^|\/)index$/, '');
  return p ? `${SITE}/${p}` : SITE;
};

export function checkSeo(dir, { launched = false, ogFiles = process.env.GHOST_OG !== 'off' } = {}) {
  const problems = [];
  const files = walk(dir);
  for (const f of files)
    if (statSync(f).size > MAX_ASSET_BYTES)
      problems.push(`${relative(dir, f)}: over 25 MiB (Workers static asset limit)`);

  const pages = new Map();
  for (const file of files.filter((f) => f.endsWith('.html'))) {
    const rel = relative(dir, file);
    const html = readFileSync(file, 'utf8');
    const head = html.slice(0, html.indexOf('</head>') + 1 || undefined);
    // Before launch every page is noindex: only a page left out of hreflang on purpose (the
    // EN-fallback guide pages: no alternates) counts as an opt-out there.
    const noindex = launched
      ? /<meta name="robots" content="[^"]*noindex/.test(head)
      : !/<link rel="alternate" hreflang=/.test(head);
    pages.set(urlOf(rel), {
      rel,
      html,
      head,
      noindex,
      lang: /<html lang="([^"]+)"/.exec(html)?.[1] ?? '',
      title: unesc(/<title>([^<]*)<\/title>/.exec(head)?.[1] ?? ''),
      description: unesc(meta(head, 'name', 'description') ?? ''),
      canonical: unesc(/<link rel="canonical" href="([^"]+)"/.exec(head)?.[1] ?? ''),
      alternates: [
        ...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g),
      ].map((m) => ({ hreflang: m[1], href: unesc(m[2]) })),
    });
  }

  const seen = new Map();
  const linked = new Set();
  for (const [url, p] of pages) {
    const bad = (m) => problems.push(`${p.rel}: ${m}`);
    const is404 = p.rel === '404.html';
    if (is404) {
      if (!/<meta name="robots" content="noindex/.test(p.head)) bad('404 page without noindex');
    }
    // Social card.
    const img = meta(p.head, 'property', 'og:image');
    if (!img) bad('missing og:image');
    else {
      if (!img.startsWith(`${SITE}/og/`) || !img.endsWith('.jpg'))
        bad(`og:image is not a page card: ${img}`);
      else if (ogFiles && !existsSync(join(dir, img.slice(SITE.length + 1))))
        bad(`og:image ${img} is not in dist`);
      if (meta(p.head, 'name', 'twitter:image') !== img) bad('twitter:image differs from og:image');
      if (meta(p.head, 'property', 'og:image:type') !== 'image/jpeg')
        bad('og:image:type is not image/jpeg');
      if (meta(p.head, 'property', 'og:image:width') !== '1200') bad('og:image:width is not 1200');
      if (meta(p.head, 'property', 'og:image:height') !== '630') bad('og:image:height is not 630');
      if (!meta(p.head, 'property', 'og:image:alt')) bad('missing og:image:alt');
    }
    // Duplicate title / description within a locale.
    if (!is404)
      for (const [k, v] of [
        ['title', p.title],
        ['description', p.description],
      ]) {
        const key = `${p.lang}\u0000${k}\u0000${v}`;
        if (seen.has(key)) bad(`duplicate ${k} (also ${seen.get(key)}): ${v.slice(0, 70)}`);
        else seen.set(key, p.rel);
      }
    // JSON-LD.
    for (const m of p.head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let ld;
      try {
        ld = JSON.parse(m[1]);
      } catch {
        bad('JSON-LD does not parse');
        continue;
      }
      problems.push(...checkLd(ld, `${p.rel}: `));
    }
    if (is404) continue;
    // Canonical and hreflang.
    if (p.canonical !== url) bad(`canonical ${p.canonical} is not the page URL ${url}`);
    if (p.noindex) {
      if (p.alternates.length) bad('noindex page with hreflang alternates');
    } else {
      const self = p.alternates.filter((a) => a.href === url && a.hreflang !== 'x-default');
      if (self.length !== 1) bad('hreflang does not list the page itself once');
      if (!p.alternates.some((a) => a.hreflang === 'x-default')) bad('missing hreflang x-default');
      if (new Set(p.alternates.map((a) => a.hreflang)).size !== p.alternates.length)
        bad('duplicate hreflang');
      const mine = self[0]?.hreflang;
      for (const a of p.alternates) {
        const o = pages.get(a.href);
        if (!o) bad(`hreflang ${a.hreflang} → ${a.href}: no such page`);
        else if (o.noindex) bad(`hreflang ${a.hreflang} → ${a.href}: a noindex page`);
        else if (
          a.hreflang !== 'x-default' &&
          mine &&
          !o.alternates.some((b) => b.href === url && b.hreflang === mine)
        )
          bad(`hreflang ${a.hreflang} → ${a.href} does not link back`);
      }
    }
    // Internal links (orphans).
    for (const m of p.html.matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)) {
      const h = unesc(m[1]).replace(/[#?].*$/, '');
      if (!h.startsWith('/') || h.startsWith('//')) continue;
      const target = h === '/' ? SITE : `${SITE}${h.replace(/\/$/, '')}`;
      if (target !== url) linked.add(target);
    }
  }
  if (launched)
    for (const [url, p] of pages)
      if (!p.noindex && url !== SITE && p.rel !== '404.html' && !linked.has(url))
        problems.push(`${p.rel}: orphan (no other page links to it)`);
  return problems;
}
