/**
 * Markdown alternates for AI assistants (docs/runbooks/ghost.md, "AI discoverability"), written by
 * scripts/postbuild.mjs after `astro build`:
 *
 * - every built page whose head has `<link rel="alternate" type="text/markdown" href="/….md">`
 *   (src/layouts/Base.astro: every indexable page, in every locale) gets that file, converted from
 *   the page's own <main> (plus the legal lines of its footer). The page is rendered from the i18n
 *   catalogs at build time, so the Markdown is the same text in the same language, never a second
 *   copy that could drift; nothing is rendered at request time.
 * - /llms-full.txt (src/pages/llms-full.txt.ts) has one `<!-- ghost:page /….md -->` line per English
 *   page; each is replaced with that page's Markdown. A marker without a page fails the build.
 *
 * The converter is a small HTML → Markdown pass for this site's own markup (no dependency): it
 * keeps headings, paragraphs, lists, tables, definition lists, code panels, notes, FAQ details and
 * figures, and drops what a reader without JavaScript never sees or can't use (scripts, SVG,
 * buttons, form controls, `hidden`, `aria-hidden="true"`, navigation, `data-md="skip"` blocks).
 * Tested in test/llms.test.ts.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export const SITE = 'https://ghostbee.io';
export const MD_LINK = /<link rel="alternate" type="text\/markdown" href="([^"]+)"/;
export const PAGE_MARKER = /<!-- ghost:page (\/[^\s]*\.md) -->/g;

const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );

/* ---- HTML → tree --------------------------------------------------------------------------- */

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const SKIP_TAGS = new Set([
  'script',
  'style',
  'template',
  'svg',
  'button',
  'input',
  'select',
  'option',
  'textarea',
  'form',
  'noscript',
  'dialog',
  'canvas',
  'video',
  'audio',
  'iframe',
  'picture',
  'nav',
  'head',
]);
const SKIP_CLASSES = ['libtoc', 'skip'];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1),
      );
    return ENT[e.toLowerCase()] ?? m;
  });

const TAG =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attrs(s) {
  const out = {};
  for (const m of s.matchAll(ATTR)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

/** A minimal DOM: `{ tag, attrs, children }` and text nodes `{ text }`. */
export function parse(html) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  let at = 0;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    const top = stack[stack.length - 1];
    if (m.index > at) top.children.push({ text: decode(html.slice(at, m.index)) });
    at = TAG.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const i = stack.findLastIndex((n) => n.tag === tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const node = { tag, attrs: attrs(m[3] ?? ''), children: [] };
    top.children.push(node);
    if (RAW.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, at);
      const stop = end < 0 ? html.length : end;
      node.children.push({ text: html.slice(at, stop) });
      at = stop;
      TAG.lastIndex = stop;
      continue;
    }
    if (!VOID.has(tag) && !m[4]) stack.push(node);
  }
  if (at < html.length) stack[stack.length - 1].children.push({ text: decode(html.slice(at)) });
  return root;
}

const cls = (n) => (n.attrs?.class ?? '').split(/\s+/).filter(Boolean);
const hasCls = (n, c) => cls(n).includes(c);

function find(n, pred) {
  if (pred(n)) return n;
  for (const c of n.children ?? []) {
    const r = c.tag && find(c, pred);
    if (r) return r;
  }
  return null;
}
function findAll(n, pred, out = []) {
  for (const c of n.children ?? []) {
    if (!c.tag) continue;
    if (pred(c)) out.push(c);
    else findAll(c, pred, out);
  }
  return out;
}

const skipped = (n) =>
  SKIP_TAGS.has(n.tag) ||
  'hidden' in n.attrs ||
  n.attrs['aria-hidden'] === 'true' ||
  n.attrs['data-md'] === 'skip' ||
  SKIP_CLASSES.some((c) => hasCls(n, c));

/* ---- tree → Markdown ----------------------------------------------------------------------- */

const BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'ul',
  '#root',
]);

const ISOLATES = /[⁦-⁩­​]/g;
const squash = (s) => s.replace(ISOLATES, '').replace(/[ \t\r\n\f]+/g, ' ');

export function absUrl(href, base) {
  if (!href) return '';
  if (/^(mailto:|tel:)/i.test(href)) return href;
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

function textOf(n) {
  if (!n.tag) return n.text;
  if (skipped(n)) return '';
  return (n.children ?? []).map(textOf).join('');
}

function inline(n, ctx) {
  if (!n.tag) return squash(n.text).replace(/\*/g, '\\*');
  if (skipped(n)) return '';
  const inner = () => (n.children ?? []).map((c) => inline(c, ctx)).join('');
  switch (n.tag) {
    case 'br':
      return '  \n';
    case 'strong':
    case 'b': {
      const s = inner();
      return s.trim() ? `**${s.trim()}**${/\s$/.test(s) ? ' ' : ''}` : s;
    }
    case 'em':
    case 'i': {
      const s = inner();
      return s.trim() ? `_${s.trim()}_${/\s$/.test(s) ? ' ' : ''}` : s;
    }
    case 'code':
    case 'kbd': {
      const s = squash(textOf(n)).trim();
      if (!s) return '';
      const tick = s.includes('`') ? '``' : '`';
      return `${tick}${s}${tick}`;
    }
    case 'sup':
      if (hasCls(n, 'srcref')) return squash(textOf(n)).trim();
      return inner();
    case 'img': {
      const alt = squash(n.attrs.alt ?? '').trim();
      return alt ? `![${alt}](${absUrl(n.attrs.src, ctx.url)})` : '';
    }
    case 'a': {
      const s = inner().trim();
      const href = n.attrs.href ?? '';
      if (!s) return '';
      if (!href || /^javascript:/i.test(href)) return s;
      const u = absUrl(href, ctx.url);
      if (u.startsWith('mailto:') && s === u.slice(7)) return `<${s}>`;
      // Link text is kept as is: escaping brackets would break an image inside a link.
      return `[${s}](${u})`;
    }
    case 'span':
      if (hasCls(n, 'chip')) {
        const s = squash(textOf(n)).trim();
        return s ? ` (${s}) ` : '';
      }
      return inner();
    default:
      return BLOCK.has(n.tag) ? ` ${blocks(n.children, ctx).join(' ')} ` : inner();
  }
}

const tidy = (s) =>
  s
    .replace(/[ \t]+\n/g, (m) => (m.startsWith('  ') ? '  \n' : '\n'))
    .replace(/ {2,}(?!\n)/g, ' ')
    .replace(/\(\s+/g, '(')
    .trim();

const indent = (s, pad) => s.replace(/\n(?!\n)/g, `\n${pad}`);

function listOf(n, ctx) {
  const ordered = n.tag === 'ol';
  let i = Number(n.attrs.start ?? 1) || 1;
  const items = [];
  for (const li of n.children ?? []) {
    if (!li.tag || li.tag !== 'li' || skipped(li)) continue;
    const body = blocks(li.children, ctx).join('\n\n');
    if (!body) continue;
    const mark = ordered ? `${i++}. ` : '- ';
    items.push(`${mark}${indent(body, ' '.repeat(mark.length))}`);
  }
  return items.join('\n');
}

const cellText = (c, ctx) =>
  tidy(blocks(c.children, ctx).join(' ')).replace(/\n+/g, ' ').replace(/\|/g, '\\|') || ' ';

function tableOf(n, ctx) {
  const rows = findAll(n, (x) => x.tag === 'tr').filter((r) => !skipped(r));
  const grid = rows
    .map((r) => (r.children ?? []).filter((c) => (c.tag === 'th' || c.tag === 'td') && !skipped(c)))
    .filter((r) => r.length)
    .map((r) => r.map((c) => cellText(c, ctx)));
  if (!grid.length) return '';
  const w = Math.max(...grid.map((r) => r.length));
  const pad = (r) => [...r, ...Array(w - r.length).fill(' ')];
  const [head, ...body] = grid;
  return [pad(head), Array(w).fill('---'), ...body.map(pad)]
    .map((r) => `| ${r.join(' | ')} |`)
    .join('\n');
}

function dlOf(n, ctx) {
  const parts = findAll(n, (x) => x.tag === 'dt' || x.tag === 'dd').filter((x) => !skipped(x));
  const out = [];
  for (const p of parts) {
    const s = tidy(blocks(p.children, ctx).join(' ')).replace(/\n+/g, ' ');
    if (!s) continue;
    if (p.tag === 'dt') out.push(`- **${s}**`);
    else if (
      out.length &&
      out[out.length - 1].startsWith('- **') &&
      !out[out.length - 1].includes('**: ')
    )
      out[out.length - 1] += `: ${s}`;
    else out.push(`  ${s}`);
  }
  return out.join('\n');
}

const fence = (code, lang = '') => {
  const ticks = code.includes('```') ? '````' : '```';
  return `${ticks}${lang}\n${code.replace(/\n+$/, '')}\n${ticks}`;
};

function termOf(n, ctx) {
  const label = find(n, (x) => x.tag === 'p' && hasCls(x, 'term__label'));
  const codes = findAll(n, (x) => x.tag === 'code' || x.tag === 'pre').filter((x) => !skipped(x));
  const out = [];
  if (label) out.push(tidy(inline(label, ctx)));
  for (const c of codes) out.push(fence(textOf(c).replace(ISOLATES, '').trim()));
  return out.filter(Boolean).join('\n\n');
}

function calloutOf(n, ctx) {
  const chip = find(n, (x) => x.tag === 'span' && hasCls(x, 'chip'));
  const label = chip ? squash(textOf(chip)).trim() : '';
  const kids = (n.children ?? []).filter((c) => c !== chip);
  const bs = blocks(kids, ctx);
  if (!bs.length) return '';
  if (label) bs[0] = `**${label}:** ${bs[0]}`;
  return bs.map((b) => b.replace(/^/gm, '> ')).join('\n>\n');
}

function figureOf(n, ctx) {
  const img = find(n, (x) => x.tag === 'img');
  const cap = find(n, (x) => x.tag === 'figcaption');
  const caption = cap ? tidy(inline(cap, ctx)) : '';
  const alt = squash(img?.attrs.alt ?? '').trim() || caption;
  const out = [];
  if (img && alt && !skipped(img)) out.push(`![${alt}](${absUrl(img.attrs.src, ctx.url)})`);
  if (caption && caption !== alt) out.push(`_${caption}_`);
  const rest = (n.children ?? []).filter(
    (c) => c.tag && c !== cap && !find(c, (x) => x === img) && !skipped(c),
  );
  out.push(...blocks(rest, ctx));
  return out.join('\n\n');
}

/** Markdown blocks of a list of nodes. */
export function blocks(nodes, ctx) {
  const out = [];
  let buf = '';
  const flush = () => {
    const s = tidy(buf);
    if (s) out.push(s);
    buf = '';
  };
  for (const n of nodes ?? []) {
    if (!n.tag || !BLOCK.has(n.tag)) {
      buf += inline(n, ctx);
      continue;
    }
    if (skipped(n)) continue;
    flush();
    let b = '';
    if (/^h[1-6]$/.test(n.tag)) {
      const s = tidy(inline({ ...n, tag: 'span' }, ctx)).replace(/\n+/g, ' ');
      b = s ? `${'#'.repeat(Number(n.tag[1]))} ${s}` : '';
    } else if (n.tag === 'p' || n.tag === 'figcaption' || n.tag === 'dt') {
      b = tidy(inline({ ...n, tag: 'span' }, ctx));
    } else if (n.tag === 'ul' || n.tag === 'ol') b = listOf(n, ctx);
    else if (n.tag === 'table') b = tableOf(n, ctx);
    else if (n.tag === 'dl') b = dlOf(n, ctx);
    else if (n.tag === 'pre') b = fence(textOf(n).replace(ISOLATES, ''));
    else if (n.tag === 'hr') b = '---';
    else if (n.tag === 'figure') b = figureOf(n, ctx);
    else if (n.tag === 'blockquote')
      b = blocks(n.children, ctx)
        .map((x) => x.replace(/^/gm, '> '))
        .join('\n>\n');
    else if (n.tag === 'summary') {
      const s = tidy(inline({ ...n, tag: 'span' }, ctx));
      b = s ? `**${s}**` : '';
    } else if (hasCls(n, 'term')) b = termOf(n, ctx);
    else if (hasCls(n, 'callout') || n.attrs.role === 'note') b = calloutOf(n, ctx);
    else {
      out.push(...blocks(n.children, ctx));
      continue;
    }
    if (b) out.push(b);
  }
  flush();
  return out;
}

/* ---- pages --------------------------------------------------------------------------------- */

const yaml = (s) => JSON.stringify(s);

/** One built page → `{ md, body, meta }` (`md` with front matter and the footer's legal lines). */
export function pageToMarkdown(html, site = SITE) {
  const head = html.slice(0, html.indexOf('</head>') + 1 || 0);
  const meta = {
    title: decode(/<title>([^<]*)<\/title>/.exec(head)?.[1] ?? ''),
    description: decode(/<meta name="description" content="([^"]*)"/.exec(head)?.[1] ?? ''),
    url: decode(/<link rel="canonical" href="([^"]+)"/.exec(head)?.[1] ?? site),
    lang: /<html lang="([^"]+)"/.exec(html)?.[1] ?? 'en',
  };
  const tree = parse(html);
  const ctx = { url: `${meta.url}` };
  const main = find(tree, (n) => n.tag === 'main');
  const body = main ? blocks(main.children, ctx).join('\n\n') : '';
  const legal = find(tree, (n) => n.tag === 'div' && hasCls(n, 'foot__legal'));
  const legalLines = legal
    ? findAll(legal, (n) => n.tag === 'p').map((p) => tidy(inline({ ...p, tag: 'span' }, ctx)))
    : [];
  const front = `---\ntitle: ${yaml(meta.title)}\ndescription: ${yaml(meta.description)}\nurl: ${meta.url}\nlanguage: ${meta.lang}\n---`;
  const foot = legalLines.length ? `\n\n---\n\n${legalLines.join('\n\n')}` : '';
  return { md: `${front}\n\n${body}${foot}\n`, body, meta };
}

/**
 * Writes every page's Markdown alternate and fills /llms-full.txt. Returns
 * `{ pages, problems }`: the number of .md files and anything wrong (empty = OK).
 */
export function writeMarkdown(dist, { site = SITE } = {}) {
  const problems = [];
  const bodies = new Map();
  let pages = 0;
  for (const f of walk(dist).filter((x) => x.endsWith('.html'))) {
    const html = readFileSync(f, 'utf8');
    const href = MD_LINK.exec(html.slice(0, html.indexOf('</head>') + 1 || undefined))?.[1];
    if (!href) continue;
    const rel = relative(dist, f);
    if (!href.startsWith('/') || !href.endsWith('.md') || href.includes('..')) {
      problems.push(`${rel}: bad Markdown link ${href}`);
      continue;
    }
    const { md, body, meta } = pageToMarkdown(html, site);
    if (!body.trim()) problems.push(`${rel}: empty Markdown`);
    const out = join(dist, href);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, md);
    bodies.set(href, { body, meta });
    pages++;
  }
  const full = join(dist, 'llms-full.txt');
  if (existsSync(full)) {
    const text = readFileSync(full, 'utf8').replace(PAGE_MARKER, (m, href) => {
      const p = bodies.get(href);
      if (!p) {
        problems.push(`llms-full.txt: no Markdown page ${href}`);
        return m;
      }
      return `Source: ${p.meta.url}\n\n${p.body}`;
    });
    writeFileSync(full, text);
  } else problems.push('llms-full.txt missing');
  return { pages, problems };
}
