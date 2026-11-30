import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ANDROID_CERT_SHA256,
  ANDROID_PACKAGE,
  ASSETLINKS_RELATIONS,
  assetLinks,
} from '../src/worker/assetlinks';
import {
  CANONICAL_HOST,
  CSP,
  cacheControl,
  isLaunched,
  robotsTxt,
  securityHeaders,
} from '../src/worker/headers';
import worker, { type Env } from '../src/worker/index';

const assets = (init: ResponseInit & { body?: string } = {}) =>
  ({
    fetch: async () =>
      new Response(init.body ?? '<!doctype html><title>x</title>', {
        status: init.status ?? 200,
        headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers ?? {}) },
      }),
  }) as unknown as Fetcher;

const env = (over: Partial<Env> = {}): Env => ({ ASSETS: assets(), ...over });
const get = (path: string, e: Env, method = 'GET') =>
  worker.fetch(new Request(`https://ghostbee.io${path}`, { method }), e);

describe('security headers', () => {
  it('sends the strict CSP from ADR 0135 on every response', async () => {
    expect(CSP).toBe(
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    const res = await get('/', env());
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('turns every powerful feature off', () => {
    const pp = securityHeaders(false)['permissions-policy']!;
    for (const f of ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'browsing-topics'])
      expect(pp).toContain(`${f}=()`);
    // Nothing is allowed for any origin, except fullscreen for this origin (install visualizer).
    expect(pp).toContain('fullscreen=(self)');
    expect(pp.replace('fullscreen=(self)', '')).not.toMatch(/=\((?!\))/);
  });

  it('drops Set-Cookie from asset responses', async () => {
    const res = await get('/', env({ ASSETS: assets({ headers: { 'set-cookie': 'a=b' } }) }));
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('noindex until launch', () => {
  it('only "true" counts as launched', () => {
    expect(isLaunched('true')).toBe(true);
    for (const v of [undefined, '', 'false', 'TRUE', '1']) expect(isLaunched(v)).toBe(false);
  });

  it('sends X-Robots-Tag noindex and a Disallow robots.txt before launch', async () => {
    const e = env({ PUBLIC_LAUNCH: 'false' });
    expect((await get('/', e)).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const robots = await get('/robots.txt', e);
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
    expect(robots.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await get('/sitemap.xml', e)).status).toBe(404);
  });

  it('opens robots and drops X-Robots-Tag after launch', async () => {
    const e = env({ PUBLIC_LAUNCH: 'true' });
    expect((await get('/', e)).headers.get('x-robots-tag')).toBeNull();
    expect(await (await get('/robots.txt', e)).text()).toBe(robotsTxt(true));
    expect(robotsTxt(true)).toContain('Sitemap: https://ghostbee.io/sitemap.xml');
  });
});

describe('requests', () => {
  it('redirects http to https, except when switched off for local preview', async () => {
    const res = await worker.fetch(new Request('http://ghostbee.io/guide?x=1'), env());
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://ghostbee.io/guide?x=1');
    const local = await worker.fetch(
      new Request('http://ghostbee.io/guide'),
      env({ HTTPS_REDIRECT: 'off' }),
    );
    expect(local.status).toBe(200);
  });

  it('answers 405 to anything but GET and HEAD', async () => {
    const res = await get('/', env(), 'POST');
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
  });

  it('caches hashed assets forever, HTML never, errors not at all', () => {
    expect(cacheControl('/_assets/a.css', 'text/css', 200)).toContain('immutable');
    expect(cacheControl('/guide', 'text/html; charset=utf-8', 200)).toBe(
      'public, max-age=0, must-revalidate',
    );
    expect(cacheControl('/x', 'text/html', 404)).toBe('no-store');
  });
});

describe('canonical host ghostbee.io', () => {
  const at = (url: string, method = 'GET', e = env()) =>
    worker.fetch(new Request(url, { method }), e);

  it('ghost.roambee.io and www.ghostbee.io redirect (301) to ghostbee.io with path and query', async () => {
    expect(CANONICAL_HOST).toBe('ghostbee.io');
    for (const from of [
      'https://ghost.roambee.io',
      'http://ghost.roambee.io',
      'https://www.ghostbee.io',
      'http://www.ghostbee.io',
    ]) {
      const res = await at(`${from}/de/guide/esim?a=1&b=%20x`);
      expect(res.status, from).toBe(301);
      expect(res.headers.get('location'), from).toBe(
        'https://ghostbee.io/de/guide/esim?a=1&b=%20x',
      );
      expect(res.headers.get('content-security-policy')).toBe(CSP);
    }
    const root = await at('https://ghost.roambee.io/');
    expect(root.headers.get('location')).toBe('https://ghostbee.io/');
    const robots = await at('https://ghost.roambee.io/robots.txt');
    expect(robots.headers.get('location')).toBe('https://ghostbee.io/robots.txt');
  });

  it('other methods keep method and body (308), the API path included', async () => {
    const res = await at('https://ghost.roambee.io/api/v1/ghost/signup?x=1', 'POST');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://ghostbee.io/api/v1/ghost/signup?x=1');
  });

  it('serves ghostbee.io itself, and local previews are not redirected', async () => {
    expect((await at('https://ghostbee.io/guide')).status).toBe(200);
    expect((await at('http://localhost:8795/guide')).status).toBe(200);
    expect(
      (await at('http://ghost.roambee.io/guide', 'GET', env({ HTTPS_REDIRECT: 'off' }))).status,
    ).toBe(200);
  });

  it('robots.txt after launch points at the ghostbee.io sitemap', async () => {
    const res = await get('/robots.txt', env({ PUBLIC_LAUNCH: 'true' }));
    expect(await res.text()).toContain('Sitemap: https://ghostbee.io/sitemap.xml');
  });
});

describe.skip('/.well-known/assetlinks.json', () => {
  it('serves the release key statement as JSON (and [] without a valid fingerprint)', async () => {
    const res = await get('/.well-known/assetlinks.json', env());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await res.json()).toEqual(assetLinks());
    expect(assetLinks(ANDROID_PACKAGE, [])).toEqual([]);
  });

  it('links io.ghostbee.app for passkeys once a fingerprint is configured', () => {
    expect(ANDROID_PACKAGE).toBe('io.ghostbee.app');
    const fp = Array.from({ length: 32 }, () => 'ab').join(':');
    expect(assetLinks(ANDROID_PACKAGE, [fp, 'not-a-fingerprint'])).toEqual([
      {
        // Bitwarden checks handle_all_urls (via Google's DAL API), Proton Pass get_login_creds.
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: 'io.ghostbee.app',
          sha256_cert_fingerprints: [fp.toUpperCase()],
        },
      },
    ]);
  });

  it('lists exactly one statement with both relations (no duplicates, no deep-link filters)', () => {
    const fp = Array.from({ length: 32 }, () => 'CD').join(':');
    const list = assetLinks(ANDROID_PACKAGE, [fp]);
    expect(list).toHaveLength(1);
    expect(new Set(list[0]!.relation).size).toBe(2);
    expect(list[0]!.relation).toEqual([...ASSETLINKS_RELATIONS]);
    // handle_all_urls is safe only because the app declares no verified App Links.
    const plugin = readFileSync(
      new URL('../../ghost-android/plugins/with-ghost-hardening.js', import.meta.url),
      'utf8',
    );
    expect(plugin).not.toMatch(/autoVerify="true"|android:autoVerify/);
  });

  it('serves the release certificate, the same value as the app About screen and the API var', () => {
    expect(ANDROID_CERT_SHA256).toEqual([
      'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53',
    ]);
    const fp = ANDROID_CERT_SHA256[0]!;
    expect(assetLinks()[0]!.target.sha256_cert_fingerprints).toEqual([fp]);
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(read('../../ghost-android/src/lib/config.ts')).toContain(`'${fp}'`);
    expect(read('../../api/wrangler.jsonc')).toContain(`"GHOST_ANDROID_CERT_SHA256": "${fp}"`);
  });

  it('uses the same package name as the Android app', () => {
    const cfg = readFileSync(new URL('../../ghost-android/app.config.ts', import.meta.url), 'utf8');
    expect(cfg).toContain(`'${ANDROID_PACKAGE}'`);
  });
});
