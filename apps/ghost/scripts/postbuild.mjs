#!/usr/bin/env node
/**
 * After `astro build`: copy the APK into dist/download when GHOSTBEE_APK_PATH is set
 * (scripts/release.mjs), write the Markdown alternate of every indexable page and fill
 * /llms-full.txt (scripts/markdown.mjs), write the sitemap index + per-locale sitemaps (only when
 * PUBLIC_LAUNCH=true; scripts/sitemap.mjs) and check the output (scripts/check-dist.mjs). Fails
 * the build on any problem.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDist } from './check-dist.mjs';
import { writeMarkdown } from './markdown.mjs';
import { publishApk } from './release.mjs';
import { writeSitemaps } from './sitemap.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.GHOST_OUT_DIR || join(root, 'dist');
const launched = process.env.PUBLIC_LAUNCH === 'true';
const SITE = 'https://ghostbee.io';

let release = null;
try {
  release = publishApk(dist);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const md = writeMarkdown(dist, { site: SITE });
if (md.problems.length) {
  console.error(`ghost postbuild: Markdown\n${md.problems.slice(0, 40).join('\n')}`);
  process.exit(1);
}

let sitemaps = [];
if (launched) sitemaps = writeSitemaps(dist, { site: SITE });

const problems = checkDist(dist, { launched, seo: true });
if (problems.length) {
  console.error(
    `ghost postbuild: ${problems.length} problem(s)\n${problems.slice(0, 40).join('\n')}`,
  );
  process.exit(1);
}
console.log(
  `ghost postbuild: OK (${md.pages} .md pages, llms-full.txt)${launched ? ` (+ ${sitemaps.join(', ')})` : ' (noindex, no sitemap)'}${
    release ? ` (+ download/${release.file}, ghostbee.apk, latest.json)` : ' (no APK)'
  }`,
);
