/**
 * ghostbee.io edge Worker (GhostBee, ADR 0135): static assets with strict headers, nothing else.
 *
 *  0. any host other than ghostbee.io (ghost.roambee.io, www.ghostbee.io) → 301 to
 *     https://ghostbee.io + the same path and query (308 for methods other than GET / HEAD, so an
 *     API call keeps its method and body)
 *  1. http:// → https:// (301)
 *  1a. /api-apk/<package> → the App Kit APK proxy (./apk-proxy.ts): the one allowlisted official
 *      APK URL per package, size-capped, nothing of the visitor's request forwarded
 *  1b. /api/* → the Ghost API proxy (./api.ts): /api/v1/ghost/* to the API Worker over the service
 *      binding with an allowlist of headers (no IP, user agent, country, cookies); the rest 404
 *  2. GET / HEAD only (the site has no forms that post here yet)
 *  3. /robots.txt from PUBLIC_LAUNCH (Disallow everything until launch); /.well-known/assetlinks.json
 *     from the build-time config in ./assetlinks.ts
 *  4. static assets (ASSETS binding) + security and cache headers, X-Robots-Tag noindex until launch;
 *     the files for AI assistants (/llms.txt, /llms-full.txt, /facts.json, /openapi.json, /<page>.md)
 *     get their exact content type, `Access-Control-Allow-Origin: *` and, for .md, a canonical Link;
 *     APKs under /download/ (./download.ts) also get the Android package type and an attachment
 *     file name with the version
 *
 * No cookies, no logging, no analytics, no geo: the Worker reads nothing from the request but the
 * URL and the method. Any Set-Cookie on an asset response is dropped.
 */
import { type ApiProxyEnv, proxyApi } from './api';
import { isApkProxyPath, proxyApk } from './apk-proxy';
import { ASSETLINKS_PATH, assetLinks } from './assetlinks';
import { apkResponse, isApkPath } from './download';
// CANONICAL_HOST lives in ./headers: workerd treats every named export of the main module as an
// entrypoint and refuses to start on a plain string export.
import {
  agentHeaders,
  CANONICAL_HOST,
  cacheControl,
  isLaunched,
  robotsTxt,
  securityHeaders,
} from './headers';

export interface Env extends ApiProxyEnv {
  ASSETS: Fetcher;
  /** "true" opens the site to search engines (robots, no X-Robots-Tag). */
  PUBLIC_LAUNCH?: string;
  /**
   * "off" skips http → https and the canonical-host redirect (local preview only: `wrangler dev`
   * presents requests as http://ghostbee.io/…). Unset in production.
   */
  HTTPS_REDIRECT?: string;
  /** Self-hosting: the canonical host (default ghostbee.io); other hosts 301 to it. */
  SITE_HOST?: string;
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

function withHeaders(res: Response, path: string, launched: boolean): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(securityHeaders(launched, path))) out.headers.set(k, v);
  // llms.txt, llms-full.txt, facts.json, openapi.json and the per-page .md alternates.
  for (const [k, v] of Object.entries(agentHeaders(path, out.status))) out.headers.set(k, v);
  out.headers.set(
    'cache-control',
    cacheControl(path, out.headers.get('content-type') ?? '', out.status),
  );
  out.headers.delete('set-cookie');
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const launched = isLaunched(env.PUBLIC_LAUNCH);
    const local = LOCAL.has(url.hostname) || env.HTTPS_REDIRECT === 'off';

    const canonical = env.SITE_HOST?.trim() || CANONICAL_HOST;
    if (url.hostname !== canonical && !local) {
      const to = `https://${canonical}${url.pathname}${url.search}`;
      const status = request.method === 'GET' || request.method === 'HEAD' ? 301 : 308;
      return withHeaders(Response.redirect(to, status), url.pathname, launched);
    }

    if (url.protocol === 'http:' && !local) {
      url.protocol = 'https:';
      return withHeaders(Response.redirect(url.toString(), 301), url.pathname, launched);
    }

    if (isApkProxyPath(url.pathname)) {
      // App Kit APK proxy (./apk-proxy.ts): allowlisted official URLs only, no cache, no cookies.
      const res = await proxyApk(request);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(securityHeaders(launched))) out.headers.set(k, v);
      out.headers.delete('set-cookie');
      return out;
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      // The API's own cache headers stay; the security headers are added.
      const res = await proxyApi(request, env);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(securityHeaders(launched))) out.headers.set(k, v);
      out.headers.delete('set-cookie');
      return out;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return withHeaders(
        new Response('Method not allowed\n', {
          status: 405,
          headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' },
        }),
        url.pathname,
        launched,
      );
    }

    if (url.pathname === '/robots.txt') {
      const body = robotsTxt(launched, `https://${url.host}`);
      return withHeaders(
        new Response(request.method === 'HEAD' ? null : body, {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
        url.pathname,
        launched,
      );
    }

    if (url.pathname === ASSETLINKS_PATH) {
      const body = `${JSON.stringify(assetLinks(), null, 2)}\n`;
      return withHeaders(
        new Response(request.method === 'HEAD' ? null : body, {
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
        url.pathname,
        launched,
      );
    }

    // No sitemap before launch, even if a build left one behind.
    if (url.pathname === '/sitemap.xml' && !launched) {
      return withHeaders(new Response('Not found\n', { status: 404 }), url.pathname, launched);
    }

    const res = await env.ASSETS.fetch(request);
    if (isApkPath(url.pathname)) {
      return withHeaders(
        await apkResponse(request, url.pathname, res, env.ASSETS),
        url.pathname,
        launched,
      );
    }
    return withHeaders(res, url.pathname, launched);
  },
} satisfies ExportedHandler<Env>;
