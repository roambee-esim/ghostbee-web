/**
 * App Kit APK proxy: GET ghostbee.io/api-apk/<package> → the ONE official APK URL the catalog
 * pinned for that package at build time (src/components/appkit/generated/allowlist.json, written
 * by scripts/appkit.mjs). Browsers can't read cross-origin APKs (no CORS on GitHub / signal.org),
 * so the App Kit's USB path fetches them here, then verifies the APK signature in the browser
 * against the pinned certificate before installing (src/components/appkit/apk-verify.ts).
 *
 * Not an open proxy:
 * - only packages in the allowlist; the client never sends a URL (any query string is ignored);
 * - the upstream URL is fixed; redirects are followed by hand (≤ 5 hops), https only, to the
 *   allowlisted URL's own host or the GitHub release CDNs (`redirectHosts`);
 * - GET / HEAD only; upstream must answer 200; a declared size over `maxBytes` (200 MB) is refused
 *   (413) and the stream is cut at `maxBytes` when the size is not declared or lies.
 *
 * Privacy: nothing from the visitor's request is forwarded (no IP, user agent, cookies, referer):
 * the upstream request is built from scratch. No logging, no cookies set. The visitor's IP is read
 * only for an in-memory brake (this isolate, 10 minutes) and never stored or sent anywhere.
 */
import allowlistData from '../components/appkit/generated/allowlist.json';

export const APK_PROXY_PREFIX = '/api-apk/';
export const APK_TYPE = 'application/vnd.android.package-archive';
const PKG = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+$/;
const MAX_HOPS = 5;
/** Per-IP brake (memory only): APK downloads per 10 minutes. */
export const BRAKE_LIMIT = 40;
const BRAKE_WINDOW = 10 * 60_000;

export interface ApkAllowlist {
  redirectHosts: readonly string[];
  apps: Readonly<Record<string, { url: string; maxBytes: number }>>;
}
export const ALLOWLIST: ApkAllowlist = allowlistData as ApkAllowlist;

export const isApkProxyPath = (p: string) => p.startsWith(APK_PROXY_PREFIX);

const json = (status: number, code: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });

const brake = new Map<string, { start: number; n: number }>();
function allowed(ip: string | null, now = Date.now()): boolean {
  const key = ip ?? 'unknown';
  const w = brake.get(key);
  if (!w || now - w.start >= BRAKE_WINDOW) {
    if (brake.size > 5000) brake.clear();
    brake.set(key, { start: now, n: 1 });
    return true;
  }
  w.n++;
  return w.n <= BRAKE_LIMIT;
}
/** Tests only. */
export const resetBrake = () => brake.clear();

/** A stream that errors once more than `max` bytes went through. */
export function capStream(max: number): TransformStream<Uint8Array, Uint8Array> {
  let seen = 0;
  return new TransformStream({
    transform(chunk, ctl) {
      seen += chunk.byteLength;
      if (seen > max) ctl.error(new Error('apk over the size cap'));
      else ctl.enqueue(chunk);
    },
  });
}

/** May a redirect from an allowlisted URL go to `to`? */
export function redirectAllowed(from: URL, to: URL, list: ApkAllowlist): boolean {
  if (to.protocol !== 'https:' || to.username || to.password || to.port) return false;
  return to.hostname === from.hostname || list.redirectHosts.includes(to.hostname);
}

export interface ApkProxyOptions {
  allowlist?: ApkAllowlist;
  fetcher?: (req: Request) => Promise<Response>;
}

export async function proxyApk(request: Request, opts: ApkProxyOptions = {}): Promise<Response> {
  const list = opts.allowlist ?? ALLOWLIST;
  const fetcher = opts.fetcher ?? ((r: Request) => fetch(r));
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return json(405, 'method_not_allowed', { allow: 'GET, HEAD' });
  const { pathname } = new URL(request.url);
  const pkg = decodeURIComponent(pathname.slice(APK_PROXY_PREFIX.length));
  const entry = PKG.test(pkg) ? list.apps[pkg] : undefined;
  if (!entry || !Object.hasOwn(list.apps, pkg)) return json(404, 'not_allowlisted');
  if (!allowed(request.headers.get('cf-connecting-ip')))
    return json(429, 'rate_limited', { 'retry-after': '600' });

  const first = new URL(entry.url);
  let url = first;
  let res: Response | null = null;
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      // Built from scratch: none of the visitor's headers go upstream.
      res = await fetcher(
        new Request(url.toString(), {
          method: request.method,
          redirect: 'manual',
          headers: {
            accept: `${APK_TYPE}, application/octet-stream, */*`,
            'user-agent': 'ghostbee-appkit/1',
          },
        }),
      );
      if (res.status < 300 || res.status > 399) break;
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!loc || hop === MAX_HOPS) return json(502, 'bad_redirect');
      const next = new URL(loc, url);
      if (!redirectAllowed(first, next, list)) return json(502, 'redirect_not_allowed');
      url = next;
    }
  } catch {
    return json(502, 'upstream_unavailable');
  }
  if (res?.status !== 200) {
    await res?.body?.cancel().catch(() => {});
    return json(502, 'upstream_status', { 'x-upstream-status': String(res?.status ?? 0) });
  }
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > entry.maxBytes) {
    await res.body?.cancel().catch(() => {});
    return json(413, 'apk_too_large');
  }
  const headers = new Headers({
    'content-type': APK_TYPE,
    'cache-control': 'no-store',
    'x-apk-source-host': first.hostname,
    'content-disposition': `attachment; filename="${pkg}.apk"`,
  });
  if (Number.isFinite(declared) && declared > 0) headers.set('content-length', String(declared));
  const body =
    request.method === 'HEAD' || !res.body ? null : res.body.pipeThrough(capStream(entry.maxBytes));
  return new Response(body, { status: 200, headers });
}
