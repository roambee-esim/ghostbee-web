#!/usr/bin/env node
/**
 * Prebuild for the App Kit (ghostbee.io/apps): reads the catalog, resolves each app's current
 * official APK (URL, size, version, date) and vendors its official logo, then writes
 *
 *   src/components/appkit/generated/catalog.json    what the page renders (committed)
 *   src/components/appkit/generated/allowlist.json  the Worker's APK proxy allowlist: package →
 *                                                   the ONE exact official URL (committed)
 *   public/apps/<package>.png                       logos, 128 × 128 PNG (committed)
 *   public/apps/NOTICE.txt                          logo sources + trademarks, bundled licences
 *   scripts/appkit-cache.json                       network cache (committed: offline builds)
 *
 * Catalog: scripts/appkit-catalog.json when it exists (normalised + validated), else
 * scripts/appkit-seed.json. GhostBee is always first and pre-selected; its APK comes from
 * src/data/release.json at page build time (lib/release.ts), not from here.
 *
 * Never fails the build on the network: a failed lookup keeps the cached value, else the app
 * shows "size unknown" (and has no direct-install URL). Logos are re-fetched only when the source
 * URL changes or the file is missing; every logo is re-encoded through sharp (no third-party SVG
 * is ever served from our origin).
 *
 * Env: APPKIT_OFFLINE=1 (no network), APPKIT_TTL_HOURS (default 12), GITHUB_TOKEN (optional, for
 * the GitHub releases API rate limit; never written anywhere).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appKey,
  finalizeCatalog,
  GHOSTBEE_ID,
  normalizeCatalog,
  validateCatalog,
} from './appkit-schema.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '../..');
export const RESEARCH_JSON = join(root, 'scripts/appkit-catalog.json');
export const SEED_JSON = join(root, 'scripts/appkit-seed.json');
export const CACHE_JSON = join(root, 'scripts/appkit-cache.json');
export const GEN_DIR = join(root, 'src/components/appkit/generated');
export const LOGO_DIR = join(root, 'public/apps');
/** Worker proxy cap per APK (src/worker/apk-proxy.ts reads it from the allowlist). */
export const MAX_APK_BYTES = 200 * 1024 * 1024;
/** Hosts an allowlisted URL may redirect to (GitHub release assets live on these CDNs). */
export const REDIRECT_HOSTS = [
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
];

const offline = process.env.APPKIT_OFFLINE === '1';
const TTL = Number(process.env.APPKIT_TTL_HOURS || 12) * 3600 * 1000;
const UA = 'ghostbee-appkit-build/1 (+https://ghostbee.io/apps)';
const readJson = (p, fallback) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeIfChanged = (p, s) => {
  if (existsSync(p) && readFileSync(p, 'utf8') === s) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, s);
  return true;
};
const today = () => new Date().toISOString().slice(0, 10);

/** The catalog the site is built from + where it came from. Throws when it is invalid. */
export function loadCatalog() {
  const seed = readJson(SEED_JSON, null);
  if (!seed) throw new Error('appkit: scripts/appkit-seed.json missing');
  let source = 'seed';
  let cat = seed;
  if (existsSync(RESEARCH_JSON)) {
    const raw = readJson(RESEARCH_JSON, null);
    if (raw) {
      cat = normalizeCatalog(raw);
      source = 'scripts/appkit-catalog.json';
    }
  }
  cat = finalizeCatalog(cat, seed);
  const problems = validateCatalog(cat);
  if (problems.length && source !== 'seed') {
    // The researched catalog has gaps: keep only its valid entries (and say which were dropped).
    const bad = new Set(problems.map((p) => p.split(':')[0]));
    console.warn(
      `appkit: ${problems.length} problem(s) in ${source}, skipping ${[...bad].join(', ')}`,
    );
    for (const p of problems.slice(0, 30)) console.warn(`  ${p}`);
    cat = { ...cat, apps: cat.apps.filter((a) => !bad.has(a.id)) };
    const again = validateCatalog(cat);
    if (again.length) throw new Error(`appkit: catalog invalid\n${again.join('\n')}`);
  } else if (problems.length) throw new Error(`appkit: seed invalid\n${problems.join('\n')}`);
  return { cat, source };
}

async function get(url, init = {}) {
  const headers = { 'user-agent': UA, ...(init.headers ?? {}) };
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN)
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, {
    ...init,
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** Newest-first numeric compare of version-like strings ("1.10.2" > "1.9"). */
const byVersionDesc = (a, b) => b.localeCompare(a, 'en', { numeric: true });

/** HEAD with redirects; the final URL unless it is a signed CDN URL (those expire). */
async function headFinal(url) {
  const res = await get(url, { method: 'HEAD' });
  const n = Number(res.headers.get('content-length'));
  const final = new URL(res.url || url);
  return {
    size: Number.isFinite(n) && n > 0 ? n : null,
    url: REDIRECT_HOSTS.includes(final.hostname) ? url : final.toString(),
    date: res.headers.get('last-modified')
      ? new Date(res.headers.get('last-modified')).toISOString().slice(0, 10)
      : today(),
  };
}

/**
 * Resolves one sizeSource → { url, size, version, date, exact } (throws on failure). `exact`: the
 * URL names one release file, so the USB path can require the downloaded size to match.
 */
export async function resolveApk(src) {
  if (src.type === 'github') {
    const endpoint =
      src.endpoint ?? `https://api.github.com/repos/${src.repo}/releases?per_page=30`;
    const body = await (
      await get(
        endpoint.includes('?') || endpoint.endsWith('/latest')
          ? endpoint
          : `${endpoint}?per_page=40`,
      )
    ).json();
    const rels = Array.isArray(body) ? body : [body];
    const re = new RegExp(src.asset);
    const ex = src.assetExclude ? new RegExp(src.assetExclude) : null;
    const tagRe = src.tag ? new RegExp(src.tag) : null;
    for (const r of rels) {
      if (r.draft || (r.prerelease && !src.prerelease)) continue;
      if (tagRe && !tagRe.test(r.tag_name)) continue;
      if (src.tagPrefix && !r.tag_name.startsWith(src.tagPrefix)) continue;
      if (src.tagSuffix && !r.tag_name.endsWith(src.tagSuffix)) continue;
      const a = (r.assets ?? []).find((x) => re.test(x.name) && !ex?.test(x.name));
      if (!a) continue;
      let version = r.tag_name;
      if (src.tagPrefix) version = version.slice(src.tagPrefix.length);
      if (src.tagSuffix) version = version.slice(0, -src.tagSuffix.length);
      return {
        url: a.browser_download_url,
        size: a.size,
        version: /^v?\d/.test(version)
          ? version.replace(/^v(?=\d)/, '')
          : (/(\d+(?:\.\d+)+)/.exec(version)?.[1] ?? version),
        date: (a.updated_at ?? r.published_at).slice(0, 10),
        exact: true,
      };
    }
    throw new Error(`${src.repo ?? endpoint}: no release asset matches ${src.asset}`);
  }
  if (src.type === 'codeberg') {
    const r = await (await get(src.endpoint)).json();
    const re = new RegExp(src.asset);
    const a = (r.assets ?? []).find((x) => re.test(x.name));
    if (!a) throw new Error(`${src.endpoint}: no asset matches ${src.asset}`);
    return {
      url: a.browser_download_url,
      size: a.size,
      version: String(r.tag_name ?? '').replace(/^v(?=\d)/, ''),
      date: String(r.published_at ?? today()).slice(0, 10),
      exact: true,
    };
  }
  if (src.type === 'json') {
    const j = await (await get(src.url)).json();
    const url = j[src.urlField ?? 'url'];
    if (typeof url !== 'string' || !url.startsWith('https://'))
      throw new Error(`${src.url}: no url`);
    const h = await headFinal(url);
    if (!h.size) throw new Error(`${url}: no size`);
    const ts = Number(j.uploadTimestamp);
    return {
      url: h.url,
      size: h.size,
      version: String(j[src.versionField ?? 'version'] ?? ''),
      date: Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString().slice(0, 10) : today(),
      exact: true,
    };
  }
  if (src.type === 'head') {
    const h = await headFinal(src.url);
    if (!h.size) throw new Error(`${src.url}: no size`);
    // Redirected to a versioned file name: that file is exact; a fixed "latest" name is not.
    const exact = h.url !== src.url && /\d+\.\d+/.test(new URL(h.url).pathname);
    const version =
      /(\d+(?:\.\d+)+)/.exec(new URL(h.url).pathname.split('/').pop() ?? '')?.[1] ?? '';
    return { url: h.url, size: h.size, version, date: h.date, exact };
  }
  if (src.type === 'html-index') {
    const html = await (await get(src.url)).text();
    let file;
    let version = '';
    if (src.asset) {
      const names = [...html.matchAll(new RegExp(src.asset, 'g'))].map((m) => m[1] ?? m[0]);
      file = [...new Set(names)].sort(byVersionDesc)[0];
      version = /(\d+(?:\.\d+)+)/.exec(file ?? '')?.[1] ?? '';
    } else if (src.folderFile) {
      const folders = [
        ...new Set([...html.matchAll(/href="(\d+(?:\.\d+)+)\/"/g)].map((m) => m[1])),
      ].sort(byVersionDesc);
      version = folders[0];
      if (version) file = `${version}/${src.folderFile.replace(/<ver>/g, version)}`;
    }
    if (!file) throw new Error(`${src.url}: no APK in the index`);
    const url = new URL(file, src.url).toString();
    const h = await headFinal(url);
    if (!h.size) throw new Error(`${url}: no size`);
    return { url: h.url, size: h.size, version, date: h.date, exact: true };
  }
  throw new Error(`no size source (${src.type})`);
}

/** sharp → 128 × 128 PNG (transparent letterbox), deterministic output. */
async function toPng(input) {
  const sharp = (await import('sharp')).default;
  return sharp(input, { density: 300 })
    .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}

/**
 * Official logos for entries whose catalog `logo.sourceUrl` is a description or a page, not an
 * image: the developer's own GitHub / Codeberg organisation avatar (their official mark).
 */
export const LOGO_FALLBACKS = {
  'org.briarproject.briar.android': 'https://github.com/briar.png?size=256',
  'com.brave.browser': 'https://github.com/brave.png?size=256',
  'org.torproject.torbrowser': 'https://github.com/torproject.png?size=256',
  'app.comaps':
    'https://codeberg.org/avatars/e0a707be4c94d861ba0ce32327528056df4362dba9845f2780a328a9d1e95e55',
  'com.collabora.libreoffice': 'https://github.com/CollaboraOnline.png?size=256',
  'app.vanadium.browser': 'https://github.com/GrapheneOS.png?size=256',
  'app.grapheneos.apps': 'https://github.com/GrapheneOS.png?size=256',
};
/** The logo URL to use: the catalog's when it is an image URL, else the fallback. */
export function logoUrl(app) {
  const src = app.logo?.sourceUrl ?? '';
  if (/^local:/.test(src)) return src;
  if (/^https:\/\/\S+$/.test(src) && !/\s/.test(src)) return src;
  return LOGO_FALLBACKS[app.id] ?? null;
}

async function vendorLogo(app, cache, tryFallback = true) {
  const file = `${app.id}.png`;
  const out = join(LOGO_DIR, file);
  const src = logoUrl(app);
  if (!src) return existsSync(out) ? { file, ok: true } : { file: null, ok: false };
  const prev = cache.logos[app.id];
  if (
    existsSync(out) &&
    (prev?.sourceUrl === src || (prev && prev.sourceUrl === LOGO_FALLBACKS[app.id]))
  )
    return { file, ok: true };
  try {
    let bytes;
    if (src.startsWith('local:')) bytes = readFileSync(join(root, src.slice(6)));
    else {
      if (offline) throw new Error('offline');
      bytes = Buffer.from(await (await get(src)).arrayBuffer());
      if (bytes.length > 3 * 1024 * 1024) throw new Error('logo over 3 MB');
    }
    const png = await toPng(bytes);
    mkdirSync(LOGO_DIR, { recursive: true });
    writeFileSync(out, png);
    cache.logos[app.id] = {
      sourceUrl: src,
      sha256: createHash('sha256').update(png).digest('hex'),
      fetchedAt: today(),
    };
    return { file, ok: true };
  } catch (e) {
    const fb = LOGO_FALLBACKS[app.id];
    if (tryFallback && fb && fb !== src && !existsSync(out))
      return vendorLogo({ ...app, logo: { ...app.logo, sourceUrl: fb } }, cache, false);
    console.warn(`appkit: logo ${app.id}: ${e instanceof Error ? e.message : e}`);
    return existsSync(out) ? { file, ok: true } : { file: null, ok: false };
  }
}

const THIRD_PARTY = [
  ['@yume-chan/adb', 'ya-webadb (ADB over WebUSB), used on the USB install path'],
  ['@yume-chan/adb-daemon-webusb', 'ya-webadb WebUSB transport'],
  ['@yume-chan/android-bin', 'ya-webadb Android command wrappers (pm install)'],
  ['@yume-chan/stream-extra', 'ya-webadb streams'],
  ['@yume-chan/struct', 'ya-webadb binary structs'],
  ['@yume-chan/async', 'ya-webadb async helpers'],
  ['@yume-chan/event', 'ya-webadb events'],
  ['@yume-chan/no-data-view', 'ya-webadb byte helpers'],
  ['uqr', 'QR code encoder'],
];

function notice(apps, source) {
  let s = 'GhostBee App Kit: logos and third-party code\n';
  s += '============================================\n\n';
  s += 'App logos (public/apps/*.png) are the trademarks of their owners. They are shown only to\n';
  s +=
    'identify each app and link to its official source; no endorsement of GhostBee is implied.\n';
  s += 'Each file was downloaded at build time from the source below and re-encoded as a\n';
  s += '128 x 128 PNG. Owners who want a logo changed or removed: security@roambee.io.\n\n';
  s += `Catalog: ${source}\n\n`;
  for (const a of apps) {
    const src = cacheRef.logos[a.id]?.sourceUrl ?? logoUrl(a);
    if (!a.logoFile || !src) continue;
    s += `${a.id}.png\n  ${a.name} (${a.developer})${a.logo?.owner ? `, trademark of ${a.logo.owner}` : ''}\n  source: ${src.replace(/^local:public\//, 'https://ghostbee.io/')}\n\n`;
  }
  s += '\nBundled code (self-hosted, loaded only on ghostbee.io/apps)\n';
  s += '----------------------------------------------------------\n\n';
  for (const [pkg, what] of THIRD_PARTY) {
    const dir = join(repo, 'node_modules', pkg);
    const pj = readJson(join(dir, 'package.json'), {});
    let lic = '';
    for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt'])
      if (existsSync(join(dir, f))) {
        lic = readFileSync(join(dir, f), 'utf8').trim();
        break;
      }
    s += `${pkg} ${pj.version ?? ''} (${pj.license ?? 'see licence'}): ${what}\n${pj.homepage ?? ''}\n\n${lic}\n\n`;
  }
  return s;
}

let cacheRef = { logos: {} };
export async function main() {
  const { cat, source } = loadCatalog();
  const cache = readJson(CACHE_JSON, { apks: {}, logos: {} });
  cacheRef = cache;
  cache.apks ??= {};
  cache.logos ??= {};
  const now = Date.now();
  const apps = [];
  let unknown = 0;
  for (const a of cat.apps) {
    let apk = { url: null, size: null, version: null, date: null, exact: false };
    const src = a.apk.sizeSource;
    if (src.type !== 'ghostbee' && src.type !== 'none') {
      const key = JSON.stringify(src);
      const c = cache.apks[a.id];
      const fresh = c && c.key === key && now - Date.parse(c.checkedAt) < TTL;
      if (fresh || offline) {
        if (c && c.key === key)
          apk = { url: c.url, size: c.size, version: c.version, date: c.date, exact: !!c.exact };
      } else {
        try {
          const r = await resolveApk(src);
          apk = r;
          cache.apks[a.id] = { key, ...r, checkedAt: new Date().toISOString() };
        } catch (e) {
          console.warn(`appkit: apk ${a.id}: ${e instanceof Error ? e.message : e}`);
          if (c && c.key === key)
            apk = { url: c.url, size: c.size, version: c.version, date: c.date, exact: !!c.exact };
        }
      }
      if (!apk.size) unknown++;
    } else if (src.type === 'none') unknown++;
    const logo = await vendorLogo(a, cache);
    // The Worker proxy refuses APKs over MAX_APK_BYTES (413), so those are Obtainium-only.
    const tooBig = !!apk.size && apk.size > MAX_APK_BYTES;
    apps.push({
      ...a,
      ...(tooBig ? { direct: false } : {}),
      key: appKey(a.id),
      logoFile: logo.file ? `/apps/${logo.file}` : null,
      resolved: apk,
    });
  }
  const builtins = [];
  for (const b of cat.builtins ?? []) {
    const logo = b.logo?.sourceUrl ? await vendorLogo(b, cache) : { file: null };
    builtins.push({ ...b, logoFile: logo.file ? `/apps/${logo.file}` : null });
  }
  const catalog = { source, checked: cat.checked ?? null, apps, builtins };
  const allowlist = {};
  for (const a of apps) {
    // USB path only for apps whose pinned certificate is corroborated by a second source.
    if (a.id === GHOSTBEE_ID || a.direct === false || a.certVerified === false || !a.resolved.url)
      continue;
    allowlist[a.id] = { url: a.resolved.url, maxBytes: MAX_APK_BYTES };
  }
  writeIfChanged(join(GEN_DIR, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`);
  writeIfChanged(
    join(GEN_DIR, 'allowlist.json'),
    `${JSON.stringify({ redirectHosts: REDIRECT_HOSTS, apps: allowlist }, null, 2)}\n`,
  );
  writeIfChanged(join(LOGO_DIR, 'NOTICE.txt'), notice([...apps, ...builtins], source));
  // The cache keeps timestamps; write it only when something other than them changed.
  const strip = (c) =>
    JSON.stringify({
      ...c,
      apks: Object.fromEntries(Object.entries(c.apks).map(([k, v]) => [k, { ...v, checkedAt: 0 }])),
    });
  const old = readJson(CACHE_JSON, { apks: {}, logos: {} });
  if (strip(old) !== strip(cache) || !existsSync(CACHE_JSON))
    writeFileSync(CACHE_JSON, `${JSON.stringify(cache, null, 2)}\n`);
  console.log(
    `appkit: ${apps.length} apps from ${source}${offline ? ' (offline)' : ''}${unknown ? `, ${unknown} with size unknown` : ''}`,
  );
  return catalog;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    // Only an invalid catalog stops the build (network problems never do).
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
