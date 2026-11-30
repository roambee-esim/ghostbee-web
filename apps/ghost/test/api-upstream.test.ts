import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_UPSTREAM, upstreamBase } from '../src/worker/api';
import worker, { type Env } from '../src/worker/index';

/**
 * Self-hosted mode of the Ghost API proxy: without an `API` service binding, /api/v1/ghost/* is
 * forwarded with fetch() to GHOST_API_ORIGIN (default: the public ghostbee.io proxy), with the
 * same header allowlist and nothing of the visitor's identity.
 */
const seen: Request[] = [];
afterEach(() => {
  seen.length = 0;
  vi.unstubAllGlobals();
});

function setup(over: Partial<Env> = {}) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Request(input, init));
    return new Response('{"ok":true}', {
      headers: { 'content-type': 'application/json', 'set-cookie': 'a=b', 'x-internal': '1' },
    });
  });
  const env: Env = {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    ...over,
  };
  return (path: string, init: RequestInit = {}) =>
    worker.fetch(new Request(`https://ghostbee.io${path}`, init), env);
}

describe('upstream base', () => {
  it('defaults to the public proxy and accepts only plain https bases', () => {
    expect(upstreamBase(undefined)).toBe(DEFAULT_UPSTREAM);
    expect(upstreamBase('https://example.org/api/')).toBe('https://example.org/api');
    expect(upstreamBase('off')).toBeNull();
    expect(upstreamBase('http://example.org/api')).toBeNull();
    expect(upstreamBase('https://u:p@example.org/api')).toBeNull();
    expect(upstreamBase('https://example.org/api?x=1')).toBeNull();
  });
});

describe('forwarding without a binding', () => {
  it('sends the allowlisted request to the default upstream', async () => {
    const call = setup();
    const res = await call('/api/v1/ghost/plans?x=1', {
      headers: {
        accept: 'application/json',
        'x-roambee-client': 'ghostbee-web/1.2.3',
        'CF-Connecting-IP': '203.0.113.7',
        'User-Agent': 'Mozilla/5.0',
        Cookie: 'x=y',
      },
    });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    const fwd = seen[0]!;
    expect(fwd.url).toBe('https://ghostbee.io/api/v1/ghost/plans?x=1');
    expect(fwd.headers.get('accept')).toBe('application/json');
    expect(fwd.headers.get('x-roambee-client')).toBe('ghostbee-web/1.2.3');
    for (const h of ['cf-connecting-ip', 'user-agent', 'cookie', 'x-roambee-ghost-proxy'])
      expect(fwd.headers.get(h), h).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('x-internal')).toBeNull();
  });

  it('uses GHOST_API_ORIGIN and refuses everything outside /api/v1/ghost', async () => {
    const call = setup({ GHOST_API_ORIGIN: 'https://example.org/api' });
    await call('/api/v1/ghost/pow');
    expect(seen[0]!.url).toBe('https://example.org/api/v1/ghost/pow');
    expect((await call('/api/v1/other')).status).toBe(404);
    expect(seen).toHaveLength(1);
  });

  it('"off" or an invalid origin forwards nothing', async () => {
    expect((await setup({ GHOST_API_ORIGIN: 'off' })('/api/v1/ghost/pow')).status).toBe(404);
    expect((await setup({ GHOST_API_ORIGIN: 'http://x' })('/api/v1/ghost/pow')).status).toBe(404);
    expect(seen).toHaveLength(0);
  });
});
