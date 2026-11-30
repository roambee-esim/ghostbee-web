/**
 * GhostBee styled QR codes as plain SVG markup (build time for /donate, also usable in the
 * browser: the App Kit draws its Obtainium link with it). Generated locally with `uqr`; no
 * third-party service, no canvas, no inline style (the strict CSP forbids style="" — colours are
 * SVG presentation attributes).
 *
 * Scannability first (owner 2026-11-30): error correction H whenever there is a centre mark, a
 * full 4-module quiet zone, dark modules on an off-white panel (the safest polarity: every
 * scanner reads it, inverted codes are not read by all), round dots for data, the three finder
 * patterns drawn as squared HUD frames with corner brackets (their run lengths stay 1:1:3:1:1, so
 * finder detection is unchanged) and a red #FF4438 rim on each inner eye square. The rim is
 * thinner than half a module: even if a camera binarises the red as light, every run of the
 * finder stays inside the decoders' tolerance (test/donate.test.ts decodes that worst case too).
 * The centre mark (the c4 bee) sits on a solid backing, covers ≤ 20 % of the area and is only
 * drawn with level H.
 */
import { encode } from 'uqr';

export const QR_COLORS = {
  /** Off-white panel (= --gh-fg). */
  light: '#E8E6E1',
  /** Near-black modules (= --gh-bg). */
  dark: '#07080A',
  /** The eye (= --gh-red). */
  eye: '#FF4438',
  /** Finder side segments between the corner brackets: still clearly dark for a binariser. */
  frame: '#3A3F47',
} as const;

export interface StyledQrOptions {
  /** Error correction; with a centre mark it is always H. Default H. */
  ecc?: 'L' | 'M' | 'Q' | 'H';
  /** `href` of the centre mark image (same origin), or null for none. */
  logo?: string | null;
  /** Accessible name (role="img"); without it the SVG is aria-hidden. */
  label?: string;
  /**
   * `light` (default): dark modules on the off-white panel. `dark`: off-white modules on
   * near-black (inverted; kept for comparison in the tests, not used on the site).
   */
  theme?: 'light' | 'dark';
  /** Extra class on the <svg>. */
  className?: string;
  /** Test hook: draw the red eye rim in this colour instead (worst-case binarisation). */
  eyeColor?: string;
}

export interface StyledQr {
  svg: string;
  /** Modules of the code without the quiet zone. */
  modules: number;
  version: number;
  ecc: 'L' | 'M' | 'Q' | 'H';
  /** Share of the code area the centre mark covers (0 without one). */
  logoShare: number;
}

/** Quiet zone in modules (the QR spec's full 4). */
export const QUIET = 4;
const R_DOT = 0.5;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v: number) => Number(v.toFixed(3)).toString();

/** A round dot centred on module (x, y), as a path fragment. */
const dot = (x: number, y: number, r = R_DOT) =>
  `M${n(x + 0.5 - r)} ${n(y + 0.5)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;

/** Rounded rectangle path (clockwise); `r` clamped to half the side. */
function rrect(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.min(r, w / 2, h / 2);
  if (q <= 0) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  return (
    `M${n(x + q)} ${n(y)}h${n(w - 2 * q)}a${n(q)} ${n(q)} 0 0 1 ${n(q)} ${n(q)}` +
    `v${n(h - 2 * q)}a${n(q)} ${n(q)} 0 0 1 ${n(-q)} ${n(q)}h${n(-(w - 2 * q))}` +
    `a${n(q)} ${n(q)} 0 0 1 ${n(-q)} ${n(-q)}v${n(-(h - 2 * q))}a${n(q)} ${n(q)} 0 0 1 ${n(q)} ${n(-q)}z`
  );
}

/** The same rounded rectangle counter-clockwise (a hole with fill-rule nonzero). */
function rrectHole(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.min(r, w / 2, h / 2);
  return (
    `M${n(x + q)} ${n(y)}a${n(q)} ${n(q)} 0 0 0 ${n(-q)} ${n(q)}v${n(h - 2 * q)}` +
    `a${n(q)} ${n(q)} 0 0 0 ${n(q)} ${n(q)}h${n(w - 2 * q)}a${n(q)} ${n(q)} 0 0 0 ${n(q)} ${n(-q)}` +
    `v${n(-(h - 2 * q))}a${n(q)} ${n(q)} 0 0 0 ${n(-q)} ${n(-q)}z`
  );
}

/**
 * One finder (7×7 at x, y): a squared frame (outer 7×7, hole 5×5) whose four corners are drawn as
 * near-black L brackets and whose side middles are the charcoal `frame` tone, then the 3×3 eye:
 * a near-black pupil inside a thin red rim.
 */
function finder(
  x: number,
  y: number,
  c: { dark: string; light: string; eye: string; frame: string },
) {
  const ring = `M${x} ${y}h7v7h-7z` + `M${x + 1} ${y + 1}v5h5v-5z`;
  // Corner brackets: 2.5 modules along each side, 1 module thick.
  const L = 2.5;
  const br = [
    `M${x} ${y}h${L}v1h${-(L - 1)}v${L - 1}h-1z`,
    `M${x + 7} ${y}v${L}h-1v${-(L - 1)}h${-(L - 1)}v-1z`,
    `M${x} ${y + 7}v${-L}h1v${L - 1}h${L - 1}v1z`,
    `M${x + 7} ${y + 7}h${-L}v-1h${L - 1}v${-(L - 1)}h1z`,
  ].join('');
  const rim = 0.26;
  return (
    `<path d="${ring}" fill="${c.frame}"/>` +
    `<path d="${br}" fill="${c.dark}"/>` +
    `<path d="${rrect(x + 2, y + 2, 3, 3, 0.55)}" fill="${c.eye}"/>` +
    `<path d="${rrect(x + 2 + rim, y + 2 + rim, 3 - 2 * rim, 3 - 2 * rim, 0.22)}" fill="${c.dark}"/>`
  );
}

/** Styled QR code SVG for `text`. */
export function styledQr(text: string, opts: StyledQrOptions = {}): StyledQr {
  const wantLogo = !!opts.logo;
  const ecc = wantLogo ? 'H' : (opts.ecc ?? 'H');
  const qr = encode(text, { ecc, border: 0 });
  const N = qr.size;
  const W = N + 2 * QUIET;
  const dark = opts.theme === 'dark';
  const c = {
    light: dark ? QR_COLORS.dark : QR_COLORS.light,
    dark: dark ? QR_COLORS.light : QR_COLORS.dark,
    eye: opts.eyeColor ?? QR_COLORS.eye,
    // Inverted: the side middles stay clearly light (a light grey on black).
    frame: dark ? '#C9C6BF' : QR_COLORS.frame,
  };

  // Centre mark: an odd/even square matching N's parity so it sits on the module grid.
  let hole = 0;
  if (wantLogo) {
    hole = Math.round(N * 0.24);
    if ((N - hole) % 2) hole++;
  }
  const h0 = (N - hole) / 2;
  const inHole = (x: number, y: number) =>
    hole > 0 && x >= h0 && x < h0 + hole && y >= h0 && y < h0 + hole;
  const inFinder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= N - 7 && y < 7) || (x < 7 && y >= N - 7);

  const ALIGN = 4;
  const isAlignCentre = (x: number, y: number) =>
    qr.types[y]?.[x] === ALIGN &&
    qr.data[y]![x] &&
    qr.types[y]?.[x - 1] === ALIGN &&
    !qr.data[y]![x - 1] &&
    qr.types[y]?.[x + 1] === ALIGN &&
    !qr.data[y]![x + 1];
  const alignCentres: [number, number][] = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) if (isAlignCentre(x, y)) alignCentres.push([x, y]);
  const inAlign = (x: number, y: number) =>
    alignCentres.some(([ax, ay]) => Math.abs(x - ax) <= 2 && Math.abs(y - ay) <= 2);

  let dots = '';
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (!qr.data[y]![x] || inFinder(x, y) || inAlign(x, y) || inHole(x, y)) continue;
      // A zero-length line with round caps is a dot of diameter 2 × R_DOT (compact markup).
      dots += `M${x + QUIET + 0.5} ${y + QUIET + 0.5}h0`;
    }
  let align = '';
  for (const [ax, ay] of alignCentres) {
    if (inHole(ax, ay)) continue;
    const x = ax - 2 + QUIET;
    const y = ay - 2 + QUIET;
    align += rrect(x, y, 5, 5, 1.1) + rrectHole(x + 1, y + 1, 3, 3, 0.6) + dot(x + 2, y + 2, 0.5);
  }

  const parts: string[] = [];
  parts.push(`<path d="${rrect(0, 0, W, W, 1.4)}" fill="${c.light}"/>`);
  parts.push(
    `<path d="${dots}" fill="none" stroke="${c.dark}" stroke-width="${2 * R_DOT}" stroke-linecap="round"/>`,
  );
  if (align) parts.push(`<path d="${align}" fill="${c.dark}"/>`);
  parts.push(finder(QUIET, QUIET, c));
  parts.push(finder(QUIET + N - 7, QUIET, c));
  parts.push(finder(QUIET, QUIET + N - 7, c));
  if (hole > 0 && opts.logo) {
    const x = QUIET + h0;
    // Solid backing (the panel colour) with a thin dark keyline, then the mark inset.
    parts.push(`<path d="${rrect(x, x, hole, hole, 1)}" fill="${c.light}"/>`);
    parts.push(
      `<path d="${rrect(x + 0.35, x + 0.35, hole - 0.7, hole - 0.7, 0.8)}${rrectHole(x + 0.55, x + 0.55, hole - 1.1, hole - 1.1, 0.65)}" fill="${c.dark}"/>`,
    );
    const pad = 0.9;
    parts.push(
      `<image href="${esc(opts.logo)}" x="${n(x + pad)}" y="${n(x + pad)}" width="${n(hole - 2 * pad)}" height="${n(hole - 2 * pad)}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  }
  const a11y = opts.label ? `role="img" aria-label="${esc(opts.label)}"` : 'aria-hidden="true"';
  const cls = opts.className ? ` class="${esc(opts.className)}"` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}"${cls} ${a11y} shape-rendering="geometricPrecision" focusable="false">${parts.join('')}</svg>`;
  return { svg, modules: N, version: qr.version, ecc, logoShare: (hole * hole) / (N * N) };
}
