/**
 * Checks a built ghost site (dist/) against the rules of ADR 0135 and the Worker's CSP:
 * - no inline <script> (every script has src; the only exception is a JSON-LD data block, which is
 *   not executed, and must parse as schema.org JSON), no <style> element, no style="" attribute
 *   and no on*="" handler (all blocked by `script-src 'self'; style-src 'self'`);
 * - SEO (`seo: true`, as postbuild runs it): every page but 404 has a canonical, a meta
 *   description, og:title / og:description and (unless noindex) hreflang alternates with
 *   x-default; plus scripts/check-seo.mjs (social cards, duplicate titles / descriptions,
 *   hreflang reciprocity, JSON-LD against schema.org types, 404 noindex, orphans, 25 MiB files);
 * - no request to another origin: src / srcset / <link href> and CSS url() are same-origin or data:
 *   (links in <a href> may point anywhere: they are navigation, not requests);
 * - every page has <html lang dir>, a <title>, and `noindex` unless built with PUBLIC_LAUNCH=true
 *   (after launch only an intentional `noindex, follow`, e.g. an EN-fallback guide page);
 * - every code / LPA string is LTR;
 * - every link to /download/… points at a file in dist, and every APK is at most 25 MiB (Workers
 *   static asset limit per file); latest.json names an APK that exists with its size;
 * - files for AI assistants (scripts/markdown.mjs, src/lib/llms.ts): every
 *   `<link rel="alternate" type="text/markdown">` names a .md file in dist; with `seo`: llms.txt, facts.json and
 *   openapi.json exist (JSON that parses); llms-full.txt has no unfilled page marker and is at
 *   most 2 MB.
 * Returns a list of problems (empty = OK).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { checkSeo } from './check-seo.mjs';

const MAX_ASSET_BYTES = 25 * 1024 * 1024;

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const external = (u) => /^(?:https?:)?\/\//i.test(u.trim());

export function checkDist(dir, { launched = false, seo = false } = {}) {
  const problems = [];
  const files = walk(dir);
  for (const file of files.filter((f) => f.endsWith('.html'))) {
    const rel = relative(dir, file);
    const html = readFileSync(file, 'utf8');
    const bad = (msg) => problems.push(`${rel}: ${msg}`);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\btype="application\/ld\+json"/.test(m[1])) {
        try {
          const ld = JSON.parse(m[2]);
          if (ld['@context'] !== 'https://schema.org') bad('JSON-LD without schema.org @context');
        } catch {
          bad('JSON-LD does not parse');
        }
      } else if (!/\bsrc=/.test(m[1])) bad('inline <script>');
    }
    if (seo && !rel.endsWith('404.html')) {
      if (!/<link rel="canonical" href="https:\/\/ghostbee\.io[^"]*"/.test(html))
        bad('missing canonical');
      if (!/<meta name="description" content="[^"]+"/.test(html)) bad('missing meta description');
      if (!/<meta property="og:title" content="[^"]+"/.test(html)) bad('missing og:title');
      if (!/<meta property="og:description" content="[^"]+"/.test(html))
        bad('missing og:description');
      if (
        !/<link rel="alternate" hreflang="x-default"/.test(html) &&
        !/<meta name="robots" content="noindex, follow"/.test(html)
      )
        bad('missing hreflang x-default');
    }
    if (/<style\b/i.test(html)) bad('<style> element');
    if (/\sstyle=["']/i.test(html)) bad('style="" attribute');
    if (/\son[a-z]+=["']/i.test(html)) bad('inline event handler');
    for (const m of html.matchAll(
      /<(?:img|script|source|iframe|video|audio)\b[^>]*?\s(?:src|srcset)=["']([^"']+)["']/gi,
    )) {
      for (const part of m[1].split(','))
        if (external(part)) bad(`external resource ${part.trim()}`);
    }
    for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
      const rel2 = /\srel=["']([^"']+)["']/i.exec(m[1])?.[1] ?? '';
      const href = /\shref=["']([^"']+)["']/i.exec(m[1])?.[1] ?? '';
      if (
        /stylesheet|preload|icon|manifest|modulepreload|apple-touch-icon/.test(rel2) &&
        external(href)
      )
        bad(`external <link rel=${rel2}> ${href}`);
    }
    if (!/<html lang="[a-z-]+" dir="(?:ltr|rtl)"/.test(html)) bad('missing <html lang dir>');
    if (!/<title>[^<]+<\/title>/.test(html)) bad('missing <title>');
    const noindex = /<meta name="robots" content="noindex/.test(html);
    // After launch only pages that opt out on purpose (Base `noindex`: "noindex, follow", e.g. a
    // guide shown in English inside another locale) may be noindex.
    const optOut = /<meta name="robots" content="noindex, follow"/.test(html);
    if (!launched && !noindex) bad('missing meta robots noindex before launch');
    if (launched && noindex && !optOut) bad('noindex after launch');
    for (const m of html.matchAll(/<code\b([^>]*)>/gi)) {
      if (/\bid=/.test(m[1]) && !/dir="ltr"/.test(m[1])) bad('terminal code without dir="ltr"');
    }
    const md = /<link rel="alternate" type="text\/markdown" href="([^"]+)"/.exec(html)?.[1];
    if (md && !existsSync(join(dir, md))) bad(`Markdown alternate ${md} missing`);
    for (const m of html.matchAll(/<a\b[^>]*?\shref="(\/download\/[^"#?]+)"/gi)) {
      if (!existsSync(join(dir, m[1]))) bad(`link to missing ${m[1]}`);
    }
  }
  for (const file of files.filter((f) => f.endsWith('.css'))) {
    const css = readFileSync(file, 'utf8');
    for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      if (external(m[1])) problems.push(`${relative(dir, file)}: external url(${m[1]})`);
    }
    if (/@import\s+["']?(?:https?:)?\/\//.test(css))
      problems.push(`${relative(dir, file)}: external @import`);
  }
  for (const file of files.filter((f) => f.endsWith('.apk'))) {
    if (statSync(file).size > MAX_ASSET_BYTES)
      problems.push(`${relative(dir, file)}: over 25 MiB (Workers static asset limit)`);
  }
  // After launch: a sitemap index whose per-locale sitemaps list only pages that exist.
  const index = join(dir, 'sitemap.xml');
  if (launched && !existsSync(index)) problems.push('sitemap.xml missing after launch');
  if (existsSync(index)) {
    for (const m of readFileSync(index, 'utf8').matchAll(
      /<loc>https:\/\/ghostbee\.io\/([^<]+)<\/loc>/g,
    )) {
      const f = join(dir, m[1]);
      if (!existsSync(f)) {
        problems.push(`sitemap.xml: ${m[1]} missing`);
        continue;
      }
      for (const u of readFileSync(f, 'utf8').matchAll(
        /<loc>https:\/\/ghostbee\.io([^<]*)<\/loc>/g,
      )) {
        const p = u[1] || '/index';
        if (!existsSync(join(dir, `${p}.html`)))
          problems.push(`${m[1]}: no page for ${u[1] || '/'}`);
      }
    }
  }
  for (const f of seo ? ['llms.txt', 'llms-full.txt', 'facts.json', 'openapi.json'] : []) {
    const p = join(dir, f);
    if (!existsSync(p)) {
      problems.push(`${f} missing`);
      continue;
    }
    const text = readFileSync(p, 'utf8');
    if (f.endsWith('.json')) {
      try {
        JSON.parse(text);
      } catch {
        problems.push(`${f} does not parse`);
      }
    }
    if (f === 'llms-full.txt') {
      if (/<!-- ghost:page /.test(text)) problems.push('llms-full.txt: unfilled page marker');
      if (statSync(p).size > 2 * 1024 * 1024) problems.push('llms-full.txt: over 2 MB');
    }
  }
  if (seo) problems.push(...checkSeo(dir, { launched }));
  const latest = join(dir, 'download/latest.json');
  if (existsSync(latest)) {
    const j = JSON.parse(readFileSync(latest, 'utf8'));
    const apk = join(dir, new URL(j.url).pathname);
    if (!existsSync(apk)) problems.push(`download/latest.json: ${j.url} is not in dist`);
    else if (statSync(apk).size !== j.size)
      problems.push(`download/latest.json: size ${j.size} does not match ${relative(dir, apk)}`);
  }
  return problems;
}
