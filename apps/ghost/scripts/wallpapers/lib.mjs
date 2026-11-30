/**
 * GhostBee wallpapers: shared, deterministic building blocks (PRNG, noise, glyph outlines, HUD
 * pieces, the c4 bee mark in three looks, pixel finishing). Everything is a pure function of its
 * inputs: the same spec (family + seed + options) gives the same SVG string, byte for byte.
 *
 * Text is drawn as glyph outlines (fontkitten reads the self-hosted OFL fonts in public/fonts), so
 * the render needs no installed font. fontkitten is resolved from the workspace (it ships with
 * Astro's font tooling).
 */
import { readFileSync } from 'node:fs';
import { create } from 'fontkitten';
import sharp from 'sharp';

const APP = new URL('../../', import.meta.url).pathname;

/** Brand colours (src/styles/ghost.css tokens) + the phosphor green of the "online" series. */
export const C = {
  bg: '#07080A',
  black: '#000000',
  panel: '#0D0F12',
  line: '#262A30',
  line2: '#3A3F47',
  fg: '#E8E6E1',
  muted: '#A9ADB3',
  dim: '#8B9198',
  red: '#FF4438',
  redDeep: '#B3150F',
  green: '#3BE38A',
  greenDeep: '#0F7A43',
  /** Brand accent yellow: sparingly (a few honey cells, a fringe, an ember). */
  amber: '#F5B400',
  amberDeep: '#8A5A00',
};

/** Accent pair for a palette: `red` (default), `online` (phosphor green), `white` (red only as a dot). */
export function accent(palette) {
  if (palette === 'online') return { hot: C.green, deep: C.greenDeep, eye: C.green };
  if (palette === 'white') return { hot: C.fg, deep: C.line2, eye: C.red };
  return { hot: C.red, deep: C.redDeep, eye: C.red };
}

// ---- deterministic randomness -------------------------------------------------------------------

/** FNV-1a 32-bit hash of a string. */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG with helpers. */
export function rng(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : hash32(String(seed));
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    /** Roughly normal (mean 0, sd 1). */
    gauss: () => (next() + next() + next() + next() - 2) * 1.732,
  };
  return r;
}

/** Smooth 2D value noise with octaves, seeded; returns a function (x, y) → [0, 1]. */
export function noise2(seed, { octaves = 4, lacunarity = 2, gain = 0.5 } = {}) {
  const R = rng(seed);
  const N = 256;
  const perm = new Uint16Array(N * 2);
  const vals = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    perm[i] = i;
    vals[i] = R.next();
  }
  for (let i = N - 1; i > 0; i--) {
    const j = Math.floor(R.next() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < N; i++) perm[N + i] = perm[i];
  const lat = (x, y) => vals[perm[(perm[x & 255] + y) & 511]];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const one = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = fade(x - xi);
    const yf = fade(y - yi);
    const a = lat(xi, yi);
    const b = lat(xi + 1, yi);
    const c = lat(xi, yi + 1);
    const d = lat(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x, y) => {
    let amp = 1;
    let f = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += one(x * f + o * 17.3, y * f + o * 31.7) * amp;
      norm += amp;
      amp *= gain;
      f *= lacunarity;
    }
    return sum / norm;
  };
}

// ---- numbers -------------------------------------------------------------------------------------

export const f1 = (n) => (Math.round(n * 10) / 10).toString();
export const f2 = (n) => (Math.round(n * 100) / 100).toString();
export const f3 = (n) => (Math.round(n * 1000) / 1000).toString();
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---- fonts → outlines ----------------------------------------------------------------------------

const FONT_DIR = `${APP}public/fonts/`;
const load = (f) => create(readFileSync(FONT_DIR + f));
export const F = {
  display: load('tektur-latin-700-normal.woff2'),
  displayM: load('tektur-latin-500-normal.woff2'),
  mono: load('jetbrains-mono-latin-400-normal.woff2'),
  monoB: load('jetbrains-mono-latin-700-normal.woff2'),
};

const glyphCache = new Map();
function glyphs(font, str) {
  const out = font.glyphsForString(str);
  for (let i = 0; i < out.length; i++)
    if (out[i].id === 0 && str[i] !== ' ')
      throw new Error(`missing glyph "${str[i]}" in ${font.familyName}`);
  return out;
}
function glyphPath(font, gl) {
  const key = `${font.familyName}/${font.subfamilyName}/${gl.id}`;
  let d = glyphCache.get(key);
  if (d === undefined) {
    d = gl.path.toSVG();
    glyphCache.set(key, d);
  }
  return d;
}

/** Width in px of `str` at `size` with `tracking` (em). */
export function measure(font, str, size, tracking = 0) {
  const s = size / font.unitsPerEm;
  const g = glyphs(font, str);
  let w = 0;
  for (const x of g) w += x.advanceWidth * s + tracking * size;
  return w - (g.length ? tracking * size : 0);
}

/**
 * Text as SVG outlines. o: x, y (baseline), size, fill, tracking (em), anchor (start|middle|end),
 * opacity, rotate (deg, around x/y).
 */
export function text(font, str, o) {
  const size = o.size;
  const s = size / font.unitsPerEm;
  const tr = (o.tracking ?? 0) * size;
  const w = measure(font, str, size, o.tracking ?? 0);
  let dx = 0;
  if (o.anchor === 'middle') dx = -w / 2;
  if (o.anchor === 'end') dx = -w;
  let pen = 0;
  const parts = [];
  for (const gl of glyphs(font, str)) {
    const d = glyphPath(font, gl);
    if (d) parts.push(`<path transform="translate(${f1(pen / s)} 0)" d="${d}"/>`);
    pen += gl.advanceWidth * s + tr;
  }
  const rot = o.rotate ? ` rotate(${o.rotate})` : '';
  const op = o.opacity != null ? ` opacity="${f3(o.opacity)}"` : '';
  return `<g transform="translate(${f2(o.x)} ${f2(o.y)})${rot} translate(${f2(dx)} 0) scale(${s} ${-s})" fill="${o.fill ?? C.fg}"${op}>${parts.join('')}</g>`;
}

/** Glyph outline defs for <use> (code rain): returns { defs, id(ch) }. */
export function glyphDefs(font, chars, size, prefix) {
  const s = size / font.unitsPerEm;
  let defs = '';
  const ids = new Map();
  let i = 0;
  for (const ch of chars) {
    if (ids.has(ch)) continue;
    const g = glyphs(font, ch)[0];
    const id = `${prefix}${i++}`;
    ids.set(ch, id);
    defs += `<path id="${id}" transform="scale(${f3(s)} ${f3(-s)})" d="${glyphPath(font, g)}"/>`;
  }
  return { defs, id: (ch) => ids.get(ch) };
}

/** "GHOSTBEE_" wordmark (Tektur 700, red cursor). Returns { svg, w }. */
export function wordmark(
  x,
  y,
  size,
  { anchor = 'start', color = C.fg, cursor = C.red, opacity = 1 } = {},
) {
  const tr = 0.16;
  const word = 'GHOSTBEE';
  const ww = measure(F.display, word, size, tr);
  const cw = measure(F.display, '_', size, 0);
  const total = ww + tr * size + cw;
  let x0 = x;
  if (anchor === 'middle') x0 = x - total / 2;
  if (anchor === 'end') x0 = x - total;
  const svg =
    `<g opacity="${f3(opacity)}">` +
    text(F.display, word, { x: x0, y, size, tracking: tr, fill: color }) +
    text(F.display, '_', { x: x0 + ww + tr * size, y, size, fill: cursor }) +
    '</g>';
  return { svg, w: total };
}

// ---- HUD pieces ----------------------------------------------------------------------------------

/** Corner brackets around a rect. */
export function brackets(x, y, w, h, len, { color = C.red, sw = 2, opacity = 1 } = {}) {
  const p = [
    `M${f1(x)} ${f1(y + len)}V${f1(y)}H${f1(x + len)}`,
    `M${f1(x + w - len)} ${f1(y)}H${f1(x + w)}V${f1(y + len)}`,
    `M${f1(x + w)} ${f1(y + h - len)}V${f1(y + h)}H${f1(x + w - len)}`,
    `M${f1(x + len)} ${f1(y + h)}H${f1(x)}V${f1(y + h - len)}`,
  ].join('');
  return `<path d="${p}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="square" opacity="${f3(opacity)}"/>`;
}

/** A soft radial glow (an "eye"): gradient disc + hard core. */
export function eye(cx, cy, r, { color = C.red, deep = C.redDeep, id, core = 0.18, glow = 1 }) {
  return `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${f3(0.55 * glow)}"/><stop offset=".25" stop-color="${deep}" stop-opacity="${f3(0.28 * glow)}"/><stop offset=".6" stop-color="${deep}" stop-opacity="${f3(0.07 * glow)}"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></radialGradient></defs><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="url(#${id})"/><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r * core)}" fill="${color}"/>`;
}

/** Linear "laser" rule with a soft glow. */
export function laser(x1, x2, y, { color = C.red, deep = C.redDeep, id, thick = 2, opacity = 1 }) {
  return `<defs><linearGradient id="${id}" x1="${f1(x1)}" x2="${f1(x2)}" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${deep}" stop-opacity="0"/><stop offset=".3" stop-color="${deep}"/><stop offset=".5" stop-color="${color}"/><stop offset=".7" stop-color="${deep}"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></linearGradient></defs><g opacity="${f3(opacity)}"><rect x="${f1(x1)}" y="${f1(y - thick * 3)}" width="${f1(x2 - x1)}" height="${f1(thick * 6)}" fill="url(#${id})" opacity=".18"/><rect x="${f1(x1)}" y="${f1(y - thick / 2)}" width="${f1(x2 - x1)}" height="${f1(thick)}" fill="url(#${id})"/></g>`;
}

/** Arc path (degrees, 0 = up, clockwise). */
export function arc(cx, cy, r, a0, a1) {
  const p = (a) => {
    const t = ((a - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  };
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = Math.abs(a1 - a0) % 360 > 180 ? 1 : 0;
  return `M${f1(x0)} ${f1(y0)}A${f1(r)} ${f1(r)} 0 ${large} 1 ${f1(x1)} ${f1(y1)}`;
}
export function polar(cx, cy, r, a) {
  const t = ((a - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
}

/**
 * The calm zones of a phone wallpaper: the lock-screen clock (top 22 %) and the nav bar (bottom
 * 10 %). A vertical mask that keeps detail low there; `top`/`bottom` = opacity kept in the zones.
 */
export function calmMask(W, H, id, { top = 0.12, bottom = 0.3, topEnd = 0.22, ramp = 0.1 } = {}) {
  const a = topEnd;
  const b = Math.min(0.6, topEnd + ramp);
  return `<defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${top}"/><stop offset="${f3(a)}" stop-color="#fff" stop-opacity="${top}"/><stop offset="${f3(b)}" stop-color="#fff" stop-opacity="1"/><stop offset=".84" stop-color="#fff" stop-opacity="1"/><stop offset=".9" stop-color="#fff" stop-opacity="${bottom}"/><stop offset="1" stop-color="#fff" stop-opacity="${bottom}"/></linearGradient><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}g)"/></mask></defs>`;
}

/** Radial vignette mask (centre bright → edges `edge`). */
export function vignetteMask(W, H, id, { cx = 0.5, cy = 0.55, r = 0.75, edge = 0 } = {}) {
  return `<defs><radialGradient id="${id}g" cx="${cx}" cy="${cy}" r="${r}" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="${edge}"/></radialGradient><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}g)"/></mask></defs>`;
}

export const blur = (id, sd) =>
  `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${sd}"/></filter></defs>`;

/** Glow filter: blurred copy under the source. */
export const glow = (id, sd, strength = 1) =>
  `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceGraphic" stdDeviation="${sd}" result="b"/><feComponentTransfer in="b" result="b2"><feFuncA type="linear" slope="${strength}"/></feComponentTransfer><feMerge><feMergeNode in="b2"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;

// ---- the c4 bee mark -----------------------------------------------------------------------------

const MARK = `${APP}public/brand/ghost-mark-1024.png`;
const markCache = new Map();
/**
 * The bee mark as a PNG data URI in one of three looks:
 * - `color`: the official mark;
 * - `ghost`: a dark-grey silhouette, only the eye stays red (reads as a shape in the dark);
 * - `line`: greyscale (dim hood, off-white wings) with the red eye, for glitch slices.
 * `eyeColor` recolours the eye (green for the online series).
 */
export async function beeMark(look = 'color', eyeColor = C.red) {
  const key = `${look}/${eyeColor}`;
  if (markCache.has(key)) return markCache.get(key);
  const { data, info } = await sharp(MARK).raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.from(data);
  const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const [er, eg, eb] = hex(eyeColor);
  for (let i = 0; i < out.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const isEye = r > 160 && g < 90 && b < 90;
    if (isEye) {
      out[i] = er;
      out[i + 1] = eg;
      out[i + 2] = eb;
      continue;
    }
    if (look === 'ghost') {
      // luminance → dark greys (yellow stripes become a slightly lighter grey)
      const l = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
      const v = Math.round(16 + l * 34);
      out[i] = v;
      out[i + 1] = v + 2;
      out[i + 2] = v + 5;
    } else if (look === 'line') {
      // opaque greyscale: dark hood → dim grey, wings / stripes → off-white
      const l = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
      const v = Math.round(70 + 162 * l);
      out[i] = v;
      out[i + 1] = v - 1;
      out[i + 2] = v - 4;
    }
  }
  const png = await sharp(out, { raw: info }).png({ compressionLevel: 9 }).toBuffer();
  const uri = `data:image/png;base64,${png.toString('base64')}`;
  markCache.set(key, uri);
  return uri;
}

/** <image> of the bee mark, square of `size` centred on (cx, cy). */
export function beeImage(uri, cx, cy, size, { opacity = 1, id } = {}) {
  const idAttr = id ? ` id="${id}"` : '';
  return `<image${idAttr} href="${uri}" x="${f1(cx - size / 2)}" y="${f1(cy - size / 2)}" width="${f1(size)}" height="${f1(size)}" opacity="${f3(opacity)}" preserveAspectRatio="xMidYMid meet"/>`;
}

// ---- pixel finishing -----------------------------------------------------------------------------

/**
 * Film grain + scanlines on raw RGB pixels, multiplicative so true black stays true black (OLED).
 * grain: 0..0.2 (relative), lines: darkening of every `step`-th row.
 */
export function finish(
  buf,
  width,
  height,
  channels,
  seed,
  { grain = 0.06, lines = 0.08, step = 3 } = {},
) {
  const R = rng(`grain/${seed}`);
  for (let y = 0; y < height; y++) {
    const line = y % step === 0 ? 1 - lines : 1;
    const row = y * width * channels;
    for (let x = 0; x < width; x++) {
      const i = row + x * channels;
      const r = buf[i];
      const g = buf[i + 1];
      const b = buf[i + 2];
      if (r + g + b === 0) continue;
      const n = 1 + (R.next() - 0.5) * 2 * grain;
      const k = n * line;
      buf[i] = clamp(Math.round(r * k), 0, 255);
      buf[i + 1] = clamp(Math.round(g * k), 0, 255);
      buf[i + 2] = clamp(Math.round(b * k), 0, 255);
    }
  }
  return buf;
}
