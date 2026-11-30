/**
 * The guide library search index of one locale, built at build time: `/guide/index.json`,
 * `/de/guide/index.json`… (src/lib/library.ts `searchIndex`: slug, category, level, minutes, title,
 * summary, headings, keywords; no body text). Fetched by src/scripts/guide-search.ts on the first
 * focus of the hub's search box.
 */
import type { APIRoute } from 'astro';
import { type GhostLocale, localeParams } from '../../../lib/i18n';
import { searchIndex } from '../../../lib/library';

export const getStaticPaths = () => localeParams();

export const GET: APIRoute = ({ props }) =>
  new Response(JSON.stringify(searchIndex((props as { locale: GhostLocale }).locale)), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
