/**
 * /llms-full.txt: the llms.txt facts, the full price list and (filled in by scripts/markdown.mjs
 * after the build, one `<!-- ghost:page … -->` line per page) every English page as Markdown.
 */
import { llmsFullTxt } from '../lib/llms';

export const GET = () =>
  new Response(llmsFullTxt(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
