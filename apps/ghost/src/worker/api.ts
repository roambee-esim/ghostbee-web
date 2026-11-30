/**
 * Ghost API proxy (ADR 0135 amendment 2026-11-29): ghostbee.io/api/v1/ghost/* → the API
 * Worker's /v1/ghost/* over the `API` service binding, so the Ghost app and site never reach
 * api.roambee.io (whose request logs would hold IP addresses and user agents) and the API never
 * sees who is calling.
 *
 * - Only `/api/v1/ghost` and `/api/v1/ghost/...` are forwarded; anything else under /api is 404.
 * - A NEW request is built: method, path + query, body (≤ 64 KB) and an allowlist of headers.
 *   Never forwarded: CF-Connecting-IP, X-Forwarded-For, X-Real-IP, True-Client-IP, CF-IPCountry,
 *   CF-Ray, User-Agent, Accept-Language, Referer, Origin, Cookie, and no `cf` object.
 * - The API only serves Ghost routes that carry `X-Roambee-Ghost-Proxy: <GHOST_PROXY_SECRET>`
 *   (a Worker secret shared by the two Workers); direct calls to api.roambee.io/v1/ghost/* are 404.
 * - Per-IP abuse brake here, in memory only (RL_GHOST binding / isolate map); the IP is never
 *   stored, logged or forwarded.
 * - The response is rebuilt with an allowlist of headers (no Set-Cookie, no internal ids).
 */

export const GHOST_PROXY_HEADER = 'x-roambee-ghost-proxy';
/** Opaque per-client rate-limit key for the API (see ghostClientKey). */
export const GHOST_CLIENT_HEADER = 'x-roambee-ghost-client';
export const MAX_BODY_BYTES = 64 * 1024;
export const INTERNAL_ORIGIN = 'https://api.internal';
/**
 * Self-hosting (no `API` binding): the Ghost API this proxy forwards to, `GHOST_API_ORIGIN` from
 * the Worker env (https only; "off" = no proxy). The default is the public ghostbee.io proxy, which
 * strips the same headers again before the request reaches the API.
 */
export const DEFAULT_UPSTREAM = 'https://ghostbee.io/api';

/** Request headers the API may see. Everything else is dropped. */
export const FORWARD_HEADERS = ['authorization', 'content-type', 'accept', 'idempotency-key'];
/** App version header, forwarded only in this exact shape (e.g. `ghostbee-android/1.2.3`). */
const CLIENT_HEADER = 'x-roambee-client';
const CLIENT_RE = /^ghostbee-(android|web)\/\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** Response headers passed back to the caller. */
export const RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'etag',
  'retry-after',
  'idempotent-replayed',
];

/** PATCH: Nonstop auto-extend (`PATCH /ghost/orders/:id/auto-extend`). */
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']);

export interface ApiProxyEnv {
  API?: Fetcher;
  GHOST_PROXY_SECRET?: string;
  /** Upstream Ghost API base when there is no `API` binding (default DEFAULT_UPSTREAM). */
  GHOST_API_ORIGIN?: string;
  RL_GHOST?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const json = (status: number, code: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message: code.replace(/_/g, ' ') } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });

/** `/api/v1/ghost/...` → `/v1/ghost/...`; null for every other path. */
export function apiTarget(pathname: string): string | null {
  // URL parsing already resolved `.` / `..` segments (also %2e forms).
  const m = /^\/api(\/v1\/ghost(?:\/[A-Za-z0-9._~:@!$&'()*+,;=%-]*)*)$/.exec(pathname);
  if (!m) return null;
  const path = m[1]!;
  if (/%2f|%5c|\\/i.test(path)) return null; // no encoded separators
  return path;
}

const b64url = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/**
 * base64url(HMAC-SHA256(key = secret + UTC date, message = IP)): a stable per-client key for the
 * API's in-memory rate limits that rotates daily and cannot be turned back into the IP without
 * the secret. Never stored or logged (here or in the API).
 */
export async function ghostClientKey(
  secret: string,
  ip: string,
  now = Date.now(),
): Promise<string> {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${secret}${day}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip)));
}

/** The forwarded request headers (allowlist + the proxy secret + the opaque client key). */
export function forwardHeaders(src: Headers, secret: string, clientKey?: string): Headers {
  const out = new Headers();
  for (const k of FORWARD_HEADERS) {
    const v = src.get(k);
    if (v !== null && v.length <= 4096) out.set(k, v);
  }
  const client = src.get(CLIENT_HEADER);
  if (client && CLIENT_RE.test(client)) out.set(CLIENT_HEADER, client);
  out.set(GHOST_PROXY_HEADER, secret);
  if (clientKey) out.set(GHOST_CLIENT_HEADER, clientKey);
  return out;
}

const memory = new Map<string, { start: number; n: number }>();
const MEMORY_LIMIT = 120;

async function allowed(env: ApiProxyEnv, ip: string | null): Promise<boolean> {
  const key = ip ?? 'unknown';
  if (env.RL_GHOST) {
    try {
      return (await env.RL_GHOST.limit({ key })).success;
    } catch {
      return true; // fail open: the limiter must never take the site down
    }
  }
  const now = Date.now();
  const w = memory.get(key);
  if (!w || now - w.start >= 60_000) {
    if (memory.size > 5000) memory.clear();
    memory.set(key, { start: now, n: 1 });
    return true;
  }
  w.n++;
  return w.n <= MEMORY_LIMIT;
}

/** Reads at most MAX_BODY_BYTES (+1 to detect overflow) of the body. */
async function readBody(req: Request): Promise<ArrayBuffer | 'too_large' | null> {
  if (req.method === 'GET' || req.method === 'HEAD' || !req.body) return null;
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return 'too_large';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return 'too_large';
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

/** The upstream base from GHOST_API_ORIGIN (default DEFAULT_UPSTREAM), or null when off/invalid. */
export function upstreamBase(raw: string | undefined): string | null {
  const v = (raw ?? '').trim() || DEFAULT_UPSTREAM;
  if (v === 'off') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/**
 * Self-hosted mode: the same allowlisted request, sent with fetch() to the upstream Ghost API
 * (no proxy secret, no client key: those exist only between ghostbee.io and its API).
 */
async function proxyUpstream(
  request: Request,
  env: ApiProxyEnv,
  target: string,
  search: string,
): Promise<Response> {
  const base = upstreamBase(env.GHOST_API_ORIGIN);
  if (!base) return json(404, 'not_found');
  if (!METHODS.has(request.method))
    return json(405, 'method_not_allowed', { allow: 'GET, HEAD, POST, PATCH, DELETE' });
  const ip = request.headers.get('cf-connecting-ip');
  if (!(await allowed(env, ip))) return json(429, 'rate_limited', { 'retry-after': '60' });
  const body = await readBody(request);
  if (body === 'too_large') return json(413, 'payload_too_large');
  const headers = new Headers();
  for (const k of FORWARD_HEADERS) {
    const v = request.headers.get(k);
    if (v !== null && v.length <= 4096) headers.set(k, v);
  }
  const client = request.headers.get(CLIENT_HEADER);
  if (client && CLIENT_RE.test(client)) headers.set(CLIENT_HEADER, client);
  let res: Response;
  try {
    res = await fetch(`${base}${target}${search}`, {
      method: request.method,
      headers,
      ...(body ? { body } : {}),
      redirect: 'manual',
    });
  } catch {
    return json(502, 'upstream_unavailable');
  }
  const out = new Headers();
  for (const k of RESPONSE_HEADERS) {
    const v = res.headers.get(k);
    if (v !== null) out.set(k, v);
  }
  if (!out.has('cache-control')) out.set('cache-control', 'no-store');
  return new Response(request.method === 'HEAD' ? null : res.body, { status: res.status, headers: out });
}

export async function proxyApi(request: Request, env: ApiProxyEnv): Promise<Response> {
  const url = new URL(request.url);
  const target = apiTarget(url.pathname);
  if (!target) return json(404, 'not_found');
  if (!env.API) return proxyUpstream(request, env, target, url.search);
  if ((env.GHOST_PROXY_SECRET ?? '').length < 32) return json(404, 'not_found');
  if (!METHODS.has(request.method))
    return json(405, 'method_not_allowed', { allow: 'GET, HEAD, POST, PATCH, DELETE' });
  // The IP is read here for the in-memory brake only; it never leaves this function.
  const ip = request.headers.get('cf-connecting-ip');
  if (!(await allowed(env, ip))) return json(429, 'rate_limited', { 'retry-after': '60' });
  const body = await readBody(request);
  if (body === 'too_large') return json(413, 'payload_too_large');
  const fwd = new Request(`${INTERNAL_ORIGIN}${target}${url.search}`, {
    method: request.method,
    headers: forwardHeaders(
      request.headers,
      env.GHOST_PROXY_SECRET!,
      await ghostClientKey(env.GHOST_PROXY_SECRET!, ip ?? 'unknown'),
    ),
    ...(body ? { body } : {}),
    redirect: 'manual',
  });
  let res: Response;
  try {
    res = await env.API.fetch(fwd);
  } catch {
    return json(502, 'upstream_unavailable');
  }
  const headers = new Headers();
  for (const k of RESPONSE_HEADERS) {
    const v = res.headers.get(k);
    if (v !== null) headers.set(k, v);
  }
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
  return new Response(request.method === 'HEAD' ? null : res.body, {
    status: res.status,
    headers,
  });
}
