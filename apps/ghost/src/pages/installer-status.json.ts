/** `/installer-status.json`: the installer's kill switch, written at build time (src/lib/installer-status.ts). */
import type { APIRoute } from 'astro';
import { installerStatus } from '../lib/installer-status';

export const GET: APIRoute = async () =>
  new Response(`${JSON.stringify(await installerStatus(), null, 2)}\n`, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
