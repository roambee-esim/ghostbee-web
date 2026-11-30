/**
 * zip.js inflate worker for fastboot.js, served from this origin (CSP: no blob: workers). The
 * bytes are the vendored copy in packages/ghostbee-installer, identical to
 * https://grapheneos.org/js/fastboot/ffe7e270/vendor/z-worker-pako.js (sha256 pinned in UPSTREAM).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { APIRoute } from 'astro';

const require = createRequire(import.meta.url);
const file = require.resolve(
  '@ghostbee/ghostbee-installer/vendor/fastboot/ffe7e270/vendor/z-worker-pako.js',
);

export const GET: APIRoute = () =>
  new Response(readFileSync(file), {
    headers: { 'content-type': 'text/javascript; charset=utf-8' },
  });
