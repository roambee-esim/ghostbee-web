/**
 * Per-page social cards for ghostbee.io, rendered at build time (never at request time).
 *
 * Every page registers its card in src/lib/og.ts (title in the page's language, a short kicker,
 * the locale and its direction); the Astro integration in astro.config.mjs then calls
 * `writeCards()` once the pages are built, which writes `dist/og/<locale>/<page>.jpg` (1200 x 630).
 *
 * Text is laid out by Pango (HarfBuzz shaping + FriBidi) through sharp's `text` input, the same
 * approach as roambee.io (apps/web/src/lib/og-fonts.ts): Arabic joins and runs right to left,
 * Devanagari and Bengali get their conjuncts and vowel signs, CJK wraps between characters. The
 * fonts (Tektur + JetBrains Mono for Latin/Cyrillic as on the site, Noto Sans for the other
 * scripts) come from google/fonts at a pinned commit, verified by SHA-256 and kept in
 * node_modules/.cache/ghost-og/fonts (a copy in apps/web's cache is reused when present).
 * fontconfig is pointed at those files only, so no system font can sneak in, and `uncovered()`
 * refuses a card whose text a bundled font cannot draw (no tofu ever ships).
 *
 * Cards are cached by a hash of their inputs (text, locale, this file, the fonts, the mark) in
 * node_modules/.cache/ghost-og/cards: a rebuild renders only what changed.
 *
 *   GHOST_OG=off   skip the cards (pages still point at them; for quick local builds only)
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..');
const CACHE = join(APP, 'node_modules/.cache/ghost-og');
const FONT_DIR = join(CACHE, 'fonts');
const CARD_DIR = join(CACHE, 'cards');
/** The same font files roambee.io's cards use (apps/web/src/lib/og-fonts.ts), when built there. */
const WEB_FONT_DIR = join(APP, '../web/node_modules/.cache/roambee-og/fonts');

export const W = 1200;
export const H = 630;
/** mozjpeg quality: flat near-black + text stays clean and well under 80 KB (see the report). */
const JPEG_QUALITY = 80;
/** Cards unused for this many days are pruned from the cache. */
const KEEP_DAYS = 30;

const GOOGLE_FONTS_COMMIT = '6c1dbe27dcf7d817d4b62cec033ba77fa8e2a5ec';
/** @type {{ family: string, src: string, sha256: string }[]} */
export const OG_FONTS = [
  {
    family: 'Tektur',
    src: 'tektur/Tektur[wdth,wght].ttf',
    sha256: 'a4c451e5336874811267c2a514efa09bca7bc8cabf32a310f0b44e111eacb933',
  },
  {
    family: 'Inter',
    src: 'inter/Inter[opsz,wght].ttf',
    sha256: '29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031',
  },
  {
    family: 'Noto Sans Arabic',
    src: 'notosansarabic/NotoSansArabic[wdth,wght].ttf',
    sha256: '63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e',
  },
  {
    family: 'Noto Sans Devanagari',
    src: 'notosansdevanagari/NotoSansDevanagari[wdth,wght].ttf',
    sha256: '14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e',
  },
  {
    family: 'Noto Sans Bengali',
    src: 'notosansbengali/NotoSansBengali[wdth,wght].ttf',
    sha256: 'dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a',
  },
  {
    family: 'Noto Sans SC',
    src: 'notosanssc/NotoSansSC[wght].ttf',
    sha256: 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da',
  },
];
/** JetBrains Mono Bold (OFL), already in the repo for scripts/brand.mjs. */
const MONO_FILE = join(here, 'fonts/JetBrainsMono-Bold.ttf');

/** Pango family lists per locale: display (title) and mono (kicker). */
const SCRIPT = {
  zh: 'Noto Sans SC',
  hi: 'Noto Sans Devanagari',
  bn: 'Noto Sans Bengali',
  ar: 'Noto Sans Arabic',
};
export function families(locale) {
  const s = SCRIPT[locale];
  return {
    title: s ? `${s}, Inter` : 'Tektur, Inter',
    mono: s ? `JetBrains Mono, ${s}` : 'JetBrains Mono, Inter',
    /** Latin/Cyrillic only: tight headline lines; other scripts keep room for marks. */
    tight: !s,
  };
}

const C = {
  bg: '#07080A',
  fg: '#E8E6E1',
  muted: '#A9ADB3',
  host: '#8B9198',
  red: '#FF4438',
  line: '#262A30',
};

const fileName = (f) => f.src.split('/').pop();
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

let fontsReady;
/** Fetch (once), verify and register the fonts; must run before sharp's first text render. */
export function ensureFonts() {
  fontsReady ??= (async () => {
    mkdirSync(FONT_DIR, { recursive: true });
    for (const f of OG_FONTS) {
      const dest = join(FONT_DIR, fileName(f));
      if (existsSync(dest)) continue;
      let buf;
      const web = join(WEB_FONT_DIR, fileName(f));
      if (existsSync(web)) buf = readFileSync(web);
      if (!buf || sha(buf) !== f.sha256) {
        const url = `https://raw.githubusercontent.com/google/fonts/${GOOGLE_FONTS_COMMIT}/ofl/${f.src
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`og fonts: ${url} → HTTP ${res.status}`);
        buf = Buffer.from(await res.arrayBuffer());
      }
      if (sha(buf) !== f.sha256) throw new Error(`og fonts: ${fileName(f)} sha256 mismatch`);
      writeFileSync(`${dest}.part`, buf);
      renameSync(`${dest}.part`, dest);
    }
    const mono = join(FONT_DIR, 'JetBrainsMono-Bold.ttf');
    if (!existsSync(mono)) copyFileSync(MONO_FILE, mono);
    const conf = join(CACHE, 'fonts.conf');
    const xml = `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <dir>${FONT_DIR}</dir>\n  <cachedir>${join(CACHE, 'fccache')}</cachedir>\n</fontconfig>\n`;
    if (!existsSync(conf) || readFileSync(conf, 'utf8') !== xml) writeFileSync(conf, xml);
    process.env.FONTCONFIG_FILE = conf;
    // macOS: Pango's CoreText backend ignores fontconfig (cards would be set in system fonts).
    process.env.PANGOCAIRO_BACKEND = 'fc';
    const files = [...OG_FONTS.map((f) => join(FONT_DIR, fileName(f))), mono];
    const sharp = (await import('sharp')).default;
    // Pango may have been initialised before FONTCONFIG_FILE was set: add each file explicitly.
    for (const fontfile of files)
      await sharp({ text: { text: 'x', fontfile, font: 'Inter 8', dpi: 72 } })
        .raw()
        .toBuffer();
    return { sharp, files };
  })();
  return fontsReady;
}

/* ---- glyph coverage (cmap formats 4 and 12) ------------------------------------------------- */

function cmapCoverage(font, out) {
  const numTables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (font.toString('latin1', rec, rec + 4) === 'cmap') cmap = font.readUInt32BE(rec + 8);
  }
  if (cmap < 0) return;
  const n = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < n; i++) {
    const platform = font.readUInt16BE(cmap + 4 + i * 8);
    const encoding = font.readUInt16BE(cmap + 6 + i * 8);
    if (!(platform === 3 && (encoding === 1 || encoding === 10)) && platform !== 0) continue;
    const st = cmap + font.readUInt32BE(cmap + 8 + i * 8);
    const format = font.readUInt16BE(st);
    if (format === 4) {
      const segX2 = font.readUInt16BE(st + 6);
      const ends = st + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const offsets = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const end = font.readUInt16BE(ends + s);
        const start = font.readUInt16BE(starts + s);
        const delta = font.readUInt16BE(deltas + s);
        const ro = font.readUInt16BE(offsets + s);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g;
          if (ro === 0) g = (c + delta) & 0xffff;
          else {
            const gi = font.readUInt16BE(offsets + s + ro + (c - start) * 2);
            g = gi === 0 ? 0 : (gi + delta) & 0xffff;
          }
          if (g !== 0) out.add(c);
        }
      }
    } else if (format === 12) {
      const groups = font.readUInt32BE(st + 12);
      for (let g = 0; g < groups; g++) {
        const p = st + 16 + g * 12;
        const start = font.readUInt32BE(p);
        const end = font.readUInt32BE(p + 4);
        for (let c = start; c <= end; c++) out.add(c);
      }
    }
  }
}

let coverage;
const IGNORABLE = [
  [0xad, 0xad],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
];
/** Characters of `text` that no bundled font maps (empty = safe to render). */
export function uncovered(text, files) {
  if (!coverage) {
    coverage = new Set();
    for (const f of files) cmapCoverage(readFileSync(f), coverage);
  }
  const bad = new Set();
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (/\s/.test(ch) || IGNORABLE.some(([a, b]) => cp >= a && cp <= b)) continue;
    if (!coverage.has(cp)) bad.add(ch);
  }
  return [...bad];
}

/* ---- layout ---------------------------------------------------------------------------------- */

const M = 88; // content margin (inside the HUD corners at 40)
const MARK = 300;
const COL = W - 2 * M - MARK - 40; // text column width
const KICKER_Y = 178;
const TITLE_TOP = 228;
const TITLE_MAX_H = 248;
const RULE_Y = 506;
const HOST_Y = 530;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const RLM = '‏';

/** One Pango text block → { input (PNG buffer), width, height }. */
async function text(sharp, str, o) {
  const attrs = [`foreground="${o.color}"`];
  // Absolute line height in Pango units (a bare factor is not supported by every Pango).
  if (o.lineHeight) attrs.push(`line_height="${Math.round(o.lineHeight * o.size * 1024)}"`);
  if (o.tracking) attrs.push(`letter_spacing="${Math.round(o.tracking * 1024)}"`);
  const { data, info } = await sharp({
    text: {
      text: `<span ${attrs.join(' ')}>${o.rtl ? RLM : ''}${o.markup ? str : esc(str)}</span>`,
      font: `${o.families} ${o.weight ?? 'Bold'} ${o.size}`,
      width: o.width ?? 10_000,
      wrap: o.wrap ?? 'word',
      align: o.rtl ? 'right' : 'left',
      rgba: true,
      dpi: 72,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/** Largest title size that fits the column in ≤ 3 lines (4 at the smallest size). */
async function fitTitle(sharp, str, fam, rtl) {
  const sizes = [66, 60, 54, 48, 43, 38];
  const st = (size, wrap = 'word') => ({
    families: fam.title,
    size,
    color: C.fg,
    width: COL,
    rtl,
    wrap,
    ...(fam.tight ? { lineHeight: 1.08 } : {}),
  });
  // Line count from the line advance of the title's own script: "Hx" alone is not a line box.
  const sample = `Hg${[...str].slice(0, 3).join('')}`;
  // Scripts with tall lines (Arabic, Indic, CJK) first try two lines, so the block stays clear
  // of the kicker; Latin and Cyrillic take up to three.
  for (const maxLines of fam.tight ? [3] : [2, 3])
    for (const size of sizes) {
      const box = await text(sharp, str, st(size));
      const one = await text(sharp, sample, { ...st(size), width: undefined });
      const two = await text(sharp, `${sample}\n${sample}`, { ...st(size), width: undefined });
      const lines =
        1 + Math.round((box.height - one.height) / Math.max(1, two.height - one.height));
      if (box.width <= COL + 1 && lines <= maxLines && box.height <= TITLE_MAX_H) return box;
    }
  return text(sharp, str, st(sizes.at(-1), 'word-char'));
}

/** A single line that shrinks until it fits `width`. */
async function fitLine(sharp, str, o, width) {
  for (let size = o.size; size >= 14; size -= 2) {
    const t = await text(sharp, str, { ...o, size, wrap: 'word', width: undefined });
    if (t.width <= width) return t;
  }
  return text(sharp, str, { ...o, size: 14, width, wrap: 'word-char' });
}

const memo = new Map();
const once = (k, f) => {
  if (!memo.has(k)) memo.set(k, f());
  return memo.get(k);
};

/** Background, HUD corners, the mark, the wordmark and ghostbee.io: one per direction. */
const base = (sharp, rtl) =>
  once(`base:${rtl}`, async () => {
    const mark = await sharp(join(APP, 'public/brand/ghost-mark-1024.png'))
      .resize(MARK, MARK)
      .png()
      .toBuffer();
    const markX = rtl ? M - 20 : W - M - MARK + 20;
    // A faint red glow behind the eye side of the mark, the HUD corners and a hairline frame.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <defs><radialGradient id="g" cx="${(markX + MARK / 2) / W}" cy="0.5" r="0.42">
        <stop offset="0" stop-color="#FF4438" stop-opacity="0.10"/>
        <stop offset="1" stop-color="#FF4438" stop-opacity="0"/></radialGradient></defs>
      <rect width="${W}" height="${H}" fill="${C.bg}"/>
      <rect width="${W}" height="${H}" fill="url(#g)"/>
      <g fill="none" stroke="${C.muted}" stroke-width="2">
        <path d="M40 88V40h48M1112 40h48v48M1160 542v48h-48M88 590H40v-48"/>
      </g>
    </svg>`;
    const mono = families('en').mono;
    const word = await text(sharp, `GHOSTBEE<span foreground="${C.red}">_</span>`, {
      families: mono,
      size: 28,
      color: C.fg,
      markup: true,
    });
    const host = await text(sharp, 'ghostbee.io', { families: mono, size: 26, color: C.host });
    const wordX = rtl ? W - M - word.width : M;
    return sharp(Buffer.from(svg))
      .composite([
        { input: mark, left: markX, top: Math.round((H - MARK) / 2) + 6 },
        { input: word.input, left: wordX, top: 82 },
        { input: host.input, left: rtl ? W - M - host.width : M, top: HOST_Y },
      ])
      .png()
      .toBuffer();
  });

/**
 * Renders one card. `card`: { locale, dir: 'ltr' | 'rtl', title, kicker }. Returns JPEG bytes.
 * Throws when a character has no glyph in the bundled fonts.
 */
export async function renderCard(card) {
  const { sharp, files } = await ensureFonts();
  const bad = uncovered(`${card.title}${card.kicker}`, files);
  if (bad.length)
    throw new Error(
      `og: no glyph for ${bad.map((c) => `U+${c.codePointAt(0).toString(16)}`).join(' ')} in "${card.title}"`,
    );
  const rtl = card.dir === 'rtl';
  const fam = families(card.locale);
  const kicker = await fitLine(
    sharp,
    `// ${card.kicker}`,
    { families: fam.mono, size: 26, color: C.red, rtl },
    COL,
  );
  const title = await fitTitle(sharp, card.title, fam, rtl);
  // Title centred in its band, never above TITLE_TOP.
  const titleY = TITLE_TOP + Math.max(0, Math.round((TITLE_MAX_H - title.height) / 2) - 10);
  const xOf = (w) => (rtl ? W - M - w : M);
  const ruleW = COL;
  const rule = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ruleW + 12}" height="12">
      <path d="M${rtl ? 0 : 6} 6h${ruleW}" stroke="${C.red}" stroke-width="2"/>
      <circle cx="${rtl ? ruleW + 6 : 6}" cy="6" r="5" fill="${C.red}"/></svg>`,
  );
  return sharp(await base(sharp, rtl))
    .composite([
      { input: kicker.input, left: xOf(kicker.width), top: KICKER_Y },
      { input: title.input, left: xOf(title.width), top: titleY },
      { input: rule, left: rtl ? W - M - ruleW - 6 : M - 6, top: RULE_Y - 6 },
    ])
    .flatten({ background: C.bg })
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true, chromaSubsampling: '4:2:0' })
    .toBuffer();
}

/* ---- cache + output -------------------------------------------------------------------------- */

let inputsHash;
/** Hash of everything a card depends on besides its own text: this file, the fonts, the mark. */
function inputs() {
  inputsHash ??= sha(
    Buffer.concat([
      readFileSync(fileURLToPath(import.meta.url)),
      Buffer.from(OG_FONTS.map((f) => f.sha256).join(',')),
      readFileSync(MONO_FILE),
      readFileSync(join(APP, 'public/brand/ghost-mark-1024.png')),
    ]),
  );
  return inputsHash;
}
export const cardKey = (card) =>
  sha(Buffer.from(JSON.stringify([inputs(), card.locale, card.dir, card.title, card.kicker])));

/**
 * Writes every card into `<dist>/<card.file>` (e.g. og/de/guide/esim.jpg), rendering only the
 * ones not in the cache. Returns a report.
 */
export async function writeCards(dist, cards, { concurrency = Math.min(6, cpus().length) } = {}) {
  const t0 = Date.now();
  mkdirSync(CARD_DIR, { recursive: true });
  let rendered = 0;
  let cached = 0;
  let bytes = 0;
  let max = 0;
  const queue = [...cards];
  const work = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const key = cardKey(c);
      const hit = join(CARD_DIR, `${key}.jpg`);
      if (existsSync(hit)) {
        cached++;
        const now = new Date();
        utimesSync(hit, now, now);
      } else {
        const jpg = await renderCard(c);
        writeFileSync(`${hit}.part`, jpg);
        renameSync(`${hit}.part`, hit);
        rendered++;
      }
      const out = join(dist, c.file);
      mkdirSync(dirname(out), { recursive: true });
      copyFileSync(hit, out);
      const size = statSync(out).size;
      bytes += size;
      max = Math.max(max, size);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, work));
  // Prune cards not used for KEEP_DAYS.
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  let pruned = 0;
  for (const f of readdirSync(CARD_DIR)) {
    const p = join(CARD_DIR, f);
    if (statSync(p).mtimeMs < cutoff) {
      rmSync(p);
      pruned++;
    }
  }
  return { cards: cards.length, rendered, cached, bytes, max, pruned, ms: Date.now() - t0 };
}
