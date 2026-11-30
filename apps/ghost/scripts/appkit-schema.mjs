/**
 * GhostBee App Kit catalog: schema, validation and normalisation (plain JS, no deps: used by
 * scripts/appkit.mjs at build time and by test/appkit-catalog.test.ts).
 *
 * Source of the catalog, first that exists:
 *   1. scripts/appkit-catalog.json (the researched catalog, docs/plans/ghost-app-kit.md)
 *   2. scripts/appkit-seed.json      (10 entries verified by hand, 2026-11-29)
 *
 * One app (all strings EN; translations of `why` / `recommendWhy` live in the `ghostApps`
 * i18n namespace under `apps.<key>`, key = package with `.` → `_`):
 *   id            Android package name (the install identity)
 *   slug          short stable id for URLs (`#apps=molly,mullvad`), [a-z0-9-]
 *   name, developer
 *   category      one of CATEGORIES
 *   site          official website (https)
 *   source?       source code / release page (https)
 *   since         year the project started
 *   license       { kind: foss | proprietary | source-available | pending, spdx? }
 *   play          needs Google Play services: no | optional | yes
 *   why           2–3 sentences: why use it
 *   tags?         extra search words
 *   presets?      subset of PRESETS
 *   recommended?, recommendOrder?, recommendWhy?   "Recommended by GhostBee" (1 sentence)
 *   logo          { sourceUrl (https or `local:<path in apps/ghost>`), owner? }
 *   certs         signer certificate SHA-256 fingerprints (AA:BB:… upper case), ≥ 1
 *   apk           { sizeSource: { type: github | json | head | ghostbee, … }, url?, sizeBytes? }
 *   obtainium     { url, overrideSource?, additionalSettings? } (Obtainium "add app" config)
 *   direct?       false = not offered on the USB path (e.g. split APKs only)
 *   trackers?     { exodus: string[] | null, exodusVersion, scan: string[] | null }: tracker code
 *                 Exodus Privacy found in its latest report / our scan of the official APK found
 */

export const CATEGORIES = [
  'travel',
  'stores',
  'security',
  'messengers',
  'vpn',
  'privacy',
  'browsers',
  'passwords',
  'twofa',
  'email',
  'maps',
  'weather',
  'keyboards',
  'notes',
  'files',
  'sync',
  'photos',
  'calendar',
  'launchers',
  'wallets',
  'media',
  'music',
  'reading',
  'utility',
  'office',
  'other',
];
/** Quick picks (scripts/appkit-catalog.json `presets`). `everything` gets a size warning. */
export const PRESETS = ['starter', 'messengers', 'vpn', 'travel', 'everything'];
export const LICENSE_KINDS = ['foss', 'proprietary', 'source-available', 'pending'];
export const PLAY = ['no', 'optional', 'yes'];
export const SIZE_SOURCES = [
  'github',
  'codeberg',
  'json',
  'head',
  'html-index',
  'ghostbee',
  'none',
];
export const GHOSTBEE_ID = 'io.ghostbee.app';
/** Our release certificate (src/worker/assetlinks.ts). */
export const GHOSTBEE_CERT =
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53';

const FP = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const PKG = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const https = (u) => typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s/]+/.test(u);
const str = (s, max = 2000) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;

/** `aa bb…` / `aabb…` / `AA:BB…` → `AA:BB:…`, or the input unchanged when it isn't 32 bytes. */
export function fingerprint(fp) {
  const h = String(fp)
    .replace(/[^0-9a-f]/gi, '')
    .toUpperCase();
  return h.length === 64 ? h.match(/.{2}/g).join(':') : String(fp);
}

/** i18n key of one app: `im.molly.app` → `im_molly_app`. */
export const appKey = (id) => id.replace(/[.-]/g, '_');

/** Problems of one app ([] = valid). */
export function validateApp(a) {
  const p = [];
  const at = (m) => p.push(`${a?.id ?? '?'}: ${m}`);
  if (!a || typeof a !== 'object') return ['entry is not an object'];
  if (!PKG.test(a.id ?? '')) at('id must be an Android package name');
  if (!SLUG.test(a.slug ?? '')) at('slug must be [a-z0-9-], ≤ 40 chars');
  if (!str(a.name, 60)) at('name missing');
  if (!str(a.developer, 80)) at('developer missing');
  if (!CATEGORIES.includes(a.category)) at(`category must be one of ${CATEGORIES.join(', ')}`);
  if (!https(a.site)) at('site must be an https URL');
  if (a.source !== undefined && !https(a.source)) at('source must be an https URL');
  if (a.since !== undefined && (!Number.isInteger(a.since) || a.since < 1990 || a.since > 2100))
    at('since must be a year');
  if (!LICENSE_KINDS.includes(a.license?.kind)) at('license.kind invalid');
  if (!PLAY.includes(a.play)) at('play must be no | optional | yes');
  if (!str(a.why, 600)) at('why missing (2–3 sentences)');
  if (a.tags !== undefined && !(Array.isArray(a.tags) && a.tags.every((t) => str(t, 40))))
    at('tags must be strings');
  if (
    a.presets !== undefined &&
    !(Array.isArray(a.presets) && a.presets.every((x) => PRESETS.includes(x)))
  )
    at(`presets must be among ${PRESETS.join(', ')}`);
  if (a.recommended !== undefined && typeof a.recommended !== 'boolean')
    at('recommended must be boolean');
  // The "why we recommend it" line lives in i18n (`ghostApps` apps.<key>.rec, checked by tests).
  if (a.recommended && (!Number.isInteger(a.recommendOrder) || a.recommendOrder < 1))
    at('recommendOrder must be ≥ 1');
  if (a.recommendWhy !== undefined && !str(a.recommendWhy, 200)) at('recommendWhy too long');
  const logo = a.logo?.sourceUrl;
  if (!(https(logo) || (typeof logo === 'string' && /^local:[\w./-]+$/.test(logo))))
    at('logo.sourceUrl must be https or local:');
  if (!Array.isArray(a.certs) || !a.certs.length) at('certs must list ≥ 1 fingerprint');
  else for (const c of a.certs) if (!FP.test(c)) at(`cert ${c} is not AA:BB:… (32 bytes)`);
  const s = a.apk?.sizeSource;
  if (!s || !SIZE_SOURCES.includes(s.type))
    at(`apk.sizeSource.type must be ${SIZE_SOURCES.join(' | ')}`);
  else if (
    s.type === 'github' &&
    !((/^[\w.-]+\/[\w.-]+$/.test(s.repo ?? '') || https(s.endpoint)) && str(s.asset))
  )
    at('github sizeSource needs repo or endpoint + asset (regex)');
  else if ((s.type === 'json' || s.type === 'head') && !https(s.url))
    at(`${s.type} sizeSource needs url`);
  if (a.apk?.url !== undefined && !https(a.apk.url)) at('apk.url must be https');
  if (a.certVerified !== undefined && typeof a.certVerified !== 'boolean')
    at('certVerified must be boolean');
  if (
    a.accrescent !== undefined &&
    a.accrescent !== null &&
    !/^https:\/\/accrescent\.app\/app\/[\w.]+$/.test(a.accrescent)
  )
    at('accrescent must be https://accrescent.app/app/<id>');
  if (a.exodus !== undefined && a.exodus !== null && !https(a.exodus)) at('exodus must be https');
  if (!https(a.obtainium?.url)) at('obtainium.url must be https');
  if (
    a.obtainium?.additionalSettings !== undefined &&
    (typeof a.obtainium.additionalSettings !== 'object' ||
      Array.isArray(a.obtainium.additionalSettings))
  )
    at('obtainium.additionalSettings must be an object');
  if (a.id === GHOSTBEE_ID && !(a.certs ?? []).includes(GHOSTBEE_CERT))
    at('GhostBee must pin the release certificate');
  return p;
}

/** Problems of a whole catalog ([] = valid): every app valid, ids / slugs / orders unique. */
export function validateCatalog(cat) {
  const p = [];
  if (!cat || !Array.isArray(cat.apps) || !cat.apps.length) return ['catalog has no apps'];
  for (const a of cat.apps) p.push(...validateApp(a));
  const dup = (k) => {
    const seen = new Set();
    for (const a of cat.apps) {
      const v = a?.[k];
      if (v === undefined) continue;
      if (seen.has(v)) p.push(`duplicate ${k} ${v}`);
      seen.add(v);
    }
  };
  dup('id');
  dup('slug');
  const orders = cat.apps.filter((a) => a.recommended).map((a) => a.recommendOrder);
  if (new Set(orders).size !== orders.length) p.push('duplicate recommendOrder');
  const gb = cat.apps.find((a) => a.id === GHOSTBEE_ID);
  if (!gb) p.push('GhostBee (io.ghostbee.app) missing');
  else if (!gb.recommended || gb.recommendOrder !== 1) p.push('GhostBee must be recommended #1');
  return p;
}

const slugOf = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** Category ids of scripts/appkit-catalog.json (and other spellings) → ours. */
const CATEGORY_ALIASES = {
  ghostbee: 'travel',
  store: 'stores',
  messenger: 'messengers',
  messaging: 'messengers',
  browser: 'browsers',
  password: 'passwords',
  '2fa': 'twofa',
  keyboard: 'keyboards',
  wallet: 'wallets',
  note: 'notes',
  mail: 'email',
  map: 'maps',
  file: 'files',
  utilities: 'utility',
  camera: 'photos',
  gallery: 'photos',
  photo: 'photos',
  launcher: 'launchers',
  contacts: 'calendar',
  tasks: 'calendar',
  books: 'reading',
  news: 'reading',
  rss: 'reading',
};
const categoryOf = (c) => {
  const k = String(c ?? '').toLowerCase();
  return CATEGORIES.includes(k) ? k : (CATEGORY_ALIASES[k] ?? 'other');
};

/** A research `sizeSource` ({ method, endpoint, assetRegex, tagRegex, field }) → ours. */
export function sizeSourceOf(src) {
  if (!src) return { type: 'none' };
  if (src.type) return src; // already ours
  const m = src.method;
  if (m === 'github-release') {
    const repo = /api\.github\.com\/repos\/([\w.-]+\/[\w.-]+)\/releases/.exec(
      src.endpoint ?? '',
    )?.[1];
    return {
      type: 'github',
      repo,
      endpoint: src.endpoint,
      asset: src.assetRegex ?? '\\.apk$',
      tag: src.tagRegex ?? undefined,
    };
  }
  if (m === 'codeberg-release')
    return { type: 'codeberg', endpoint: src.endpoint, asset: src.assetRegex ?? '\\.apk$' };
  if (m === 'json-then-head')
    return {
      type: 'json',
      url: src.endpoint,
      urlField: src.field ?? 'url',
      versionField: 'versionName',
    };
  if (m === 'http-head-content-length') return { type: 'head', url: src.endpoint };
  if (m === 'html-index-then-head') {
    const out = { type: 'html-index', url: src.endpoint };
    if (src.assetRegex) out.asset = src.assetRegex;
    // "Newest version folder, then HEAD <file with <ver>>" (Tor Browser, Electrum, VLC).
    const file = /HEAD ([\w.<>-]+\.apk)/.exec(src.note ?? '')?.[1];
    if (file) out.folderFile = file;
    return out;
  }
  return { type: 'none' };
}

/**
 * Tracker evidence of one research entry, compact: what Exodus Privacy's latest report lists for
 * the package (often the Play / F-Droid build) and what our scan of the exact official APK found.
 * null = not checked.
 */
export function trackersOf(t) {
  if (!t || typeof t !== 'object') return null;
  const list = (x) =>
    Array.isArray(x?.trackers) ? x.trackers.filter((n) => typeof n === 'string') : null;
  return {
    exodus: list(t.exodus),
    exodusVersion: t.exodus?.version ?? null,
    scan: list(t.scan),
  };
}

/** One additionalSettings object from the research Obtainium import (a JSON string there). */
function obtainiumOf(r, imports) {
  const imp = imports.get(r.id);
  let settings = {};
  try {
    settings = imp?.additionalSettings ? JSON.parse(imp.additionalSettings) : {};
  } catch {
    settings = {};
  }
  const pins = (r.obtainium?.pinnedHashes ?? []).map(fingerprint);
  if (pins.length) settings.allowedSigningCertHashes = pins.join('\n');
  return {
    url: imp?.url ?? r.obtainium?.sourceUrl ?? r.officialSite,
    overrideSource: imp?.overrideSource ?? r.obtainium?.overrideSource ?? null,
    additionalSettings: settings,
  };
}

/**
 * Maps scripts/appkit-catalog.json (schema `ghostbee-app-kit/1`, the researched catalog) onto
 * this schema. Catalogs already in this schema (the seed) pass through unchanged.
 */
export function normalizeCatalog(raw) {
  if (raw?.schema !== 'ghostbee-app-kit/1') return raw;
  const imports = new Map((raw.obtainiumImport?.file?.apps ?? []).map((x) => [x.id, x]));
  const presetOf = new Map();
  for (const [p, def] of Object.entries(raw.presets ?? {}))
    for (const id of def.ids ?? []) presetOf.set(id, [...(presetOf.get(id) ?? []), p]);
  let order = 1;
  const apps = (raw.apps ?? []).map((r) => {
    const certs = (r.certs ?? []).map((c) => fingerprint(c.sha256 ?? c));
    const repo = r.githubRepo ? `https://github.com/${r.githubRepo}` : undefined;
    const since = Number(String(r.firstRelease?.date ?? r.firstRelease ?? '').slice(0, 4));
    const a = {
      id: r.id,
      slug: slugOf(r.name ?? r.id),
      name: r.name,
      developer: r.developer,
      category: categoryOf(r.category),
      site: r.officialSite,
      source: repo,
      since: Number.isInteger(since) && since > 1990 ? since : undefined,
      license: {
        kind:
          r.license?.foss === true ? 'foss' : r.license?.foss === false ? 'proprietary' : 'pending',
        ...(r.license?.spdx ? { spdx: r.license.spdx } : {}),
      },
      play: r.play,
      why: r.why,
      description: r.description,
      tags: Array.isArray(r.tags) ? r.tags.filter((t) => typeof t === 'string') : [],
      presets: presetOf.get(r.id) ?? [],
      recommended: !!r.recommended,
      ...(r.recommended ? { recommendOrder: order++ } : {}),
      logo: { sourceUrl: r.logo?.sourceUrl, owner: r.developer },
      certs,
      certVerified: (r.certs ?? []).every((c) => c.status === 'corroborated'),
      apk: {
        sizeSource: {
          ...sizeSourceOf(r.sizeSource),
          // Follow the app's own Obtainium rule (Standard Notes ships only "pre-releases").
          ...(imports.get(r.id)?.additionalSettings?.includes('"includePrereleases":true')
            ? { prerelease: true }
            : {}),
        },
      },
      obtainium: obtainiumOf(r, imports),
      accrescent: r.accrescentLink ?? null,
      exodus: r.exodusReport ?? null,
      risks: r.risks ?? null,
      price: r.price ?? null,
      trackers: trackersOf(r.trackers),
    };
    if (!r.recommended) delete a.recommendOrder;
    return a;
  });
  const builtins = (raw.builtins ?? []).map((b) => ({
    id: b.id,
    name: b.name,
    developer: b.developer,
    site: b.officialSite,
    note: b.note,
    logo: { sourceUrl: b.logo?.sourceUrl, owner: b.developer },
  }));
  return { version: 1, checked: (raw.generatedAt ?? '').slice(0, 10) || null, apps, builtins };
}

/**
 * The catalog as the site uses it: GhostBee first (taken from the seed when the researched
 * catalog lacks it, and forced to recommended #1), then by category order, then name.
 */
export function finalizeCatalog(cat, seed) {
  const seedGb = seed.apps.find((a) => a.id === GHOSTBEE_ID);
  // GhostBee always comes from the seed for what only we know (download feed for Obtainium with
  // the version regex, our APK from release.json, our logo); research text is kept.
  const apps = cat.apps.map((a) =>
    a.id === GHOSTBEE_ID && seedGb
      ? {
          ...a,
          ...Object.fromEntries(
            [
              'slug',
              'category',
              'site',
              'since',
              'license',
              'play',
              'logo',
              'apk',
              'obtainium',
              'tags',
            ].map((k) => [k, seedGb[k]]),
          ),
          why: a.why ?? seedGb.why,
          presets: [...new Set([...(a.presets ?? []), ...(seedGb.presets ?? [])])].filter((p) =>
            PRESETS.includes(p),
          ),
        }
      : a,
  );
  if (!apps.some((a) => a.id === GHOSTBEE_ID) && seedGb) apps.unshift(seedGb);
  for (const a of apps)
    if (a.id === GHOSTBEE_ID) {
      a.recommended = true;
      a.recommendOrder = 0;
      a.certs = [GHOSTBEE_CERT];
      a.certVerified = true;
    }
  // Recommended order: GhostBee first, then the catalog's order.
  let n = 1;
  for (const a of [...apps]
    .filter((x) => x.recommended)
    .sort((x, y) => x.recommendOrder - y.recommendOrder))
    a.recommendOrder = n++;
  apps.sort((x, y) => {
    if (x.id === GHOSTBEE_ID) return -1;
    if (y.id === GHOSTBEE_ID) return 1;
    const c = CATEGORIES.indexOf(x.category) - CATEGORIES.indexOf(y.category);
    return c || x.name.localeCompare(y.name, 'en');
  });
  return { ...cat, apps };
}

/** Recommended apps in their order (GhostBee first). */
export const recommendedApps = (apps) =>
  apps.filter((a) => a.recommended).sort((x, y) => x.recommendOrder - y.recommendOrder);
