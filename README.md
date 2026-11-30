# ghostbee.io: site and Pixel installer

The source of [ghostbee.io](https://ghostbee.io): GhostBee, eSIM data plans for GrapheneOS,
with the GrapheneOS guide library, the App Kit and the open-source **GhostBee Pixel installer**
(WebUSB).

> GhostBee is an independent product of T&T 2026 Ltd (trading as GhostBee and Roambee). It is
> **not affiliated with, endorsed by or sponsored by the GrapheneOS project**. GrapheneOS is a
> trademark of its owner. For installing GrapheneOS we recommend the **official** web installer
> at <https://grapheneos.org/install/web>: with it you only trust GrapheneOS; with ours you also
> trust us.

## What is in here

| Path | What |
|---|---|
| `apps/ghost` | The site: Astro, static output, 10 languages (`src/pages`, `src/components`), the build scripts (`scripts/`) and the Cloudflare Worker that serves it (`src/worker`). |
| `apps/ghost/src/worker` | Static assets with a strict CSP and security headers, no cookies, no logs; the Ghost API proxy (`api.ts`); the App Kit's APK proxy for allowlisted official APK URLs (`apk-proxy.ts`). |
| `packages/ghostbee-installer` | The installer engine: official GrapheneOS factory images over WebUSB, SSHSIG-verified in the browser, with a kill switch. Its own [README](packages/ghostbee-installer/README.md) has the threat model. |
| `packages/i18n` | Locale registry and the site's translations (`ghost`, `ghostApps`, `ghostGuides`, `ghostApp`). |
| `packages/icons`, `packages/shared`, `packages/catalog` | UI icons and coin marks; payment marks; price formatting. |
| `scripts/denylist.mjs` | Fails CI on secrets, internal identifiers and personal data. |

The Android app is in [ghostbee-android](https://github.com/roambee-esim/ghostbee-android).

## Privacy, as built

- No cookies, no analytics, no tracking pixels, no third-party requests from pages; fonts and
  icons are self-hosted. The Worker sends `script-src 'self'; style-src 'self'` and checks every
  build for inline scripts and styles (`scripts/check-dist.mjs`).
- Worker observability is off: no request logs with IP addresses or user agents.
- `/api/v1/ghost/*` is forwarded as a **new** request with an allowlist of headers: no
  `CF-Connecting-IP`, `X-Forwarded-For`, user agent, language, referrer, origin, cookies or
  country (`src/worker/api.ts`, `test/api-proxy.test.ts`). A per-IP rate limit exists only in the
  limiter's memory.
- The installer downloads straight from `releases.grapheneos.org` (no mirror, no proxy) and keeps
  nothing in persistent browser storage.

What the API, the mobile network, the eSIM supplier and the blockchain still see:
<https://ghostbee.io/guide/privacy>.

## Build and test

Requirements: Node 22.12+ (CI uses 24) and pnpm 12 (`corepack enable`).

```sh
pnpm install
pnpm verify        # deny-list check, typecheck, tests, site build (dist in apps/ghost/dist)
pnpm --filter @ghostbee/ghost preview   # the built site + Worker on http://localhost:8795
```

Build-time environment (all optional):

| Variable | Effect |
|---|---|
| `PUBLIC_LAUNCH=true` | No `noindex`, writes the sitemaps. |
| `GHOSTBEE_APK_PATH=/path/app.apk` | Puts a signed APK on `/download` and fills the download page (else "coming soon"). |
| `GHOST_PLANS_URL`, `GHOST_PLANS=off` | Where the home page's prices come from (default: the public `https://ghostbee.io/api/v1/ghost/plans`); `off` shows "Soon". |
| `APPKIT_OFFLINE=1` | The App Kit uses the committed cache instead of looking up each app's current APK. |
| `GHOST_OG=off` | Skips rendering the social cards (quick local builds). |

## Self-hosting

The site is static plus one Worker, so it runs on any Cloudflare account without our services:

1. `cp apps/ghost/wrangler.example.jsonc apps/ghost/wrangler.jsonc` (gitignored) and set
   `name`, your `account_id` and `routes`.
2. Vars: `SITE_HOST` (your canonical host; other hosts redirect to it), `PUBLIC_LAUNCH`, and
   `GHOST_API_ORIGIN`, the Ghost API the proxy forwards to. It defaults to the public
   `https://ghostbee.io/api`: your Worker then sends the same stripped request to ghostbee.io,
   which strips it again before our API sees it (the API sees your Worker, not your visitors).
   `GHOST_API_ORIGIN=off` disables the proxy.
3. `pnpm --filter @ghostbee/ghost build && npx wrangler deploy -c apps/ghost/wrangler.jsonc`.

ghostbee.io itself reaches the API over a service binding (`API` + a shared
`GHOST_PROXY_SECRET`) instead of `GHOST_API_ORIGIN`; that path is in the same `api.ts`.
Canonical links, hreflang, sitemaps and social cards use `site` in `apps/ghost/astro.config.mjs`
(`https://ghostbee.io`): change it for your own domain.

## Licence

MIT, see [LICENSE](LICENSE) (which lists the third-party material with its own licence: the
installer's vendored code, fonts, icons, third-party app logos). Copyright © 2026 T&T 2026 Ltd
(company no. 17490180, England and Wales). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).
Security: [SECURITY.md](SECURITY.md).
