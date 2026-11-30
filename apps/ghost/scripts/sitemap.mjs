/**
 * Sitemaps for ghostbee.io, written by scripts/postbuild.mjs into dist/ only when the build has
 * PUBLIC_LAUNCH=true (the Worker's robots.txt names /sitemap.xml once launched):
 *
 *   sitemap.xml          a sitemap index of the per-locale files
 *   sitemap-<lang>.xml   every page of one locale, each with its hreflang alternates (+ x-default),
 *                        its <lastmod> and, for an image gallery (/wallpapers), its images
 *
 * The pages are read from the built HTML, so a new guide appears without touching this file:
 * each page's own <link rel="canonical"> is its <loc> and its <link rel="alternate" hreflang>
 * tags are the alternates (the head and the sitemap can never disagree). Pages without a canonical
 * on this site, with a canonical pointing elsewhere, or with meta robots noindex are left out.
 * <lastmod> is the page's own JSON-LD `dateModified` (facts checked / legal text updated), else
 * the build date; <image:image> entries are the `associatedMedia` of an ImageGallery page.
 * Tested in test/seo.test.ts.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const SITE = 'https://ghostbee.io';

const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );

const esc = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
  );
const unesc = (s) =>
  s.replace(
    /&(amp|lt|gt|quot|#39|apos);/g,
    (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e],
  );

/** `dateModified` of the page node and the images of an ImageGallery, from the head's JSON-LD. */
function fromLd(head) {
  const out = { modified: undefined, images: [] };
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(head);
  if (!m) return out;
  let ld;
  try {
    ld = JSON.parse(m[1]);
  } catch {
    return out;
  }
  const page = (ld['@graph'] ?? []).find((n) => String(n['@id'] ?? '').endsWith('#webpage'));
  if (!page) return out;
  if (/^\d{4}-\d{2}-\d{2}$/.test(page.dateModified ?? '')) out.modified = page.dateModified;
  if (page['@type'] === 'ImageGallery')
    out.images = (page.associatedMedia ?? [])
      .map((i) => i.contentUrl)
      .filter((u) => typeof u === 'string');
  return out;
}

/** Pages of a built site: `{ lang, loc, alternates: [{ hreflang, href }] }`, sorted by URL. */
export function collectPages(dist, site = SITE) {
  const pages = [];
  for (const f of walk(dist).filter((x) => x.endsWith('.html'))) {
    const rel = relative(dist, f);
    if (rel === '404.html') continue;
    const html = readFileSync(f, 'utf8');
    const head = html.slice(0, html.indexOf('</head>') + 1 || undefined);
    if (/<meta name="robots" content="[^"]*noindex/.test(head)) continue;
    const loc = /<link rel="canonical" href="([^"]+)"/.exec(head)?.[1];
    if (!loc || !unesc(loc).startsWith(site)) continue;
    const lang = /<html lang="([^"]+)"/.exec(html)?.[1] ?? 'en';
    const alternates = [
      ...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g),
    ].map((m) => ({ hreflang: m[1], href: unesc(m[2]) }));
    const { modified, images } = fromLd(head);
    pages.push({ lang, loc: unesc(loc), alternates, file: rel, modified, images });
  }
  return pages.sort((a, b) => a.loc.localeCompare(b.loc));
}

/** `{ 'sitemap.xml': index, 'sitemap-en.xml': …, … }` for the pages. */
export function buildSitemaps(pages, { site = SITE, lastmod } = {}) {
  const byLang = new Map();
  for (const p of pages) {
    if (!byLang.has(p.lang)) byLang.set(p.lang, []);
    byLang.get(p.lang).push(p);
  }
  const files = {};
  const langs = [...byLang.keys()].sort((a, b) =>
    a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b),
  );
  for (const lang of langs) {
    const urls = byLang.get(lang).map((p) => {
      const alts = p.alternates
        .map(
          (a) =>
            `    <xhtml:link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(a.href)}"/>`,
        )
        .join('\n');
      const mod = p.modified ?? lastmod;
      const imgs = (p.images ?? [])
        .slice(0, 1000)
        .map((u) => `    <image:image>\n      <image:loc>${esc(u)}</image:loc>\n    </image:image>`)
        .join('\n');
      return `  <url>\n    <loc>${esc(p.loc)}</loc>\n${mod ? `    <lastmod>${mod}</lastmod>\n` : ''}${alts ? `${alts}\n` : ''}${imgs ? `${imgs}\n` : ''}  </url>`;
    });
    files[`sitemap-${lang}.xml`] =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
      `${urls.join('\n')}\n</urlset>\n`;
  }
  const entries = langs.map(
    (l) =>
      `  <sitemap>\n    <loc>${site}/sitemap-${l}.xml</loc>\n${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ''}  </sitemap>`,
  );
  files['sitemap.xml'] =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `${entries.join('\n')}\n</sitemapindex>\n`;
  return files;
}

/** Writes the sitemaps into dist; returns the file names. */
export function writeSitemaps(dist, opts = {}) {
  // Pages without their own dateModified get the build date (SOURCE_DATE_EPOCH, else today).
  const lastmod =
    opts.lastmod ??
    new Date(
      process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now(),
    )
      .toISOString()
      .slice(0, 10);
  const files = buildSitemaps(collectPages(dist, opts.site), { ...opts, lastmod });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dist, name), body);
  return Object.keys(files);
}
