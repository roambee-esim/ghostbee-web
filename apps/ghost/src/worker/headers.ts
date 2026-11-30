/**
 * Response headers for ghostbee.io (ADR 0135). Pure functions, tested in test/headers.test.ts.
 *
 * The site has no inline script or style, no third-party request and no cookie, so the policy is
 * strict: everything comes from this origin (fonts and images included).
 */

import { INSTALLER_STATUS_PATH, installerHeaderOverrides } from './installer-headers';

/** The one public host; every other host the Worker answers on redirects here. */
export const CANONICAL_HOST = 'ghostbee.io';

export const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/**
 * Every powerful feature off but one; the site needs none of the others. Notes:
 * - `clipboard-write` is left at its default (same origin) for the Copy buttons;
 * - `fullscreen=(self)`: the install visualizer (/install/visual) plays fullscreen after a click
 *   on its Start button (same origin only, never for frames);
 * - if the site ever gets passkey sign-in (phase 2+), `publickey-credentials-*` must become `(self)`.
 */
export const PERMISSIONS_POLICY = [
  'accelerometer',
  'autoplay',
  'bluetooth',
  'browsing-topics',
  'camera',
  'clipboard-read',
  'display-capture',
  'encrypted-media',
  'gamepad',
  'geolocation',
  'gyroscope',
  'hid',
  'idle-detection',
  'interest-cohort',
  'local-fonts',
  'magnetometer',
  'microphone',
  'midi',
  'payment',
  'picture-in-picture',
  'publickey-credentials-create',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'storage-access',
  'usb',
  'web-share',
  'xr-spatial-tracking',
]
  .map((f) => `${f}=()`)
  .concat('fullscreen=(self)')
  .join(', ');

/**
 * The App Kit page (`/apps`, `/<locale>/apps`) talks to the phone over WebUSB on its USB install
 * path and keeps the screen on while it installs (src/components/appkit/), so there `usb` and
 * `screen-wake-lock` are allowed for this origin only (`fullscreen` is same-origin everywhere).
 */
export const isAppKitPage = (path: string): boolean => /^\/(?:[a-z]{2}\/)?apps$/.test(path);
// A function, not a constant: ./installer-headers imports this module (import cycle).
export const appKitPermissionsPolicy = (): string =>
  PERMISSIONS_POLICY.replace('usb=()', 'usb=(self)')
    .replace('screen-wake-lock=()', 'screen-wake-lock=(self)')
    .replace('fullscreen=()', 'fullscreen=(self)');

/** The site is open to search engines only once PUBLIC_LAUNCH is exactly "true". */
export const isLaunched = (v: string | undefined): boolean => v === 'true';

export function securityHeaders(launched: boolean, path = ''): Record<string, string> {
  const h: Record<string, string> = {
    'content-security-policy': CSP,
    'referrer-policy': 'no-referrer',
    'permissions-policy': isAppKitPage(path) ? appKitPermissionsPolicy() : PERMISSIONS_POLICY,
    'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'x-dns-prefetch-control': 'off',
  };
  // GhostBee Pixel installer page: connect-src releases.grapheneos.org, usb + wake lock (self).
  Object.assign(h, installerHeaderOverrides(path));
  if (!launched) h['x-robots-tag'] = 'noindex, nofollow';
  return h;
}

/**
 * Search and AI-assistant crawlers named explicitly, the same list as roambee.io
 * (apps/web/src/lib/robots.ts): ChatGPT search, Perplexity, Copilot / Bing, Gemini, Claude,
 * DuckAssist and others fetch public pages only when allowed, and a crawler that finds a group
 * with its own name ignores `User-agent: *`, so every group repeats the same rules. Training
 * crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot …) are allowed too, for AI visibility.
 */
export const AI_CRAWLERS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Google-Extended',
  'Googlebot',
  'Bingbot',
  'Applebot',
  'Applebot-Extended',
  'DuckAssistBot',
  'MistralAI-User',
  'meta-externalagent',
  'CCBot',
] as const;

/** /api/ is the app's JSON proxy and /api-apk/ the App Kit's APK proxy: nothing for an index. */
export const ROBOTS_DISALLOW = ['/api/', '/api-apk/'] as const;

export function robotsTxt(launched: boolean, origin = 'https://ghostbee.io'): string {
  if (!launched) return 'User-agent: *\nDisallow: /\n';
  const rules = ['Allow: /', ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`)].join('\n');
  return `${[...AI_CRAWLERS.map((ua) => `User-agent: ${ua}`), 'User-agent: *'].join('\n')}
${rules}

# Plain-text summary for AI assistants: ${origin}/llms.txt (full text: ${origin}/llms-full.txt, facts: ${origin}/facts.json, public API: ${origin}/openapi.json)
Sitemap: ${origin}/sitemap.xml
`;
}

/** Files for AI assistants and agents (src/lib/llms.ts, scripts/markdown.mjs). */
const AGENT_FILES: Record<string, string> = {
  '/llms.txt': 'text/plain; charset=utf-8',
  '/llms-full.txt': 'text/plain; charset=utf-8',
  '/facts.json': 'application/json; charset=utf-8',
  '/openapi.json': 'application/json; charset=utf-8',
};

/** The HTML page a Markdown alternate belongs to: `/index.md` → `/`, `/de/guide/esim.md` → `/de/guide/esim`. */
export const mdPage = (path: string): string =>
  path === '/index.md' ? '/' : path.replace(/\.md$/, '');

/**
 * Extra headers for the agent files on a successful response: the exact content type with a
 * charset (`.md` → text/markdown), readable from any origin (public text, no cookies), and for a
 * Markdown alternate a canonical Link to its HTML page, so a search index keeps the page, not the
 * copy. Empty for every other path.
 */
export function agentHeaders(
  path: string,
  status: number,
  origin = 'https://ghostbee.io',
): Record<string, string> {
  if (status >= 300) return {};
  const any = { 'access-control-allow-origin': '*' };
  if (/^\/[\w./-]*\.md$/.test(path) && !path.includes('..')) {
    const page = mdPage(path);
    return {
      'content-type': 'text/markdown; charset=utf-8',
      link: `<${origin}${page === '/' ? '' : page}>; rel="canonical"`,
      ...any,
    };
  }
  const type = AGENT_FILES[path];
  return type ? { 'content-type': type, ...any } : {};
}

/**
 * - a versioned APK (`/download/ghostbee-0.1.0.apk`) never changes: one year, immutable;
 * - the latest alias (`/download/ghostbee.apk`) and `/download/latest.json` move with each
 *   release: 5 minutes, so Obtainium and browsers see a new version soon.
 */
export function cacheControl(path: string, type: string, status: number): string {
  if (status >= 400) return 'no-store';
  if (path === INSTALLER_STATUS_PATH) return 'no-cache';
  if (/^\/download\/ghostbee-[^/]+\.apk$/.test(path)) return 'public, max-age=31536000, immutable';
  if (path === '/download/ghostbee.apk' || path === '/download/latest.json')
    return 'public, max-age=300';
  if (path.startsWith('/_assets/')) return 'public, max-age=31536000, immutable';
  if (path.startsWith('/fonts/')) return 'public, max-age=31536000, immutable';
  if (type.includes('text/html')) return 'public, max-age=0, must-revalidate';
  return 'public, max-age=3600';
}
