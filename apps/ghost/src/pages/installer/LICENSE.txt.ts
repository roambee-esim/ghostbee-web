/** `/installer/LICENSE.txt`: MIT licence of the installer engine with every upstream notice. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { APIRoute } from 'astro';

const require = createRequire(import.meta.url);
const file = require.resolve('@ghostbee/ghostbee-installer/LICENSE');

export const GET: APIRoute = () =>
  new Response(readFileSync(file), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
