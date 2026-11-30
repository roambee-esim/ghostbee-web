import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOWLIST,
  type ApkAllowlist,
  capStream,
  proxyApk,
  redirectAllowed,
  resetBrake,
} from '../src/worker/apk-proxy';
import { isAppKitPage, PERMISSIONS_POLICY, securityHeaders } from '../src/worker/headers';
import worker, { type Env } from '../src/worker/index';

const LIST: ApkAllowlist = {
  redirectHosts: ['release-assets.githubusercontent.com'],
  apps: {
    'org.example.app': {
      url: 'https://github.com/example/app/releases/download/v1/app.apk',
      maxBytes: 1000,
    },
  },
};
const req = (path: string, init: RequestInit = {}) =>
  new Request(`https://ghostbee.io${path}`, init);
const apkRes = (body = 'APK', headers: Record<string, string> = {}) =>
  new Response(body, {
    status: 200,
    headers: { 'content-length': String(body.length), ...headers },
  });

beforeEach(() => resetBrake());

describe('APK proxy allowlist', () => {
  it('serves only allowlisted packages, from the pinned URL (the client never sends a URL)', async () => {
    const fetcher = vi.fn(async () => apkRes());
    const res = await proxyApk(req('/api-apk/org.example.app?u=https://evil.example/x.apk'), {
      allowlist: LIST,
      fetcher,
    });
    expect(res.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((fetcher.mock.calls[0] as unknown as [Request])[0].url).toBe(
      LIST.apps['org.example.app']?.url,
    );
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toBe('APK');
  });

  it('rejects anything not on the list (unknown package, prototype keys, encoded tricks)', async () => {
    const fetcher = vi.fn(async () => apkRes());
    for (const p of [
      '/api-apk/com.evil.app',
      '/api-apk/constructor',
      '/api-apk/__proto__',
      '/api-apk/',
      '/api-apk/https%3A%2F%2Fevil.example%2Fx.apk',
      '/api-apk/org.example.app%2F..%2Fx',
    ]) {
      const res = await proxyApk(req(p), { allowlist: LIST, fetcher });
      expect(res.status, p).toBe(404);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('GET / HEAD only', async () => {
    const res = await proxyApk(req('/api-apk/org.example.app', { method: 'POST', body: 'x' }), {
      allowlist: LIST,
    });
    expect(res.status).toBe(405);
  });

  it('forwards none of the visitor headers', async () => {
    const fetcher = vi.fn(async () => apkRes());
    await proxyApk(
      req('/api-apk/org.example.app', {
        headers: {
          cookie: 'a=b',
          'cf-connecting-ip': '1.2.3.4',
          'user-agent': 'Visitor',
          referer: 'https://x',
          'x-forwarded-for': '1.2.3.4',
        },
      }),
      { allowlist: LIST, fetcher },
    );
    const sent = (fetcher.mock.calls[0] as unknown as [Request])[0];
    for (const h of ['cookie', 'cf-connecting-ip', 'referer', 'x-forwarded-for'])
      expect(sent.headers.get(h)).toBeNull();
    expect(sent.headers.get('user-agent')).toBe('ghostbee-appkit/1');
  });

  it('follows redirects only to the same host or the release CDNs, https only', async () => {
    const hop = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    const ok = vi
      .fn()
      .mockResolvedValueOnce(hop('https://release-assets.githubusercontent.com/a.apk'))
      .mockResolvedValueOnce(apkRes());
    expect(
      (await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: ok })).status,
    ).toBe(200);
    for (const to of [
      'https://evil.example/a.apk',
      'http://release-assets.githubusercontent.com/a.apk',
      'https://user:pw@github.com/a.apk',
    ]) {
      const f = vi.fn().mockResolvedValueOnce(hop(to));
      const res = await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: f });
      expect(res.status, to).toBe(502);
      expect(f).toHaveBeenCalledTimes(1);
    }
    const loop = vi.fn(async () => hop('https://github.com/again'));
    expect(
      (await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: loop })).status,
    ).toBe(502);
    expect(loop.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('refuses a declared size over the cap (413) and cuts an undeclared stream at the cap', async () => {
    const big = vi.fn(async () => new Response('x', { headers: { 'content-length': '5000' } }));
    expect(
      (await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: big })).status,
    ).toBe(413);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(600));
        c.enqueue(new Uint8Array(600));
        c.close();
      },
    });
    const sneaky = vi.fn(async () => new Response(stream, { status: 200 }));
    const res = await proxyApk(req('/api-apk/org.example.app'), {
      allowlist: LIST,
      fetcher: sneaky,
    });
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
  });

  it('upstream errors are 502, never passed through', async () => {
    const f = vi.fn(async () => new Response('gone', { status: 404 }));
    expect(
      (await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: f })).status,
    ).toBe(502);
    const boom = vi.fn(async () => {
      throw new Error('net');
    });
    expect(
      (await proxyApk(req('/api-apk/org.example.app'), { allowlist: LIST, fetcher: boom })).status,
    ).toBe(502);
  });

  it('capStream passes small bodies untouched', async () => {
    const r = new Response(new Response('hello').body?.pipeThrough(capStream(10)));
    expect(await r.text()).toBe('hello');
  });

  it('redirectAllowed rules', () => {
    const from = new URL('https://github.com/a');
    expect(redirectAllowed(from, new URL('https://github.com/b'), LIST)).toBe(true);
    expect(redirectAllowed(from, new URL('https://github.com:8443/b'), LIST)).toBe(false);
  });

  it('the generated allowlist has exact https URLs, the 200 MB cap and no GhostBee (same-origin)', () => {
    expect(Object.keys(ALLOWLIST.apps).length).toBeGreaterThan(5);
    for (const [id, e] of Object.entries(ALLOWLIST.apps)) {
      expect(e.url, id).toMatch(/^https:\/\/[^/]+\//);
      expect(e.maxBytes).toBe(200 * 1024 * 1024);
    }
    expect(ALLOWLIST.apps['io.ghostbee.app']).toBeUndefined();
  });
});

describe('Worker wiring', () => {
  const env = (): Env => ({
    ASSETS: {
      fetch: async () =>
        new Response('<!doctype html><title>x</title>', {
          headers: { 'content-type': 'text/html' },
        }),
    } as unknown as Fetcher,
  });
  it('routes /api-apk/* to the proxy with the security headers and no cookie', async () => {
    const res = await worker.fetch(new Request('https://ghostbee.io/api-apk/com.evil.app'), env());
    expect(res.status).toBe(404);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('allows usb + screen wake lock on the App Kit pages only', async () => {
    for (const p of ['/apps', '/de/apps', '/ar/apps']) {
      expect(isAppKitPage(p)).toBe(true);
      const pp = securityHeaders(true, p)['permissions-policy'];
      expect(pp).toContain('usb=(self)');
      expect(pp).toContain('screen-wake-lock=(self)');
      expect(pp).toContain('fullscreen=(self)');
      const res = await worker.fetch(new Request(`https://ghostbee.io${p}`), env());
      expect(res.headers.get('permissions-policy')).toContain('usb=(self)');
    }
    for (const p of ['/', '/guide', '/apps/NOTICE.txt', '/appsx', '/de/apps/x']) {
      expect(isAppKitPage(p)).toBe(false);
      expect(securityHeaders(true, p)['permissions-policy']).not.toContain('usb=(self)');
    }
    expect(PERMISSIONS_POLICY).toContain('usb=()');
  });
});
