/** /openapi.json: OpenAPI 3.1 of the public, read-only Ghost API (GET /v1/ghost/plans only). */
import { openApi } from '../lib/llms';

export const GET = () =>
  new Response(`${JSON.stringify(openApi(), null, 2)}\n`, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
