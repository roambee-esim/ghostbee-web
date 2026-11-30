import { describe, expect, it } from 'vitest';
import { apiTarget, GHOST_PROXY_HEADER, ghostClientKey, MAX_BODY_BYTES } from '../src/worker/api';
import worker, { type Env } from '../src/worker/index';

/**
 * Ghost API proxy (ADR 0135 amendment 2026-11-29): only /api/v1/ghost/* is forwarded, as a new
 * request with an allowlist of headers plus the proxy secret, over the API service binding.
 */
const SECRET = 'proxy-0123456789abcdef0123456789abcdef0';

function setup(over: Partial<Env> = {}) {
  const seen: Request[] = [];
  const bodies: string[] = [];
  const api = {
    fetch: async (req: Request) => {
      seen.push(req);
      bodies.push(req.body ? await req.text() : '');
      return new Response('{"ok":true}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'x-request-id': 'internal-id',
          'set-cookie': 'a=b',
          'access-control-allow-origin': '*',
        },
      });
    },
  } as unknown as Fetcher;
  const env: Env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    API: api,
    GHOST_PROXY_SECRET: SECRET,
    ...over,
  };
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(new Request(`https://ghostbee.io${path}`, init), env);
  return { env, seen, bodies, call };
}

const CLIENT_SECRETS = {
  'CF-Connecting-IP': '203.0.113.7',
  'X-Forwarded-For': '203.0.113.7, 10.0.0.1',
  'X-Real-IP': '203.0.113.7',
  'True-Client-IP': '203.0.113.7',
  'CF-IPCountry': 'DE',
  'CF-Ray': '8abc-FRA',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
  'Accept-Language': 'de-DE',
  Referer: 'https://example.org/',
  Origin: 'https://ghostbee.io',
  Cookie: 'x=y',
};

describe('path mapping', () => {
  it('maps /api/v1/ghost/* to /v1/ghost/* and nothing else', () => {
    expect(apiTarget('/api/v1/ghost/pow')).toBe('/v1/ghost/pow');
    expect(apiTarget('/api/v1/ghost/orders/0000-1')).toBe('/v1/ghost/orders/0000-1');
    expect(apiTarget('/api/v1/ghost')).toBe('/v1/ghost');
    for (const p of [
      '/api/v1/me',
      '/api/v1/admin/ghost/payments',
      '/api/v1/ghostly',
      '/api/v2/ghost/pow',
      '/api/v1/ghost/%2e%2e%2fme',
      '/api/v1/ghost/a%2Fb',
      '/v1/ghost/pow',
    ])
      expect(apiTarget(p), p).toBeNull();
  });

  it('dot segments are resolved before mapping (no escape from /ghost)', async () => {
    const { call, seen } = setup();
    const r = await call('/api/v1/ghost/../me');
    expect(r.status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('everything else under /api is 404 and never reaches the API', async () => {
    const { call, seen } = setup();
    for (const p of [
      '/api',
      '/api/',
      '/api/v1/me',
      '/api/v1/admin/ghost/payments',
      '/api/v1/checkout',
    ])
      expect((await call(p)).status, p).toBe(404);
    expect(seen).toHaveLength(0);
  });
});

describe('forwarded request', () => {
  it('sends only the allowlisted headers plus the proxy secret; no cf object', async () => {
    const { call, seen, bodies } = setup();
    const r = await call('/api/v1/ghost/signup?x=1', {
      method: 'POST',
      headers: {
        ...CLIENT_SECRETS,
        Authorization: 'Bearer ghost_abc',
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': 'k1',
        'X-Roambee-Client': 'ghostbee-android/1.2.3',
      },
      body: '{"handle":"a"}',
    });
    expect(r.status).toBe(200);
    const fwd = seen[0]!;
    expect(fwd.url).toBe('https://api.internal/v1/ghost/signup?x=1');
    expect(fwd.method).toBe('POST');
    expect(bodies[0]).toBe('{"handle":"a"}');
    const names = [...fwd.headers.keys()].sort();
    expect(names).toEqual(
      [
        'accept',
        'authorization',
        'content-type',
        'idempotency-key',
        GHOST_PROXY_HEADER,
        'x-roambee-ghost-client',
        'x-roambee-client',
      ].sort(),
    );
    expect(fwd.headers.get(GHOST_PROXY_HEADER)).toBe(SECRET);
    // The opaque client key: HMAC of the IP with the secret + today's date, not the IP.
    expect(fwd.headers.get('x-roambee-ghost-client')).toBe(
      await ghostClientKey(SECRET, '203.0.113.7'),
    );
    expect(fwd.headers.get('x-roambee-ghost-client')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const all = JSON.stringify([...fwd.headers.entries()]);
    expect(all).not.toMatch(/203\.0\.113|Mozilla|de-DE|example\.org|x=y|FRA/);
    expect((fwd as unknown as { cf?: unknown }).cf).toBeUndefined();
  });

  it('an app version header in any other shape is dropped', async () => {
    const { call, seen } = setup();
    await call('/api/v1/ghost/pow', { headers: { 'X-Roambee-Client': 'android/2.0.1 (Pixel 9)' } });
    expect(seen[0]!.headers.has('x-roambee-client')).toBe(false);
    // The pre-rename shape (ghost-android/…) is not a GhostBee client either.
    await call('/api/v1/ghost/pow', { headers: { 'X-Roambee-Client': 'ghost-android/1.2.3' } });
    expect(seen[1]!.headers.has('x-roambee-client')).toBe(false);
    await call('/api/v1/ghost/pow', { headers: { 'X-Roambee-Client': 'ghostbee-web/0.1.0' } });
    expect(seen[2]!.headers.get('x-roambee-client')).toBe('ghostbee-web/0.1.0');
  });

  it('caps the body at 64 KB (declared or streamed)', async () => {
    const { call, seen } = setup();
    const big = 'x'.repeat(MAX_BODY_BYTES + 1);
    const r = await call('/api/v1/ghost/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: big,
    });
    expect(r.status).toBe(413);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const r2 = await call('/api/v1/ghost/checkout', {
      method: 'POST',
      body: stream,
      // @ts-expect-error Node's fetch needs duplex for a stream body
      duplex: 'half',
    });
    expect(r2.status).toBe(413);
    expect(seen).toHaveLength(0);
    const ok = await call('/api/v1/ghost/checkout', {
      method: 'POST',
      body: 'x'.repeat(MAX_BODY_BYTES),
    });
    expect(ok.status).toBe(200);
  });

  it('only GET, HEAD, POST, PATCH and DELETE', async () => {
    const { call, seen } = setup();
    const put = await call('/api/v1/ghost/session', { method: 'PUT', body: '{}' });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, HEAD, POST, PATCH, DELETE');
    expect((await call('/api/v1/ghost/session', { method: 'DELETE' })).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it('forwards PATCH with its body (Nonstop auto-extend)', async () => {
    const { call, seen, bodies } = setup();
    const id = '00000000-0000-4000-8000-000000000001';
    const res = await call(`/api/v1/ghost/orders/${id}/auto-extend`, {
      method: 'PATCH',
      body: JSON.stringify({ on: true, days: 7 }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe('PATCH');
    expect(new URL(seen[0]!.url).pathname).toBe(`/v1/ghost/orders/${id}/auto-extend`);
    expect(bodies[0]).toBe('{"on":true,"days":7}');
  });

  it('without the binding or the secret nothing is forwarded', async () => {
    expect(
      (await setup({ API: undefined, GHOST_API_ORIGIN: 'off' }).call('/api/v1/ghost/pow')).status,
    ).toBe(404);
    expect((await setup({ GHOST_PROXY_SECRET: 'short' }).call('/api/v1/ghost/pow')).status).toBe(
      404,
    );
  });
});

describe('response', () => {
  it('passes an allowlist of headers back, adds the site security headers, drops cookies', async () => {
    const r = await setup().call('/api/v1/ghost/plans');
    expect(r.headers.get('content-type')).toBe('application/json');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-request-id')).toBeNull();
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('per-IP brake (memory only) answers 429 with Retry-After', async () => {
    const limiter = { limit: async () => ({ success: false }) };
    const { call, seen } = setup({ RL_GHOST: limiter });
    const r = await call('/api/v1/ghost/pow', { headers: { 'CF-Connecting-IP': '198.51.100.1' } });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(seen).toHaveLength(0);
  });
});

describe('client key', () => {
  it('is stable for a day, differs per IP and per day, and does not contain the IP', async () => {
    const t = Date.UTC(2026, 10, 29, 12);
    const a = await ghostClientKey(SECRET, '203.0.113.7', t);
    expect(await ghostClientKey(SECRET, '203.0.113.7', t + 3_600_000)).toBe(a);
    expect(await ghostClientKey(SECRET, '203.0.113.8', t)).not.toBe(a);
    expect(await ghostClientKey(SECRET, '203.0.113.7', t + 86_400_000)).not.toBe(a);
    expect(a).not.toContain('203');
  });
});
