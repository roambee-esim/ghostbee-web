#!/usr/bin/env node
/**
 * Crawls a built ghost site (dist/) and checks what a visitor or a crawler would trip over:
 *
 * - every internal link (`<a href>`, `<link rel=canonical|alternate>`, `<form action>`) resolves to
 *   a file in dist or a path the Worker serves itself (src/worker: /api/…, /api-apk/…,
 *   /robots.txt, /.well-known/assetlinks.json, /sitemap.xml);
 * - every `#anchor` (same page or `/path#id`) names an element id on the target page;
 * - canonical and hreflang URLs on ghostbee.io point at pages that exist;
 * - with `launched`: every sitemap `<loc>` and `xhtml:link` exists and every indexable page is in
 *   a sitemap;
 * - no leftover wording in the visible text of any page ("Roambee Ghost", "travel data",
 *   "x GrapheneOS", "anonymous" as a claim).
 *
 * Usage: node scripts/check-links.mjs [dist] [--launched]   (exit 1 on problems)
 * Tested in test/links.test.ts (on the shared launch build).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://ghostbee.io';

/** Paths the Worker answers without a file in dist (src/worker/index.ts). */
const WORKER_PATHS = [
  /^\/api(?:\/|$)/,
  /^\/api-apk\//,
  /^\/robots\.txt$/,
  /^\/\.well-known\/assetlinks\.json$/,
];

/** Wording that must never be on a page (old name, old positioning, overclaims). */
export const LEFTOVERS = [
  /Roambee Ghost/i,
  /travel data/i,
  /\bx GrapheneOS\b/,
  // "anonymous" as a promise; "not anonymous", the FAQ question "Is GhostBee anonymous?", the
  // English word as a gloss in a translation "(anonymous)" and "anonymity" are fine.
  /(?<!\(|not |never |isn't |is not |aren't |are not |n't fully |not fully )\banonymous\b(?!\s*[?？)])/i,
];

const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );

const unesc = (s) =>
  s.replace(
    /&(amp|lt|gt|quot|#39|apos|#x27);/g,
    (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", '#x27': "'" })[e],
  );

/** dist-relative file for a site path, or null. */
function fileFor(dist, path) {
  let p = decodeURIComponent(path);
  if (p === '/' || p === '') return 'index.html';
  p = p.replace(/^\//, '');
  for (const c of [p, `${p}.html`, `${p}/index.html`])
    if (existsSync(join(dist, c)) && statSync(join(dist, c)).isFile()) return c;
  return null;
}

/** Visible text of a page (no head, scripts, JSON data, tags). */
export function visibleText(html) {
  return unesc(
    html
      .replace(/<head>[\s\S]*?<\/head>/i, ' ')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ');
}

export function checkLinks(dist, { launched = false } = {}) {
  const problems = [];
  const files = walk(dist);
  const htmlFiles = files.filter((f) => f.endsWith('.html'));
  const ids = new Map();
  const idsOf = (rel) => {
    if (!ids.has(rel)) {
      const html = readFileSync(join(dist, rel), 'utf8');
      ids.set(rel, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => unesc(m[1]))));
    }
    return ids.get(rel);
  };
  const resolve = (from, raw, what) => {
    const href = unesc(raw.trim());
    if (!href || /^(?:mailto:|tel:|data:|javascript:|blob:)/i.test(href)) return;
    let url;
    try {
      url = new URL(href, `${SITE}/${from.replace(/(?:index)?\.html$/, '')}`);
    } catch {
      problems.push(`${from}: bad URL ${what} ${href}`);
      return;
    }
    if (url.origin !== SITE) return;
    const isSame = href.startsWith('#');
    let target = isSame ? from : null;
    if (!isSame) {
      if (WORKER_PATHS.some((r) => r.test(url.pathname))) return;
      if (url.pathname === '/sitemap.xml' && launched) return;
      target = fileFor(dist, url.pathname);
      if (!target) {
        problems.push(`${from}: ${what} ${href} → 404`);
        return;
      }
    }
    if (url.hash && url.hash.length > 1 && target.endsWith('.html')) {
      const id = decodeURIComponent(url.hash.slice(1));
      if (!idsOf(target).has(id))
        problems.push(`${from}: ${what} ${href} → no #${id} in ${target}`);
    }
  };

  for (const file of htmlFiles) {
    const rel = relative(dist, file);
    const html = readFileSync(file, 'utf8');
    for (const m of html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/gi)) resolve(rel, m[1], 'link');
    for (const m of html.matchAll(/<form\b[^>]*?\saction="([^"]*)"/gi)) resolve(rel, m[1], 'form');
    for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
      const r = /\srel="([^"]+)"/.exec(m[1])?.[1] ?? '';
      const h = /\shref="([^"]+)"/.exec(m[1])?.[1];
      if (h && /canonical|alternate/.test(r)) resolve(rel, h, `<link rel=${r}>`);
    }
    for (const m of html.matchAll(/\saria-(?:controls|labelledby|describedby)="([^"]+)"/g))
      for (const id of m[1].split(/\s+/))
        if (!idsOf(rel).has(id)) problems.push(`${rel}: aria reference to missing #${id}`);
    const text = visibleText(html);
    for (const re of LEFTOVERS) {
      const hit = re.exec(text);
      if (hit)
        problems.push(
          `${rel}: leftover "${hit[0]}" … ${text.slice(Math.max(0, hit.index - 50), hit.index + 60)}`,
        );
    }
  }

  if (launched) {
    const maps = files.filter((f) => /sitemap-[\w-]+\.xml$/.test(f));
    if (!existsSync(join(dist, 'sitemap.xml'))) problems.push('sitemap.xml missing');
    if (!maps.length) problems.push('no sitemap-<lang>.xml');
    const inMap = new Set();
    for (const f of maps) {
      const xml = readFileSync(f, 'utf8');
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const loc = unesc(m[1]);
        inMap.add(loc);
        const u = new URL(loc);
        if (u.origin !== SITE || !fileFor(dist, u.pathname))
          problems.push(`${relative(dist, f)}: <loc> ${loc} → 404`);
      }
      for (const m of xml.matchAll(/<xhtml:link [^>]*href="([^"]+)"/g)) {
        const u = new URL(unesc(m[1]));
        if (!fileFor(dist, u.pathname))
          problems.push(`${relative(dist, f)}: alternate ${u.href} → 404`);
      }
    }
    for (const m of readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(
      /<loc>([^<]+)<\/loc>/g,
    ))
      if (!existsSync(join(dist, new URL(m[1]).pathname)))
        problems.push(`sitemap.xml: ${m[1]} → 404`);
    for (const file of htmlFiles) {
      const rel = relative(dist, file);
      if (rel === '404.html') continue;
      const html = readFileSync(file, 'utf8');
      if (/<meta name="robots" content="[^"]*noindex/.test(html)) continue;
      const canon = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
      if (canon && unesc(canon).startsWith(SITE) && !inMap.has(unesc(canon)))
        problems.push(`${rel}: indexable page not in a sitemap (${canon})`);
    }
  }
  return [...new Set(problems)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dist =
    args.find((a) => !a.startsWith('--')) ??
    join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
  const problems = checkLinks(dist, { launched: args.includes('--launched') });
  if (problems.length) {
    console.error(
      `check-links: ${problems.length} problem(s)\n${problems.slice(0, 200).join('\n')}`,
    );
    process.exit(1);
  }
  console.log('check-links: OK');
}
