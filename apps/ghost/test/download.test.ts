import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkDist } from '../scripts/check-dist.mjs';
import {
  expectedCerts,
  latestJson,
  MAX_APK_BYTES,
  MAX_NOTE_CHARS,
  NOTE_LOCALES,
  parseBadging,
  parseNotes,
  parseSignerCerts,
  readRelease,
  releasePaths,
} from '../scripts/release.mjs';
import { ANDROID_CERT_SHA256 } from '../src/worker/assetlinks';
import { APK_TYPE, apkVersionOf, isApkPath } from '../src/worker/download';
import { cacheControl } from '../src/worker/headers';
import worker, { type Env } from '../src/worker/index';

const LATEST = {
  version: '0.1.0',
  versionCode: 1,
  url: 'https://ghostbee.io/download/ghostbee-0.1.0.apk',
};

/** A fake ASSETS binding: a few files under /download, 404 for anything else. */
function assets(files: Record<string, { body: string; type: string }>) {
  const seen: string[] = [];
  const fetcher = {
    fetch: async (input: Request | string) => {
      const req = typeof input === 'string' ? new Request(input) : input;
      const path = new URL(req.url).pathname;
      seen.push(`${req.method} ${path}`);
      const f = files[path];
      if (!f)
        return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } });
      return new Response(req.method === 'HEAD' ? null : f.body, {
        headers: { 'content-type': f.type, 'content-length': String(f.body.length) },
      });
    },
  } as unknown as Fetcher;
  return { fetcher, seen };
}

const released = () =>
  assets({
    '/download/ghostbee-0.1.0.apk': { body: 'PK-apk-bytes', type: 'application/octet-stream' },
    '/download/ghostbee.apk': { body: 'PK-apk-bytes', type: 'application/octet-stream' },
    '/download/latest.json': { body: JSON.stringify(LATEST), type: 'application/json' },
  });

const get = (path: string, e: Env, method = 'GET') =>
  worker.fetch(new Request(`https://ghostbee.io${path}`, { method }), e);

describe('/download (Worker)', () => {
  it('serves the versioned APK as an Android package attachment, cached for a year', async () => {
    const { fetcher } = released();
    const res = await get('/download/ghostbee-0.1.0.apk', { ASSETS: fetcher });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(APK_TYPE);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="ghostbee-0.1.0.apk"',
    );
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe('PK-apk-bytes');
  });

  it('names the latest alias after the version in latest.json, cached for 5 minutes', async () => {
    const { fetcher, seen } = released();
    const res = await get('/download/ghostbee.apk', { ASSETS: fetcher });
    expect(res.headers.get('content-type')).toBe(APK_TYPE);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="ghostbee-0.1.0.apk"',
    );
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(seen).toContain('GET /download/latest.json');
  });

  it('falls back to ghostbee.apk when latest.json is missing or bad', async () => {
    const { fetcher } = assets({
      '/download/ghostbee.apk': { body: 'PK', type: 'application/octet-stream' },
    });
    const res = await get('/download/ghostbee.apk', { ASSETS: fetcher });
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="ghostbee.apk"');
    const bad = assets({
      '/download/ghostbee.apk': { body: 'PK', type: 'application/octet-stream' },
      '/download/latest.json': { body: '{"version":"../../x"}', type: 'application/json' },
    });
    const res2 = await get('/download/ghostbee.apk', { ASSETS: bad.fetcher });
    expect(res2.headers.get('content-disposition')).toBe('attachment; filename="ghostbee.apk"');
  });

  it('serves latest.json as JSON with a 5-minute cache', async () => {
    const { fetcher } = released();
    const res = await get('/download/latest.json', { ASSETS: fetcher });
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await res.json()).toEqual(LATEST);
  });

  it('answers HEAD with the same headers and no body', async () => {
    const { fetcher, seen } = released();
    for (const p of ['/download/ghostbee-0.1.0.apk', '/download/ghostbee.apk']) {
      const res = await get(p, { ASSETS: fetcher }, 'HEAD');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe(APK_TYPE);
      expect(res.headers.get('content-disposition')).toBe(
        'attachment; filename="ghostbee-0.1.0.apk"',
      );
      expect(res.headers.get('content-length')).toBe('12');
      expect(await res.text()).toBe('');
    }
    expect(seen).toContain('HEAD /download/ghostbee-0.1.0.apk');
  });

  it('404s (no-store, no attachment) when the build has no APK, and refuses POST', async () => {
    const { fetcher } = assets({});
    for (const p of [
      '/download/ghostbee-0.1.0.apk',
      '/download/ghostbee.apk',
      '/download/latest.json',
    ]) {
      const res = await get(p, { ASSETS: fetcher });
      expect(res.status, p).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('content-disposition')).toBeNull();
    }
    expect((await get('/download/ghostbee.apk', { ASSETS: fetcher }, 'POST')).status).toBe(405);
  });

  it('only treats ghostbee APK paths as APKs', () => {
    expect(apkVersionOf('/download/ghostbee-0.1.0.apk')).toBe('0.1.0');
    expect(apkVersionOf('/download/ghostbee-1.2.3-rc.1.apk')).toBe('1.2.3-rc.1');
    for (const p of [
      '/download/other.apk',
      '/download/ghostbee-0.1.apk',
      '/download/a/ghostbee.apk',
      '/ghostbee.apk',
    ])
      expect(isApkPath(p), p).toBe(false);
    expect(isApkPath('/download/ghostbee.apk')).toBe(true);
    expect(cacheControl('/download/ghostbee-0.1.0.apk', APK_TYPE, 404)).toBe('no-store');
  });
});

describe('scripts/release.mjs', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ghost-release-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('reads versionName, versionCode and minSdk from aapt2 badging', () => {
    const text =
      "package: name='io.ghostbee.app' versionCode='1' versionName='0.1.0' platformBuildVersionName='17'\n" +
      "minSdkVersion:'24'\ntargetSdkVersion:'36'\n";
    expect(parseBadging(text)).toEqual({
      package: 'io.ghostbee.app',
      version: '0.1.0',
      versionCode: 1,
      minSdk: 24,
    });
  });

  it('reads the signer certificate from apksigner as upper-case hex with colons', () => {
    const out =
      'V3.0 Signer: certificate DN: CN=GhostBee\n' +
      'V3.0 Signer: certificate SHA-256 digest: a332bfbd27510c7c164edf3fc16396fcf15678b5328cd1bf90391305ec14cc53\n' +
      'V3.0 Signer: certificate SHA-1 digest: f7f04f8fd01186b449e6b82b22b7a978f84fad90\n';
    expect(parseSignerCerts(out)).toEqual([ANDROID_CERT_SHA256[0]]);
    expect(expectedCerts()).toEqual([...ANDROID_CERT_SHA256]);
  });

  it('builds the versioned paths and latest.json from the release record', () => {
    expect(releasePaths('0.1.0')).toEqual({
      file: 'ghostbee-0.1.0.apk',
      path: '/download/ghostbee-0.1.0.apk',
      url: 'https://ghostbee.io/download/ghostbee-0.1.0.apk',
    });
    const r = {
      package: 'io.ghostbee.app',
      version: '0.1.0',
      versionCode: 1,
      minSdk: 24,
      size: 3,
      sha256: 'ab',
      certSha256: ANDROID_CERT_SHA256[0]!,
      ...releasePaths('0.1.0'),
      releasedAt: '2026-11-29',
    };
    expect(Object.keys(latestJson(r))).toEqual([
      'version',
      'versionCode',
      'size',
      'sha256',
      'certSha256',
      'url',
      'releasedAt',
    ]);
    // Optional per-locale notes (the app's update sheet): only when the release has them.
    expect(latestJson({ ...r, notes: { en: 'In-app update.' } }).notes).toEqual({
      en: 'In-app update.',
    });
  });

  it('release notes: app locales only, English required, plain text, capped', () => {
    expect(NOTE_LOCALES).toEqual(['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru']);
    expect(parseNotes('{"de":" In-App-Update. ","en":"In-app update."}')).toEqual({
      en: 'In-app update.',
      de: 'In-App-Update.',
    });
    expect(() => parseNotes('{')).toThrow(/not JSON/);
    expect(() => parseNotes('[]')).toThrow(/object/);
    expect(() => parseNotes('{"de":"x"}')).toThrow(/English/);
    expect(() => parseNotes('{"en":"x","it":"y"}')).toThrow(/unknown locale it/);
    expect(() => parseNotes('{"en":""}')).toThrow(/empty/);
    expect(() => parseNotes('{"en":"<b>x</b>"}')).toThrow(/markup/);
    expect(() => parseNotes(JSON.stringify({ en: 'x'.repeat(MAX_NOTE_CHARS + 1) }))).toThrow(
      /over 400/,
    );
  });

  it('refuses an APK over 25 MiB (Workers static asset limit)', () => {
    expect(MAX_APK_BYTES).toBe(25 * 1024 * 1024);
    const big = join(tmp, 'big.apk');
    writeFileSync(big, Buffer.alloc(MAX_APK_BYTES + 1));
    expect(() => readRelease(big, {})).toThrow(/25 MiB/);
    expect(() => readRelease(join(tmp, 'missing.apk'), {})).toThrow(/does not exist/);
  });

  it('dist check: download links must exist, latest.json must match its APK', () => {
    const dist = join(tmp, 'dist');
    const page = (body: string) =>
      `<!doctype html><html lang="en" dir="ltr"><head><title>x</title><meta name="robots" content="noindex"></head><body>${body}</body></html>`;
    rmSync(dist, { recursive: true, force: true });
    mkdirSync(join(dist, 'download'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), page('<a href="/download/ghostbee-0.1.0.apk">x</a>'));
    expect(checkDist(dist)).toEqual(['index.html: link to missing /download/ghostbee-0.1.0.apk']);
    writeFileSync(join(dist, 'download/ghostbee-0.1.0.apk'), 'PK');
    writeFileSync(
      join(dist, 'download/latest.json'),
      JSON.stringify({
        ...LATEST,
        size: 3,
        sha256: createHash('sha256').update('PK').digest('hex'),
      }),
    );
    expect(checkDist(dist)).toEqual([
      'download/latest.json: size 3 does not match download/ghostbee-0.1.0.apk',
    ]);
    expect(readFileSync(join(dist, 'download/ghostbee-0.1.0.apk'), 'utf8')).toBe('PK');
  });
});
