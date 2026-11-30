#!/usr/bin/env node
/**
 * The GhostBee APK on ghostbee.io/download (ADR 0135). Two build steps, both no-ops without
 * GHOSTBEE_APK_PATH (the site then keeps its "coming soon" state):
 *
 *   node scripts/release.mjs prepare   before `astro build`: reads the APK (size, SHA-256, version
 *                                      via aapt2, signing certificate via apksigner) and writes
 *                                      src/data/release.json (gitignored), which the download page
 *                                      and the home "Get the app" card read at build time. Without
 *                                      the env it deletes a stale release.json.
 *   publishApk(dist)                   after `astro build` (scripts/postbuild.mjs): copies the APK
 *                                      to dist/download/ghostbee-<version>.apk and ghostbee.apk
 *                                      (latest) and writes dist/download/latest.json.
 *
 * Env:
 *   GHOSTBEE_APK_PATH         the signed release APK (never committed to git)
 *   GHOSTBEE_APK_VERSION      versionName, only used when aapt2 is not available
 *   GHOSTBEE_APK_VERSION_CODE versionCode, only used when aapt2 is not available (optional)
 *   GHOSTBEE_APK_RELEASED_AT  YYYY-MM-DD (default: the APK file's modification date, UTC)
 *   GHOSTBEE_APK_NOTES        optional: a JSON file of release notes per app locale,
 *                             {"en": "…", "de": "…"} (en required, each ≤ 400 characters, plain
 *                             text). latest.json then has `notes`; the app's update sheet shows
 *                             the one for its language, else English. Without it latest.json is
 *                             unchanged (older apps ignore the field either way).
 *   ANDROID_HOME / ANDROID_SDK_ROOT  SDK with build-tools (default ~/Library/Android/sdk)
 *
 * The build fails when the APK is over 25 MiB (Workers static asset limit per file), is not
 * io.ghostbee.app, or is signed with a certificate other than ANDROID_CERT_SHA256
 * (src/worker/assetlinks.ts).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RELEASE_JSON = join(root, 'src/data/release.json');
export const SITE = 'https://ghostbee.io';
export const PACKAGE = 'io.ghostbee.app';
/** Workers static assets: 25 MiB per file. */
export const MAX_APK_BYTES = 25 * 1024 * 1024;
/** The page says "Android 7 or newer": a different minSdk must update that copy first. */
export const EXPECTED_MIN_SDK = 24;

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
/** The GhostBee app's locales (NAMESPACE_LOCALES.ghostApp): the only keys `notes` may have. */
export const NOTE_LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
/** Same cap as the app (src/lib/update.ts MAX_NOTE_CHARS). */
export const MAX_NOTE_CHARS = 400;

/** Release notes from GHOSTBEE_APK_NOTES' JSON (throws on anything but {locale: text}). */
export function parseNotes(json) {
  let v;
  try {
    v = JSON.parse(json);
  } catch {
    fail('GHOSTBEE_APK_NOTES is not JSON');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('release notes must be an object');
  const out = {};
  for (const l of NOTE_LOCALES) if (l in v) out[l] = v[l];
  for (const [k, text] of Object.entries(v)) {
    if (!NOTE_LOCALES.includes(k)) fail(`release notes: unknown locale ${k}`);
    if (typeof text !== 'string' || !text.trim()) fail(`release notes: ${k} is empty`);
    if (text.length > MAX_NOTE_CHARS)
      fail(`release notes: ${k} is over ${MAX_NOTE_CHARS} characters`);
    if (/<[a-z/!]/i.test(text)) fail(`release notes: ${k} contains markup (plain text only)`);
    out[k] = text.trim();
  }
  if (!out.en) fail('release notes need an English (en) note');
  return out;
}

/** `aapt2 dump badging` → package, versionName, versionCode, minSdk. */
export function parseBadging(text) {
  const pkg = /^package: name='([^']+)'/m.exec(text);
  return {
    package: pkg?.[1] ?? null,
    version: /\sversionName='([^']+)'/.exec(text)?.[1] ?? null,
    versionCode: Number(/\sversionCode='(\d+)'/.exec(text)?.[1] ?? Number.NaN) || null,
    minSdk: Number(/^(?:minSdkVersion|sdkVersion):'(\d+)'/m.exec(text)?.[1] ?? Number.NaN) || null,
  };
}

/** `apksigner verify --print-certs` → signer certificate SHA-256s, upper-case hex with colons. */
export function parseSignerCerts(text) {
  return [...text.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/gi)].map((m) =>
    m[1].toUpperCase().match(/.{2}/g).join(':'),
  );
}

/** The release certificate fingerprints from src/worker/assetlinks.ts (one source of truth). */
export function expectedCerts() {
  const src = readFileSync(join(root, 'src/worker/assetlinks.ts'), 'utf8');
  const block = /ANDROID_CERT_SHA256[^=]*=\s*\[([\s\S]*?)\]/.exec(src)?.[1] ?? '';
  return [...block.matchAll(/'([0-9A-F:]{95})'/g)].map((m) => m[1]);
}

/** Paths and URLs of one version (EN-only, locale-free). */
export function releasePaths(version) {
  const file = `ghostbee-${version}.apk`;
  return { file, path: `/download/${file}`, url: `${SITE}/download/${file}` };
}

/**
 * dist/download/latest.json: what the app's update check, Obtainium and scripts read. `notes` only
 * when the release has them (backward compatible: every other field is unchanged).
 */
export function latestJson(r) {
  return {
    version: r.version,
    versionCode: r.versionCode,
    size: r.size,
    sha256: r.sha256,
    certSha256: r.certSha256,
    url: r.url,
    releasedAt: r.releasedAt,
    ...(r.notes ? { notes: r.notes } : {}),
  };
}

function buildTool(name) {
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    join(homedir(), 'Library/Android/sdk');
  const dir = join(sdk, 'build-tools');
  if (!existsSync(dir)) return null;
  const versions = readdirSync(dir)
    .filter((v) => existsSync(join(dir, v, name)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return versions.length ? join(dir, versions.at(-1), name) : null;
}

const fail = (msg) => {
  throw new Error(`ghost release: ${msg}`);
};

/** Reads the APK at `apkPath` and returns the release record (throws on any problem). */
export function readRelease(apkPath, env = process.env) {
  if (!existsSync(apkPath)) fail(`GHOSTBEE_APK_PATH does not exist: ${apkPath}`);
  const st = statSync(apkPath);
  if (st.size > MAX_APK_BYTES)
    fail(`APK is ${st.size} bytes, over the 25 MiB Workers static asset limit (${MAX_APK_BYTES})`);
  const bytes = readFileSync(apkPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  let version = null;
  let versionCode = null;
  let minSdk = null;
  const aapt2 = buildTool('aapt2');
  if (aapt2) {
    const b = parseBadging(execFileSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8' }));
    if (b.package !== PACKAGE) fail(`APK package is ${b.package}, expected ${PACKAGE}`);
    ({ version, versionCode, minSdk } = b);
    if (env.GHOSTBEE_APK_VERSION && env.GHOSTBEE_APK_VERSION !== version)
      fail(`GHOSTBEE_APK_VERSION=${env.GHOSTBEE_APK_VERSION} but the APK says ${version}`);
  } else {
    version = env.GHOSTBEE_APK_VERSION ?? null;
    versionCode = Number(env.GHOSTBEE_APK_VERSION_CODE) || null;
    if (!version) fail('aapt2 not found: set GHOSTBEE_APK_VERSION (and GHOSTBEE_APK_VERSION_CODE)');
    console.warn('ghost release: aapt2 not found, version from GHOSTBEE_APK_VERSION');
  }
  if (!version || !VERSION_RE.test(version)) fail(`bad versionName ${version}`);
  if (minSdk !== null && minSdk !== EXPECTED_MIN_SDK)
    fail(`minSdk is ${minSdk}; update the "Android 7 or newer" copy and EXPECTED_MIN_SDK first`);

  const expected = expectedCerts();
  if (!expected.length) fail('no ANDROID_CERT_SHA256 in src/worker/assetlinks.ts');
  const apksigner = buildTool('apksigner');
  if (apksigner) {
    let out;
    try {
      out = execFileSync(apksigner, ['verify', '--print-certs', apkPath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      fail(`apksigner verify failed: ${e.stderr || e.message}`);
    }
    const certs = parseSignerCerts(out);
    if (certs.length !== 1 || certs[0] !== expected[0])
      fail(`APK signed with ${certs.join(', ') || 'no certificate'}, expected ${expected[0]}`);
  } else {
    console.warn('ghost release: apksigner not found, signing certificate NOT checked');
  }

  const releasedAt = env.GHOSTBEE_APK_RELEASED_AT || st.mtime.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releasedAt)) fail(`bad GHOSTBEE_APK_RELEASED_AT ${releasedAt}`);

  const notes = env.GHOSTBEE_APK_NOTES
    ? parseNotes(readFileSync(env.GHOSTBEE_APK_NOTES, 'utf8'))
    : undefined;

  return {
    package: PACKAGE,
    version,
    versionCode,
    minSdk: minSdk ?? EXPECTED_MIN_SDK,
    size: st.size,
    sha256,
    certSha256: expected[0],
    ...releasePaths(version),
    releasedAt,
    ...(notes ? { notes } : {}),
  };
}

/** Before `astro build`: write (or delete) src/data/release.json. */
export function prepare(env = process.env) {
  if (!env.GHOSTBEE_APK_PATH) {
    rmSync(RELEASE_JSON, { force: true });
    console.log('ghost release: no GHOSTBEE_APK_PATH, download stays "coming soon"');
    return null;
  }
  const r = readRelease(env.GHOSTBEE_APK_PATH, env);
  mkdirSync(dirname(RELEASE_JSON), { recursive: true });
  writeFileSync(RELEASE_JSON, `${JSON.stringify(r, null, 2)}\n`);
  console.log(`ghost release: ${r.file} (${r.size} bytes, sha256 ${r.sha256})`);
  return r;
}

/**
 * After `astro build`: copy the APK into dist/download and write latest.json. The release record
 * must be the one the pages were built with (src/data/release.json), and the file must still have
 * the same SHA-256.
 */
export function publishApk(dist, env = process.env) {
  const built = existsSync(RELEASE_JSON) ? JSON.parse(readFileSync(RELEASE_JSON, 'utf8')) : null;
  if (!env.GHOSTBEE_APK_PATH) {
    if (built)
      fail('src/data/release.json exists but GHOSTBEE_APK_PATH is not set: run `pnpm build` again');
    return null;
  }
  if (!built) fail('GHOSTBEE_APK_PATH is set but src/data/release.json is missing (run prepare)');
  const bytes = readFileSync(env.GHOSTBEE_APK_PATH);
  if (createHash('sha256').update(bytes).digest('hex') !== built.sha256)
    fail('the APK changed after prepare: run the build again');
  const out = join(dist, 'download');
  mkdirSync(out, { recursive: true });
  copyFileSync(env.GHOSTBEE_APK_PATH, join(out, built.file));
  copyFileSync(env.GHOSTBEE_APK_PATH, join(out, 'ghostbee.apk'));
  writeFileSync(join(out, 'latest.json'), `${JSON.stringify(latestJson(built), null, 2)}\n`);
  return built;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  try {
    if (cmd === 'prepare') prepare();
    else {
      console.error('usage: node scripts/release.mjs prepare');
      process.exit(2);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
