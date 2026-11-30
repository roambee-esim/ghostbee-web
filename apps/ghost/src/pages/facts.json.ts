/** /facts.json: structured GhostBee facts for agents (src/lib/llms.ts), linked from llms.txt. */
import { factsJson } from '../lib/llms';

export const GET = () =>
  new Response(`${JSON.stringify(factsJson(), null, 2)}\n`, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
