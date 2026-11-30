/**
 * Seven more wallpaper families (round 2): glitch-rgb, glitch-scan, terminal, wire, eye,
 * honeycomb, noise. Same composition rules as families.mjs: the top ~22 % (clock) and bottom
 * ~10 % (gesture bar) stay calm, the focus sits between ~30 % and ~80 % of the height, true black
 * wherever nothing is drawn. A renderer returns the SVG body, or { svg, light, finish } when part
 * of the image is smooth light (light.mjs: float, dithered, film grain, no banding).
 * Colours: near-black, the red eye, off-white; amber #F5B400 only as a small accent; green only in
 * the "online" palette (A.hot).
 */
import { geom } from './families.mjs';
import {
  beeImage,
  brackets,
  C,
  calmMask,
  clamp,
  F,
  f1,
  f2,
  f3,
  glow,
  glyphDefs,
  laser,
  lerp,
  measure,
  noise2,
  polar,
  smooth,
  text,
  vignetteMask,
  wordmark,
} from './lib.mjs';

const rgb01 = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255);

/** Filter that paints the source's luminance in `hex` (× k), alpha kept. */
function tintFilter(id, hex, k = 1.3) {
  const row = (c) => `${f3(c * 0.3 * k)} ${f3(c * 0.59 * k)} ${f3(c * 0.11 * k)} 0 0`;
  const [r, g, b] = rgb01(hex);
  return `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${row(r)}  ${row(g)}  ${row(b)}  0 0 0 1 0"/></filter>`;
}

const clipRect = (id, x, y, w, h) =>
  `<clipPath id="${id}"><rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/></clipPath>`;

function hexPath(cx, cy, r, rot = 30) {
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = ((60 * i + rot) * Math.PI) / 180;
    d += `${i ? 'L' : 'M'}${f1(cx + r * Math.cos(a))} ${f1(cy + r * Math.sin(a))}`;
  }
  return `${d}Z`;
}

const poly = (pts, close = false) =>
  `M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')}${close ? 'Z' : ''}`;

/** Monospace glyphs as <use>: { defs, adv, line(segments | string, x, y) }. */
const ASCII = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join('');
function monoSet(uid, size, font = F.mono) {
  const { defs, id } = glyphDefs(font, ASCII, size, `${uid('t')}_`);
  const adv = measure(font, 'M', size);
  const line = (str, x, y) => {
    let s = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === ' ') continue;
      s += `<use href="#${id(ch)}" x="${f1(x + i * adv)}" y="${f1(y)}"/>`;
    }
    return s;
  };
  return { defs, adv, line };
}

// ---- shared subject for the two new glitch series ------------------------------------------------

/** The thing being glitched: { svg, box: { y0, y1 } } (canvas px). */
function subject(ctx) {
  const { W, H, A, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const kind = o.subject ?? 'word';
  if (kind === 'word') {
    const lines = o.lines ?? ['GHOST', 'BEE_'];
    const size = (o.size ?? (g.land ? 200 : 240)) * u;
    const lh = size * 0.98;
    const y0 = g.cy - (lh * (lines.length - 1)) / 2 + size * 0.36;
    let svg = '';
    lines.forEach((l, i) => {
      const isLast = i === lines.length - 1 && l.endsWith('_');
      const word = isLast ? l.slice(0, -1) : l;
      const tw = measure(F.display, word, size, 0.06);
      const cw = isLast ? measure(F.display, '_', size, 0) : 0;
      const x = g.cx - (tw + cw + (isLast ? size * 0.06 : 0)) / 2;
      svg += text(F.display, word, { x, y: y0 + i * lh, size, tracking: 0.06, fill: C.fg });
      if (isLast)
        svg += text(F.display, '_', { x: x + tw + size * 0.06, y: y0 + i * lh, size, fill: A.hot });
    });
    return { svg, box: { y0: y0 - size * 0.85, y1: y0 + (lines.length - 1) * lh + size * 0.2 } };
  }
  if (kind === 'bee') {
    const bs = g.rf * (o.beeScale ?? 1.6);
    const look =
      o.look === 'color' ? ctx.bee.color : o.look === 'ghost' ? ctx.bee.ghost : ctx.bee.line;
    return {
      svg: beeImage(look, g.cx, g.cy, bs),
      box: { y0: g.cy - bs * 0.45, y1: g.cy + bs * 0.45 },
    };
  }
  if (kind === 'eye') {
    const r = g.rf * (o.eyeScale ?? 0.55);
    return {
      svg: `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(r)}" fill="none" stroke="${C.fg}" stroke-width="${f1(10 * u)}"/><circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(r * 0.36)}" fill="${A.hot}"/>`,
      box: { y0: g.cy - r * 1.1, y1: g.cy + r * 1.1 },
    };
  }
  if (kind === 'rings') {
    const r = g.rf * 0.8;
    let svg = '';
    for (let i = 0; i < 5; i++) {
      const rr = r * (1 - i * 0.17);
      svg += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(rr)}" fill="none" stroke="${i === 2 ? A.hot : C.fg}" stroke-width="${f1((i === 2 ? 9 : 4) * u)}" opacity="${i === 2 ? 1 : f3(0.85 - i * 0.12)}"/>`;
    }
    svg += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(r * 0.12)}" fill="${A.hot}"/>`;
    return { svg, box: { y0: g.cy - r * 1.05, y1: g.cy + r * 1.05 } };
  }
  if (kind === 'mark') {
    const size = (o.size ?? 118) * u;
    const wm = wordmark(g.cx, g.cy + size * 0.36, size, { anchor: 'middle', cursor: A.hot });
    const sub = text(F.mono, o.sub ?? 'NO SIGNAL', {
      x: g.cx,
      y: g.cy + size * 1.3,
      size: 30 * u,
      anchor: 'middle',
      tracking: 0.4,
      fill: C.muted,
    });
    return { svg: wm.svg + sub, box: { y0: g.cy - size * 0.8, y1: g.cy + size * 1.5 } };
  }
  if (kind === 'bars') {
    // a test card in brand colours: bars, a castellation strip, a pluge
    const x0 = g.land ? W * 0.28 : W * 0.1;
    const w = g.land ? W * 0.44 : W * 0.8;
    const h = g.rf * (g.land ? 1.3 : 1.15);
    const y0 = g.cy - h / 2;
    const cols = [C.fg, C.muted, C.dim, C.line2, o.amber ? C.amber : C.fg, A.hot, A.deep];
    const bw = w / cols.length;
    let svg = '';
    cols.forEach((c, i) => {
      svg += `<rect x="${f1(x0 + i * bw)}" y="${f1(y0)}" width="${f1(bw + 0.5)}" height="${f1(h * 0.66)}" fill="${c}" opacity="${c === C.fg && i === 4 ? 0.55 : 0.92}"/>`;
    });
    const n = 14;
    for (let i = 0; i < n; i++)
      svg += `<rect x="${f1(x0 + (i * w) / n)}" y="${f1(y0 + h * 0.68)}" width="${f1(w / n + 0.5)}" height="${f1(h * 0.08)}" fill="${i % 2 ? C.black : C.fg}" opacity=".85"/>`;
    const pl = [C.black, C.panel, C.line, C.black, C.fg];
    pl.forEach((c, i) => {
      svg += `<rect x="${f1(x0 + (i * w) / pl.length)}" y="${f1(y0 + h * 0.78)}" width="${f1(w / pl.length + 0.5)}" height="${f1(h * 0.22)}" fill="${c}" opacity="${c === C.fg ? 0.6 : 1}"/>`;
    });
    svg += `<rect x="${f1(x0)}" y="${f1(y0)}" width="${f1(w)}" height="${f1(h)}" fill="none" stroke="${C.line2}" stroke-width="${f1(2 * u)}"/>`;
    return { svg, box: { y0: y0 - 10 * u, y1: y0 + h + 10 * u } };
  }
  throw new Error(`glitch subject ${kind}`);
}

/** Noise blocks between the calm zones (shared by both glitch series). */
function noiseBlocks(ctx, n) {
  const { W, H, R, A } = ctx;
  const g = geom(W, H);
  let s = '';
  for (let i = 0; i < n; i++) {
    const bx = R.range(0, W);
    const by = R.range(g.top + H * 0.04, g.bot - H * 0.03);
    s += `<rect x="${f1(bx)}" y="${f1(by)}" width="${f1(R.range(10, 180) * g.u)}" height="${f1(R.range(2, 12) * g.u)}" fill="${R.chance(0.3) ? A.hot : C.dim}" opacity="${f3(R.range(0.08, 0.4))}"/>`;
  }
  return s;
}

// ---- 11 glitch-rgb: channel split, datamosh macroblocks, pixel-sort smears -----------------------

async function glitchRgb(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const sub = subject(ctx);
  const sid = uid('s');
  const fa = uid('fa');
  const fb = uid('fb');
  const second =
    o.chan === 'amber'
      ? C.amber
      : o.chan === 'white'
        ? C.muted
        : ctx.A.hot === C.fg
          ? C.line2
          : A.deep;
  let defs = `<defs><g id="${sid}">${sub.svg}</g>${tintFilter(fa, A.hot === C.fg ? C.red : A.hot)}${tintFilter(fb, second)}`;
  const dx = (o.split ?? 16) * u;
  const dy = (o.splitY ?? 0) * u;
  let s = '';
  let y = sub.box.y0 - 50 * u;
  const yEnd = sub.box.y1 + 50 * u;
  while (y < yEnd) {
    const hh = Math.min(R.range(o.minSlice ?? 8, o.maxSlice ?? 90) * u, yEnd - y);
    if (R.chance(o.mosh ?? 0.12)) {
      // datamosh: the band cut into macroblocks, each showing the subject from somewhere else
      const bs = R.range(o.block?.[0] ?? 24, o.block?.[1] ?? 72) * u;
      for (let bx = 0; bx < W; bx += bs) {
        if (R.chance(o.flat ?? 0.07)) {
          s += `<rect x="${f1(bx)}" y="${f1(y)}" width="${f1(bs)}" height="${f1(hh)}" fill="${R.chance(0.5) ? A.hot : C.fg}" opacity="${f3(R.range(0.08, 0.4))}"/>`;
          continue;
        }
        const ox = R.chance(0.6) ? R.gauss() * bs * 1.4 : 0;
        const oy = R.chance(0.3) ? R.gauss() * hh : 0;
        const bid = uid('k');
        defs += clipRect(bid, bx, y, bs + 0.6, hh + 0.6);
        s += `<g clip-path="url(#${bid})"><use href="#${sid}" x="${f1(ox - dx)}" y="${f1(oy)}" filter="url(#${fa})" opacity=".75"/><use href="#${sid}" x="${f1(ox)}" y="${f1(oy)}"/></g>`;
      }
    } else {
      const off = R.chance(o.rate ?? 0.3) ? R.gauss() * (o.amp ?? 50) * u : 0;
      const k = R.chance(o.wide ?? 0.2) ? R.range(1.6, 3.2) : 1;
      const cid = uid('c');
      defs += clipRect(cid, 0, y, W, hh + 0.6);
      s += `<g clip-path="url(#${cid})"><use href="#${sid}" x="${f1(off + dx * k)}" y="${f1(dy)}" filter="url(#${fb})" opacity=".7"/><use href="#${sid}" x="${f1(off - dx * k)}" y="${f1(-dy)}" filter="url(#${fa})" opacity=".8"/><use href="#${sid}" x="${f1(off)}"/></g>`;
    }
    y += hh;
  }
  // pixel-sort smears: a 2 px strip of the subject stretched up or down, fading out
  const lim0 = g.top + H * 0.05;
  const lim1 = g.bot - H * 0.05;
  const span = sub.box.y1 - sub.box.y0;
  for (let i = 0; i < (o.smears ?? 0); i++) {
    const ys = sub.box.y0 + span * R.range(0.2, 0.8);
    const down = !(o.up && R.chance(0.5));
    const L = R.range(o.smearLen?.[0] ?? 120, o.smearLen?.[1] ?? 420) * u;
    const a = Math.max(lim0, down ? ys : ys - L);
    const b = Math.min(lim1, down ? ys + L : ys);
    if (b - a < 20 * u) continue;
    const sw = R.range(0.06, 0.26) * W;
    const sx = R.range(W * 0.1, W * 0.9 - sw);
    const sc = (down ? b - ys : ys - a) / (2 * u);
    const cid = uid('c');
    const mid = uid('m');
    defs += `${clipRect(cid, sx, a, sw, b - a)}<linearGradient id="${mid}g" x1="0" y1="${f1(ys)}" x2="0" y2="${f1(down ? b : a)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${mid}g)"/></mask>`;
    s += `<g clip-path="url(#${cid})" mask="url(#${mid})"><use href="#${sid}" transform="translate(0 ${f1(ys)}) scale(1 ${f2(sc)}) translate(0 ${f1(-ys)})"/></g>`;
  }
  // sideways smears: a 2 px column stretched to the right, in a short band
  for (let i = 0; i < (o.hsmears ?? 0); i++) {
    const xs = R.range(W * 0.3, W * 0.62);
    const bh = R.range(14, 110) * u;
    const by = sub.box.y0 + R.range(0.1, 0.9) * span;
    const L = W - xs;
    const cid = uid('c');
    defs += clipRect(cid, xs, by, L, bh);
    s += `<g clip-path="url(#${cid})" opacity="${f3(R.range(0.5, 0.9))}"><use href="#${sid}" transform="translate(${f1(xs)} 0) scale(${f2(L / (2 * u))} 1) translate(${f1(-xs)} 0)"/></g>`;
  }
  defs += '</defs>';
  const m = uid('m');
  const ro =
    o.readout === false
      ? ''
      : text(
          F.mono,
          `R+${Math.round(o.split ?? 16)}  G+0  B-${Math.round(o.split ?? 16)}   FRAME 0x${R.int(256, 4095).toString(16).toUpperCase()} DROPPED`,
          {
            x: g.cx,
            y: Math.min(sub.box.y1 + 100 * u, g.bot - H * 0.05),
            size: 24 * u,
            anchor: 'middle',
            fill: C.dim,
          },
        );
  return `${defs}${calmMask(W, H, m, { top: 0.1, bottom: 0.3 })}<g mask="url(#${m})">${noiseBlocks(ctx, o.blocks ?? 30)}</g>${s}${ro}`;
}

// ---- 12 glitch-scan: CRT scanline tears, VHS tracking, noise blocks, on-screen display -----------

async function glitchScan(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const sub = subject(ctx);
  const sid = uid('s');
  const red = uid('r');
  let defs = `<defs><g id="${sid}">${sub.svg}</g>${tintFilter(red, A.hot === C.fg ? C.red : A.hot)}`;
  const top = sub.box.y0 - 70 * u;
  const bot = sub.box.y1 + 70 * u;
  const span = bot - top;
  // tear zones: [at (0..1 of the subject), kind, amp, height (0..1)]
  const tears = (
    o.tears ?? [
      [R.range(0.15, 0.4), 'wave', 60, 0.25],
      [R.range(0.55, 0.85), 'shear', 120, 0.12],
    ]
  ).map(([at, kind, amp, hh]) => ({
    y0: top + at * span,
    h: hh * span,
    kind,
    amp: amp * u,
    per: R.range(50, 140) * u,
    ph: R.range(0, Math.PI * 2),
  }));
  const offAt = (y) => {
    let off = 0;
    for (const t of tears) {
      const f = (y - t.y0) / t.h;
      if (f < 0 || f > 1) continue;
      if (t.kind === 'wave')
        off += t.amp * Math.sin(Math.PI * f) * Math.sin((y - t.y0) / t.per + t.ph);
      else if (t.kind === 'shear') off += t.amp * (1 - f) ** 1.5;
      else off += t.amp * (R.next() - 0.5) * 2 * Math.sin(Math.PI * f);
    }
    return off;
  };
  const cdx = (o.split ?? 10) * u;
  let s = '';
  let y = top;
  while (y < bot) {
    const inTear = tears.some((t) => y >= t.y0 - 2 && y <= t.y0 + t.h);
    let hh;
    if (inTear) hh = (o.fine ?? 4) * u;
    else {
      // up to the next tear (one slice for the quiet part)
      const next = Math.min(bot, ...tears.filter((t) => t.y0 > y).map((t) => t.y0));
      hh = Math.max(2, next - y);
    }
    const off = inTear ? offAt(y + hh / 2) : 0;
    const cid = uid('c');
    defs += clipRect(cid, 0, y, W, hh + 0.6);
    s += `<g clip-path="url(#${cid})"><use href="#${sid}" x="${f1(off + cdx)}" filter="url(#${red})" opacity=".5"/><use href="#${sid}" x="${f1(off)}"/></g>`;
    y += hh;
  }
  // CRT scanlines over the picture
  const pid = uid('p');
  const per = (o.scan ?? 6) * u;
  defs += `<pattern id="${pid}" x="0" y="0" width="${f1(W)}" height="${f1(per)}" patternUnits="userSpaceOnUse"><rect width="${f1(W)}" height="${f1(per * 0.38)}" fill="#000" opacity=".5"/></pattern>`;
  s += `<rect x="0" y="${f1(top)}" width="${W}" height="${f1(span)}" fill="url(#${pid})"/>`;
  // VHS snow along the tears, dropouts
  for (const t of tears) {
    const n = Math.round((o.snow ?? 140) * (t.h / span) * 3);
    for (let i = 0; i < n; i++) {
      const sy = t.y0 + R.range(0, t.h * 0.6);
      s += `<rect x="${f1(R.range(-20, W))}" y="${f1(sy)}" width="${f1(R.range(3, 46) * u)}" height="${f1(R.range(1.5, 3.5) * u)}" fill="${R.chance(0.12) ? A.hot : C.fg}" opacity="${f3(R.range(0.12, 0.6))}"/>`;
    }
    if (R.chance(0.7)) {
      const dy = t.y0 + R.range(0, t.h);
      s += `<rect x="${f1(R.range(0, W * 0.4))}" y="${f1(dy)}" width="${f1(R.range(0.2, 0.6) * W)}" height="${f1(2 * u)}" fill="${C.fg}" opacity=".55"/>`;
    }
  }
  defs += '</defs>';
  // on-screen display (VHS style), between the calm zones
  const osd = o.osd ?? ['play'];
  const os = 38 * u;
  const yTop = g.top + H * 0.055;
  const xl = W * 0.08;
  const xr = W * 0.92;
  let d = '';
  const col = C.fg;
  if (osd.includes('play')) {
    d += `<path d="M${f1(xl)} ${f1(yTop - os * 0.78)}L${f1(xl + os * 0.7)} ${f1(yTop - os * 0.39)}L${f1(xl)} ${f1(yTop)}Z" fill="${col}"/>`;
    d += text(F.monoB, 'PLAY', { x: xl + os * 1.1, y: yTop, size: os, fill: col, tracking: 0.1 });
  }
  if (osd.includes('rec')) {
    d += `<circle cx="${f1(xl + os * 0.38)}" cy="${f1(yTop - os * 0.38)}" r="${f1(os * 0.34)}" fill="${A.hot === C.fg ? C.red : A.hot}"/>`;
    d += text(F.monoB, 'REC', { x: xl + os * 1.1, y: yTop, size: os, fill: col, tracking: 0.1 });
  }
  if (osd.includes('pause')) {
    d += `<rect x="${f1(xl)}" y="${f1(yTop - os * 0.78)}" width="${f1(os * 0.22)}" height="${f1(os * 0.78)}" fill="${col}"/><rect x="${f1(xl + os * 0.42)}" y="${f1(yTop - os * 0.78)}" width="${f1(os * 0.22)}" height="${f1(os * 0.78)}" fill="${col}"/>`;
    d += text(F.monoB, 'PAUSE', { x: xl + os * 1.1, y: yTop, size: os, fill: col, tracking: 0.1 });
  }
  if (osd.includes('ch'))
    d += text(F.monoB, o.ch ?? 'CH 03', {
      x: xr,
      y: yTop,
      size: os,
      anchor: 'end',
      fill: col,
      tracking: 0.1,
    });
  if (osd.includes('time'))
    d += text(F.mono, o.time ?? 'SP 00:13:37', {
      x: xl,
      y: yTop + os * 1.5,
      size: os * 0.7,
      fill: C.muted,
      tracking: 0.1,
    });
  if (osd.includes('track')) {
    const ty = Math.min(bot + 70 * u, g.bot - H * 0.06);
    d += text(F.monoB, 'TRACKING', {
      x: g.cx,
      y: ty,
      size: os * 0.7,
      anchor: 'middle',
      fill: col,
      tracking: 0.3,
    });
    const n = 18;
    const bw = 22 * u;
    const x0 = g.cx - (n * bw * 1.4) / 2;
    const lit = R.int(4, 13);
    for (let i = 0; i < n; i++)
      d += `<rect x="${f1(x0 + i * bw * 1.4)}" y="${f1(ty + 24 * u)}" width="${f1(bw)}" height="${f1(16 * u)}" fill="${i === lit ? (A.hot === C.fg ? C.red : A.hot) : col}" opacity="${i === lit ? 1 : 0.35}"/>`;
  }
  const m = uid('m');
  const light = {
    layers: [
      // the hum bar: a wide soft lift that rolls through the picture
      {
        t: 'band',
        y: top + span * (o.hum ?? R.range(0.25, 0.75)),
        h: span * 0.09,
        c: C.fg,
        p: o.humP ?? 0.035,
        soft: 0,
      },
    ],
    grain: 0.25,
  };
  return {
    svg: `${defs}${calmMask(W, H, m, { top: 0.1, bottom: 0.3 })}<g mask="url(#${m})">${noiseBlocks(ctx, o.blocks ?? 24)}</g>${s}<g opacity=".9">${d}</g>`,
    light,
  };
}

// ---- 13 terminal: dense mono text columns, a cursor ----------------------------------------------

const SUBSYS = ['ghost', 'esim', 'dns', 'net', 'vault', 'lpa', 'radio', 'hive', 'sync', 'audit'];
const MSGS = [
  'profile ok',
  'trackers blocked: 0 left',
  'resolver dot://9.9.9.9',
  'cookies cleared',
  'uplink 24 ms',
  'location: off',
  'roaming eu ok',
  'imei hidden',
  'quiet mode on',
  'no analytics loaded',
  'link up, 5g sa',
  'apn ghost set',
  'clipboard wiped',
  'mic: blocked',
  'camera: blocked',
  'sensors: off',
  'key rotated',
  'session sealed',
  'ttl 30d',
  'ok',
];
const TOKENS2 = ['pid', 'uid', 'seq', 'crc', 'sig', 'ttl', 'id', 'cpu'];
const PHRASE = 'keep quiet. no trackers. no ads. ghost mode on. the eye is open. ';
const CMDS = [
  'ghostd',
  'esimd',
  'dnsproxy',
  'vaultd',
  'hive-sync',
  'netguard',
  'lpa-agent',
  'auditd',
];
const UNITS = [
  'ghost.service',
  'esim profile manager',
  'private dns (dot)',
  'network guard',
  'vault unlock',
  'sensor lock',
  'hive sync',
  'quiet hours',
  'lpa agent',
  'audit log',
];

/** Line generators: each returns [segments: [text, tone][]] for `n` lines of ≤ `cols` chars. */
const TERM = {
  log(R, n, cols) {
    let t = R.range(0, 40);
    return Array.from({ length: n }, () => {
      t += R.range(0.0001, 0.9);
      const hot = R.chance(0.04);
      const head = `[${t.toFixed(6).padStart(11)}] `;
      return [
        [head, 'dim'],
        [
          `${R.pick(SUBSYS)}: ${hot ? 'tracker blocked' : R.pick(MSGS)}`
            .padEnd(30)
            .slice(0, cols - head.length),
          hot ? 'hot' : 'mid',
        ],
        [
          ` ${R.pick(TOKENS2)}=${R.int(0, 0xffff).toString(16)}`.slice(
            0,
            Math.max(0, cols - head.length - 30),
          ),
          'dim',
        ],
      ];
    });
  },
  hex(R, n, cols) {
    let addr = R.int(0, 4096) * 16;
    let p = R.int(0, PHRASE.length);
    const wide = cols >= 76;
    return Array.from({ length: n }, () => {
      const bytes = [];
      for (let i = 0; i < 16; i++) {
        bytes.push(R.chance(0.6) ? PHRASE.charCodeAt(p++ % PHRASE.length) : R.int(0, 255));
      }
      const hx = bytes.map((b) => b.toString(16).padStart(2, '0'));
      const asc = bytes.map((b) => (b > 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
      const line = `${addr.toString(16).padStart(8, '0')}  ${hx.slice(0, 8).join(' ')}  ${hx.slice(8).join(' ')}`;
      addr += 16;
      const hot = R.chance(0.03);
      return wide
        ? [
            [line.slice(0, 10), 'dim'],
            [line.slice(10), hot ? 'hot' : 'mid'],
            [`  |${asc}|`, 'dim'],
          ]
        : [
            [line.slice(0, 10), 'dim'],
            [line.slice(10, cols), hot ? 'hot' : 'mid'],
          ];
    });
  },
  ps(R, n, cols) {
    const head = '  PID USER     %CPU %MEM  TIME+   COMMAND';
    const rows = [[[head.slice(0, cols), 'fg']]];
    for (let i = 1; i < n; i++) {
      const hot = R.chance(0.05);
      const row = `${String(R.int(100, 32000)).padStart(5)} ${R.pick(['ghost', 'root', 'system', 'bee', 'radio']).padEnd(8)} ${R.range(
        0,
        hot ? 9 : 2,
      )
        .toFixed(1)
        .padStart(
          4,
        )} ${R.range(0, 4).toFixed(1).padStart(4)}  ${R.int(0, 59)}:${String(R.int(0, 59)).padStart(2, '0')}.${R.int(10, 99)}  ${R.pick(CMDS)}`;
      rows.push([[row.slice(0, cols), hot ? 'hot' : R.chance(0.2) ? 'fg' : 'mid']]);
    }
    return rows;
  },
  boot(R, n, cols) {
    return Array.from({ length: n }, () => {
      const fail = R.chance(0.03);
      const msg = ` ${R.pick(['Started', 'Reached', 'Mounted', 'Listening on', 'Finished'])} ${R.pick(UNITS)}.`;
      return [
        ['[', 'dim'],
        [fail ? ' WAIT ' : '  OK  ', fail ? 'hot' : 'ok'],
        [']', 'dim'],
        [msg.slice(0, cols - 8), 'mid'],
      ];
    });
  },
  dense(R, n, cols) {
    const HX = '0123456789ABCDEF';
    return Array.from({ length: n }, () => {
      let s = '';
      while (s.length < cols) {
        s += R.chance(0.2)
          ? `${R.pick(SUBSYS)}=${R.int(0, 99)} `
          : `${Array.from({ length: R.int(2, 8) }, () => HX[R.int(0, 15)]).join('')} `;
      }
      return [[s.slice(0, cols), R.chance(0.03) ? 'hot' : R.chance(0.15) ? 'fg' : 'mid']];
    });
  },
};

async function terminal(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const mode = o.mode ?? 'log';
  const gid = uid('gl');
  let s = glow(gid, f1(10 * u), 1.4);
  let defs = '';
  const tone = {
    dim: [C.dim, 0.38],
    mid: [C.dim, 0.72],
    fg: [C.fg, 0.72],
    hot: [A.hot === C.fg ? C.red : A.hot, 0.95],
    ok: [ctx.A.hot === C.green ? C.green : C.fg, 0.8],
  };
  const writeLines = (T, lines, x, y0, lh, fade = 1) => {
    let out = '';
    lines.forEach((segs, li) => {
      let col = 0;
      const op = fade * (0.55 + 0.45 * Math.sin((li / lines.length) * Math.PI) ** 0.5);
      for (const [str, t] of segs) {
        const [fill, a] = tone[t];
        const body = T.line(str, x + col * T.adv, y0 + li * lh);
        if (body) out += `<g fill="${fill}" opacity="${f3(a * op)}">${body}</g>`;
        col += str.length;
      }
    });
    return out;
  };
  const y0 = H * (o.y0 ?? 0.26);
  const y1 = H * (o.y1 ?? 0.86);
  if (mode === 'prompt') {
    // minimal: a short session and a big blinking cursor
    const size = (o.size ?? 40) * u;
    const T = monoSet(uid, size, F.mono);
    defs += T.defs;
    const lh = size * 1.6;
    const x = W * 0.09;
    const lines = o.lines ?? [
      [
        ['ghost@bee', 'hot'],
        [':~$ ', 'dim'],
        ['esim --status', 'fg'],
      ],
      [['profile   ok', 'mid']],
      [['trackers  0', 'mid']],
      [['location  off', 'mid']],
      [],
      [
        ['ghost@bee', 'hot'],
        [':~$ ', 'dim'],
      ],
    ];
    const yb = g.cy - (lines.length * lh) / 2 + size;
    s += writeLines(T, lines, x, yb, lh);
    const cx = x + 14 * T.adv;
    const cy = yb + (lines.length - 1) * lh;
    s += `<rect x="${f1(cx)}" y="${f1(cy - size * 0.82)}" width="${f1(T.adv)}" height="${f1(size * 1.02)}" fill="${tone.hot[0]}" filter="url(#${gid})"/>`;
    return `<defs>${defs}</defs>${s}`;
  }
  const size = (o.size ?? 22) * u;
  const T = monoSet(uid, size, o.bold ? F.monoB : F.mono);
  defs += T.defs;
  const lh = size * (o.lh ?? 1.5);
  const margin = W * (g.land ? 0.05 : 0.065);
  const panes = o.panes ?? 1;
  const gut = 36 * u;
  const colW = (W - 2 * margin - (panes - 1) * gut) / panes;
  const cols = Math.floor(colW / T.adv);
  const n = Math.floor((y1 - y0) / lh);
  const modes = o.modes ?? [mode];
  let cursor = null;
  for (let p = 0; p < panes; p++) {
    const x = margin + p * (colW + gut);
    const pm = modes[p % modes.length];
    const lines = TERM[pm](R, n, cols);
    s += writeLines(T, lines, x, y0 + size, lh, p === 0 || !o.dimOthers ? 1 : 0.6);
    if (p > 0)
      s += `<rect x="${f1(x - gut / 2)}" y="${f1(y0 - lh)}" width="${f1(1.5 * u)}" height="${f1(y1 - y0 + lh)}" fill="${C.line2}"/>`;
    if (p === (o.cursorPane ?? 0)) {
      const li = o.cursorLine ?? R.int(Math.floor(n * 0.45), Math.floor(n * 0.7));
      const len = lines[li].reduce((a, [t]) => a + t.length, 0);
      cursor = [x + Math.min(cols - 1, len + 1) * T.adv, y0 + size + li * lh];
    }
  }
  if (o.status) {
    // a tmux-like status line under the panes
    const sy = y1 + lh * 0.9;
    s += `<rect x="0" y="${f1(sy - size * 1.05)}" width="${W}" height="${f1(size * 1.5)}" fill="${C.panel}"/>`;
    const segs = [
      ['[ghost] ', 'fg'],
      ['0:esim* ', 'hot'],
      ['1:dns  2:log  3:vault', 'mid'],
    ];
    s += writeLines(T, [segs], margin, sy, lh);
  }
  if (cursor) {
    s += `<rect x="${f1(cursor[0])}" y="${f1(cursor[1] - size * 0.8)}" width="${f1(T.adv)}" height="${f1(size)}" fill="${tone.hot[0]}" filter="url(#${gid})"/>`;
  }
  const mk = uid('m');
  const fadeMask = `<defs><linearGradient id="${mk}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="${f3(y0 / H - 0.01)}" stop-color="#fff" stop-opacity="0"/><stop offset="${f3(y0 / H + 0.06)}" stop-color="#fff"/><stop offset="${f3(y1 / H - 0.05)}" stop-color="#fff"/><stop offset="${f3(y1 / H + 0.04)}" stop-color="#fff" stop-opacity="${o.status ? 1 : 0}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${mk}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${mk}g)"/></mask></defs>`;
  let top = '';
  if (o.word) {
    const ws = 86 * u;
    const wm = wordmark(g.cx, g.cy + ws * 0.36, ws, { anchor: 'middle', cursor: tone.hot[0] });
    top += `<rect x="${f1(g.cx - wm.w / 2 - 48 * u)}" y="${f1(g.cy - ws * 0.8)}" width="${f1(wm.w + 96 * u)}" height="${f1(ws * 1.6)}" fill="${C.black}"/>${brackets(g.cx - wm.w / 2 - 48 * u, g.cy - ws * 0.8, wm.w + 96 * u, ws * 1.6, 24 * u, { color: tone.hot[0], sw: 3 * u })}${wm.svg}`;
  }
  return `<defs>${defs}</defs>${fadeMask}<g mask="url(#${mk})">${s}</g>${top}`;
}

// ---- 14 wire: wireframe terrain, ridges, tunnel, globe ------------------------------------------

function sun(ctx, cx, cy, r) {
  const { W, A, uid } = ctx;
  const g = geom(ctx.W, ctx.H);
  const sid = uid('sun');
  const gid = uid('gl');
  let cuts = '';
  for (let i = 0; i < 8; i++) {
    const y = cy - r * 0.08 - i * r * 0.12;
    cuts += `<rect x="0" y="${f1(y)}" width="${W}" height="${f1(Math.max(2, (8 - i) * 2.4 * g.u))}" fill="#000"/>`;
  }
  return `${glow(gid, f1(18 * g.u), 1.4)}<defs><linearGradient id="${sid}" x1="0" y1="${f1(cy - r)}" x2="0" y2="${f1(cy)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${A.hot}"/><stop offset="1" stop-color="${A.deep}"/></linearGradient><clipPath id="${sid}c"><rect x="0" y="0" width="${W}" height="${f1(cy)}"/></clipPath></defs><g clip-path="url(#${sid}c)"><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="url(#${sid})" filter="url(#${gid})"/>${cuts}</g>`;
}

async function wire(ctx) {
  const { W, H, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const mode = o.mode ?? 'terrain';
  const m = uid('m');
  const light = { layers: [], grain: 0.2 };
  let s = '';
  if (mode === 'terrain' || mode === 'wave' || mode === 'floor') {
    const N = noise2(`${ctx.seed}/wire`, { octaves: 4 });
    const f = Math.max(W, H * 0.46) * 0.9;
    const yh = H * (o.horizon ?? 0.45);
    const camH = (o.cam ?? 260) * u;
    const zNear = (f * camH) / (H * 0.93 - yh);
    const zFar = zNear * (o.depth ?? 16);
    const nz = o.rows ?? 44;
    const nx = o.cols ?? 44;
    const X = ((W / 2) * zNear * (o.span ?? 3.6)) / f;
    const amp = (o.amp ?? 380) * u;
    const sc = (o.scale ?? 900) * u;
    const hAt = (x, z) => {
      if (mode === 'floor') return 0;
      const valley = smooth(X * 0.05, X * (o.valley ?? 0.3), Math.abs(x));
      if (mode === 'wave')
        return (
          amp *
          0.35 *
          Math.sin(x / (sc * 0.35) + z / (sc * 0.8)) *
          Math.cos(z / (sc * 1.3)) *
          (0.4 + 0.6 * valley)
        );
      // flat near the camera, mountains towards the horizon
      const far = smooth(zNear * 1.6, zNear * 6, z);
      return amp * Math.max(0, N(x / sc + 7, z / sc) - 0.42) * 2.2 * valley * far;
    };
    const P = (x, z) => [g.cx + (f * x) / z, yh + (f * (camH - hAt(x, z))) / z];
    // z rows from far to near, evenly spaced in 1/z (screen space) so near rows are not sparse
    const zs = Array.from(
      { length: nz + 1 },
      (_, i) => 1 / lerp(1 / zFar, 1 / zNear, (i / nz) ** 1.25),
    );
    const xs = Array.from({ length: nx + 1 }, (_, j) => -X + (2 * X * j) / nx);
    if (o.sun !== false) s += sun(ctx, g.cx, yh + 2 * u, g.rf * (o.sunR ?? 0.62));
    const hotRow = o.hotRow ?? Math.floor(nz * 0.55);
    for (let i = 0; i < nz; i++) {
      const za = zs[i];
      const zb = zs[i + 1];
      let d = '';
      for (let j = 0; j < nx; j++) {
        const q = [P(xs[j], za), P(xs[j + 1], za), P(xs[j + 1], zb), P(xs[j], zb)];
        if (q.every((p) => p[0] < -50 || p[0] > W + 50)) continue;
        d += poly(q, true);
      }
      const near = i / nz;
      const hot = i === hotRow;
      s += `<path d="${d}" fill="#000" stroke="${hot ? A.hot : C.fg}" stroke-width="${f1((hot ? 2.6 : 1.3) * u)}" stroke-opacity="${hot ? 1 : f3(lerp(0.16, 0.62, near))}" stroke-linejoin="round"/>`;
    }
    s += laser(0, W, yh, { id: uid('l'), color: A.hot, deep: A.deep, thick: 2 * u, opacity: 0.8 });
    light.layers.push({
      t: 'band',
      y: yh,
      h: H * 0.025,
      c: A.hot,
      p: 0.08,
      x0: 0,
      x1: W,
      soft: 0.3,
    });
    return {
      svg: `${calmMask(W, H, m, { top: 0.05, bottom: 0.25 })}<g mask="url(#${m})">${s}</g>`,
      light,
    };
  }
  if (mode === 'ridge') {
    // stacked ridge lines, each one hiding the ones behind it
    const N = noise2(`${ctx.seed}/ridge`, { octaves: 3 });
    const n = o.rows ?? 46;
    const ya = H * (o.y0 ?? 0.33);
    const yb = H * (o.y1 ?? 0.8);
    const xa = W * (g.land ? 0.22 : 0.08);
    const xb = W * (g.land ? 0.78 : 0.92);
    const amp = (o.amp ?? 260) * u;
    const hot = o.hotRow ?? Math.floor(n * 0.62);
    for (let k = 0; k < n; k++) {
      const y = lerp(ya, yb, k / (n - 1));
      const pts = [];
      for (let x = xa; x <= xb + 0.1; x += 6 * u) {
        const t = (x - g.cx) / ((xb - xa) * (o.width ?? 0.22));
        const env = Math.exp(-t * t);
        const n1 = N(x / (90 * u), k * 0.55);
        const n2 = N(x / (22 * u) + 40, k * 1.3);
        pts.push([x, y - env * amp * (n1 ** 2.2 * 1.6 + n2 * 0.12) - n2 * 3 * u]);
      }
      const isHot = k === hot;
      const d = poly(pts);
      // fill between the ridge and its baseline: it hides the rows behind only where it rises
      s += `<path d="${d}L${f1(xb)} ${f1(y + 4 * u)}L${f1(xa)} ${f1(y + 4 * u)}Z" fill="#000"/><path d="${d}" fill="none" stroke="${isHot ? A.hot : C.fg}" stroke-width="${f1((isHot ? 3 : 1.8) * u)}" opacity="${isHot ? 1 : f3(lerp(0.45, 0.85, k / n))}" stroke-linejoin="round"/>`;
    }
    if (o.label !== false)
      s += text(F.mono, o.label ?? 'SIGNAL  /  GB-07  /  24 ms', {
        x: g.cx,
        y: yb + 110 * u,
        size: 24 * u,
        anchor: 'middle',
        tracking: 0.3,
        fill: C.dim,
      });
    return { svg: s, light };
  }
  if (mode === 'tunnel') {
    const n = o.rings ?? 28;
    const sides = o.sides ?? 0;
    const spokes = sides || 24;
    const R0 = W * (g.land ? 0.42 : 0.62);
    const bend = [(o.bend?.[0] ?? 0.08) * W, (o.bend?.[1] ?? -0.05) * H];
    const hot = o.hotRing ?? 7;
    const rings = [];
    for (let i = n; i >= 1; i--) {
      const z = 1 + (i - 1) * (o.dz ?? 0.42);
      const r = R0 / z;
      const k = 1 - 1 / z;
      const cx = g.cx + bend[0] * k;
      const cy = g.cy + bend[1] * k;
      const pts = Array.from({ length: spokes }, (_, j) =>
        polar(cx, cy, r, (360 * j) / spokes + (o.rot ?? (sides ? 180 / sides : 0))),
      );
      rings.push({ i, z, r, cx, cy, pts });
    }
    // spokes through the ring vertices
    for (let j = 0; j < spokes; j++)
      s += `<path d="${poly(rings.map((q) => q.pts[j]))}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.2 * u)}" opacity=".22"/>`;
    for (const q of rings) {
      const near = 1 / q.z;
      const isHot = q.i === hot;
      const shape = sides
        ? poly(q.pts, true)
        : `M${f1(q.cx - q.r)} ${f1(q.cy)}a${f1(q.r)} ${f1(q.r)} 0 1 0 ${f1(2 * q.r)} 0a${f1(q.r)} ${f1(q.r)} 0 1 0 ${f1(-2 * q.r)} 0`;
      s += `<path d="${shape}" fill="none" stroke="${isHot ? A.hot : C.fg}" stroke-width="${f1((isHot ? 3 : 1.4) * u)}" opacity="${isHot ? 1 : f3(clamp(0.1 + near * 0.8, 0, 0.8))}"/>`;
    }
    const far = rings[0];
    light.layers.push({ t: 'radial', x: far.cx, y: far.cy, r: far.r * 2.2, c: A.hot, p: 0.22 });
    s += `<circle cx="${f1(far.cx)}" cy="${f1(far.cy)}" r="${f1(6 * u)}" fill="${A.hot}"/>`;
    return {
      svg: `${calmMask(W, H, m, { top: 0.08, bottom: 0.22 })}<g mask="url(#${m})">${s}</g>`,
      light,
    };
  }
  if (mode === 'globe') {
    const Rg = g.rf * (o.scale ?? 0.92);
    const tilt = o.tilt ?? 0.42;
    const rot = o.rot ?? 0.6;
    const cx = g.cx;
    const cy = g.cy;
    const P = (lat, lon) => {
      const x = Math.cos(lat) * Math.sin(lon + rot);
      const y = Math.sin(lat);
      const z = Math.cos(lat) * Math.cos(lon + rot);
      const y2 = y * Math.cos(tilt) - z * Math.sin(tilt);
      const z2 = y * Math.sin(tilt) + z * Math.cos(tilt);
      return [cx + Rg * x, cy - Rg * y2, z2];
    };
    let front = '';
    let back = '';
    const trace = (pts) => {
      let cur = null;
      let vis = null;
      const flush = () => {
        if (cur && cur.length > 1) {
          if (vis) front += poly(cur);
          else back += poly(cur);
        }
      };
      for (const p of pts) {
        const v = p[2] > 0;
        if (v !== vis) {
          flush();
          cur = cur ? [cur[cur.length - 1]] : [];
          vis = v;
        }
        cur.push(p);
      }
      flush();
    };
    const D = Math.PI / 180;
    const step = o.grid ?? 15;
    for (let lat = -90 + step; lat < 90; lat += step)
      trace(Array.from({ length: 181 }, (_, i) => P(lat * D, i * 2 * D)));
    for (let lon = 0; lon < 360; lon += step)
      trace(Array.from({ length: 91 }, (_, i) => P((-90 + i * 2) * D, lon * D)));
    s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(Rg)}" fill="none" stroke="${C.line2}" stroke-width="${f1(2 * u)}"/>`;
    s += `<path d="${back}" fill="none" stroke="${C.fg}" stroke-width="${f1(1 * u)}" opacity=".1"/>`;
    s += `<path d="${front}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.4 * u)}" opacity=".5"/>`;
    // a route on a great circle between two places, lifted off the surface
    const [la, lo, lb, lo2] = o.route ?? [44.8, 20.5, 40.7, -74];
    const v = (lat, lon) => [
      Math.cos(lat * D) * Math.sin(lon * D),
      Math.sin(lat * D),
      Math.cos(lat * D) * Math.cos(lon * D),
    ];
    const a = v(la, lo);
    const b = v(lb, lo2);
    const om = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
    const rp = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const k1 = Math.sin((1 - t) * om) / Math.sin(om);
      const k2 = Math.sin(t * om) / Math.sin(om);
      const p = [0, 1, 2].map((c) => a[c] * k1 + b[c] * k2);
      const lift = 1 + 0.12 * Math.sin(Math.PI * t);
      const lat = Math.asin(p[1]);
      const lon = Math.atan2(p[0], p[2]);
      const q = P(lat, lon);
      rp.push([cx + (q[0] - cx) * lift, cy + (q[1] - cy) * lift, q[2]]);
    }
    const gid = uid('gl');
    s += `${glow(gid, f1(8 * u), 1.6)}<path d="${poly(rp)}" fill="none" stroke="${A.hot}" stroke-width="${f1(3 * u)}" filter="url(#${gid})"/>`;
    for (const p of [rp[0], rp[rp.length - 1]])
      s += `<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="${f1(9 * u)}" fill="${A.hot}" filter="url(#${gid})"/>`;
    if (o.orbit) {
      s += `<ellipse cx="${f1(cx)}" cy="${f1(cy)}" rx="${f1(Rg * 1.32)}" ry="${f1(Rg * 0.34)}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.2 * u)}" stroke-dasharray="${f1(3 * u)} ${f1(9 * u)}" opacity=".45" transform="rotate(-14 ${f1(cx)} ${f1(cy)})"/>`;
    }
    light.layers.push({
      t: 'radial',
      x: cx,
      y: cy,
      r: Rg * 0.8,
      ring: Rg * 1.0,
      c: A.hot,
      p: 0.035,
    });
    light.layers.push({
      t: 'radial',
      x: cx,
      y: cy,
      r: Rg * 0.06,
      ring: Rg * 1.04,
      c: A.hot,
      p: 0.12,
    });
    return { svg: s, light };
  }
  throw new Error(`wire: unknown mode ${mode}`);
}

// ---- 15 eye: the red-eye iris motif, minimal -----------------------------------------------------

function irisFibers(ctx, cx, cy, rp, rI, n, { hot, deep, fleck = false }) {
  const { R, u } = ctx;
  const buckets = ['', '', '', '', ''];
  let fl = '';
  for (let i = 0; i < n; i++) {
    const a = (360 * i) / n + R.range(-0.25, 0.25);
    const r0 = rp * R.range(1.02, 1.12);
    const r1 = rp + (rI - rp) * R.range(0.4, 1) ** 0.6;
    const [x0, y0] = polar(cx, cy, r0, a);
    const [x1, y1] = polar(cx, cy, r1, a + R.range(-1.2, 1.2));
    buckets[R.int(0, 4)] += `M${f1(x0)} ${f1(y0)}L${f1(x1)} ${f1(y1)}`;
    if (fleck && R.chance(0.012)) {
      const rr = lerp(rp * 1.3, rI * 0.8, R.next());
      const [fx, fy] = polar(cx, cy, rr, a);
      fl += `<circle cx="${f1(fx)}" cy="${f1(fy)}" r="${f1(R.range(2, 5) * u)}"/>`;
    }
  }
  const style = [
    [deep, 0.5],
    [deep, 0.8],
    [hot, 0.35],
    [hot, 0.6],
    [C.fg, 0.12],
  ];
  return (
    buckets
      .map(
        (d, i) =>
          `<path d="${d}" stroke="${style[i][0]}" stroke-width="${f1(1.2 * u)}" opacity="${style[i][1]}" fill="none"/>`,
      )
      .join('') + (fl ? `<g fill="${C.amber}" opacity=".85">${fl}</g>` : '')
  );
}

async function eyeFam(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const cx = g.cx;
  const cy = g.cy;
  const rI = g.rf * (o.scale ?? 0.6);
  const gid = uid('gl');
  let s = glow(gid, f1(12 * u), 1.5);
  const light = { layers: [], grain: 0.2 };
  const c2 = { ...ctx, u };
  const pupil = (rp, ring = true) =>
    `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rp)}" fill="#000"/>${ring ? `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rp)}" fill="none" stroke="${A.hot}" stroke-width="${f1(3 * u)}" filter="url(#${gid})"/>` : ''}`;
  const catch_ = (rp) =>
    `<rect x="${f1(cx + rp * 0.25)}" y="${f1(cy - rp * 0.62)}" width="${f1(rp * 0.22)}" height="${f1(rp * 0.3)}" rx="${f1(rp * 0.05)}" fill="${C.fg}" opacity=".8"/>`;
  const almond = (w, h) =>
    `M${f1(cx - w)} ${f1(cy)}Q${f1(cx)} ${f1(cy - h * 2)} ${f1(cx + w)} ${f1(cy)}Q${f1(cx)} ${f1(cy + h * 2)} ${f1(cx - w)} ${f1(cy)}Z`;
  switch (o.shape ?? 'iris') {
    case 'iris': {
      const rp = rI * (o.pupil ?? 0.34);
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 0.95, c: A.hot, p: 0.2 });
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 2, c: A.deep, p: 0.06 });
      s += irisFibers(c2, cx, cy, rp, rI, o.fibers ?? 1100, {
        hot: A.hot,
        deep: A.deep,
        fleck: o.fleck,
      });
      // collarette: a wavy ring around the pupil
      const pts = Array.from({ length: 241 }, (_, i) => {
        const a = (i * 360) / 240;
        const r =
          rp *
          1.62 *
          (1 +
            0.06 * Math.sin((a * 14 * Math.PI) / 180) +
            0.03 * Math.sin((a * 37 * Math.PI) / 180));
        return polar(cx, cy, r, a);
      });
      s += `<path d="${poly(pts, true)}" fill="none" stroke="${A.hot}" stroke-width="${f1(1.6 * u)}" opacity=".7"/>`;
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI)}" fill="none" stroke="${A.deep}" stroke-width="${f1(7 * u)}" opacity=".55"/><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI * 1.18)}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.2 * u)}" opacity=".22"/>`;
      s += pupil(rp) + catch_(rp);
      light.layers.push({ t: 'disc', x: cx, y: cy, r: rp });
      break;
    }
    case 'almond': {
      const w = g.rf * 1.05;
      const h = w * 0.3;
      const cid = uid('c');
      const rp = rI * 0.3;
      s += `<defs><clipPath id="${cid}"><path d="${almond(w, h)}"/></clipPath></defs>`;
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 0.8, c: A.hot, p: 0.16 });
      s += `<g clip-path="url(#${cid})">${irisFibers(c2, cx, cy, rp, rI * 0.75, 700, { hot: A.hot, deep: A.deep })}${pupil(rp)}</g>`;
      s += `<path d="${almond(w, h)}" fill="none" stroke="${C.fg}" stroke-width="${f1(2.4 * u)}" opacity=".85"/>`;
      for (let i = 1; i <= 4; i++)
        s += `<path d="M${f1(cx - w * (1 + i * 0.05))} ${f1(cy - h * i * 0.18)}Q${f1(cx)} ${f1(cy - h * (2 + i * 0.55))} ${f1(cx + w * (1 + i * 0.05))} ${f1(cy - h * i * 0.18)}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.2 * u)}" opacity="${f3(0.4 - i * 0.07)}"/>`;
      s += `<path d="M${f1(cx - w * 1.1)} ${f1(cy + h * 0.25)}Q${f1(cx)} ${f1(cy + h * 2.5)} ${f1(cx + w * 1.1)} ${f1(cy + h * 0.25)}" fill="none" stroke="${C.line2}" stroke-width="${f1(1.2 * u)}"/>`;
      s += catch_(rp);
      light.layers.push({ t: 'disc', x: cx, y: cy, r: rp });
      break;
    }
    case 'aperture': {
      const n = o.blades ?? 7;
      const ro = rI * (o.open ?? 0.42);
      const rot = o.rot ?? 12;
      const V = Array.from({ length: n }, (_, k) => polar(cx, cy, ro, rot + (360 * k) / n));
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI)}" fill="${C.panel}"/>`;
      light.layers.push({ t: 'radial', x: cx, y: cy, r: ro * 0.9, c: A.hot, p: 0.4 });
      let blades = '';
      for (let k = 0; k < n; k++) {
        const [ax, ay] = V[k];
        const [bx, by] = V[(k + 1) % n];
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy);
        // extend the edge beyond the next vertex until it meets the outer circle
        const ux = dx / len;
        const uy = dy / len;
        const px = bx - cx;
        const py = by - cy;
        const bq = px * ux + py * uy;
        const t = -bq + Math.sqrt(bq * bq - (px * px + py * py - rI * rI));
        blades += `M${f1(ax)} ${f1(ay)}L${f1(bx + ux * t)} ${f1(by + uy * t)}`;
      }
      s += `<path d="${poly(V, true)}" fill="#000"/>`;
      s += `<path d="${blades}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.6 * u)}" opacity=".55"/>`;
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI)}" fill="none" stroke="${C.fg}" stroke-width="${f1(2 * u)}" opacity=".6"/><circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI * 1.08)}" fill="none" stroke="${C.line2}" stroke-width="${f1(1.2 * u)}"/>`;
      for (let a = 0; a < 360; a += 3)
        s += `<path d="M${polar(cx, cy, rI * 1.1, a)
          .map(f1)
          .join(' ')}L${polar(cx, cy, rI * (a % 30 === 0 ? 1.16 : 1.13), a)
          .map(f1)
          .join(' ')}" stroke="${a % 30 === 0 ? C.fg : C.line2}" stroke-width="${f1(1.4 * u)}"/>`;
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(ro * 0.16)}" fill="${A.hot}" filter="url(#${gid})"/>`;
      break;
    }
    case 'rings': {
      const n = o.rings ?? 9;
      for (let i = 1; i <= n; i++) {
        const r = (rI * 1.25 * i) / n;
        const hot = i === (o.hotRing ?? 3);
        const dash = i % 3 === 0 ? ` stroke-dasharray="${f1(2 * u)} ${f1(10 * u)}"` : '';
        s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="none" stroke="${hot ? A.hot : C.fg}" stroke-width="${f1((hot ? 3 : 1.2) * u)}" opacity="${hot ? 1 : f3(0.5 - i * 0.035)}"${dash}${hot ? ` filter="url(#${gid})"` : ''}/>`;
      }
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 0.35, c: A.hot, p: 0.3 });
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI * 0.09)}" fill="${A.hot}" filter="url(#${gid})"/>`;
      break;
    }
    case 'grid': {
      // rows of closed eyes, one open
      const cw = (o.cell ?? 190) * u;
      const cols = Math.floor((W * 0.86) / cw);
      const rows = Math.floor((H * 0.56) / (cw * 0.72));
      const x0 = g.cx - ((cols - 1) * cw) / 2;
      const y0 = g.cy - ((rows - 1) * cw * 0.72) / 2;
      const open = [R.int(1, cols - 2), R.int(1, rows - 2)];
      let closed = '';
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x = x0 + c * cw;
          const y = y0 + r * cw * 0.72;
          const w = cw * 0.32;
          if (c === open[0] && r === open[1]) {
            s += `<path d="M${f1(x - w)} ${f1(y)}Q${f1(x)} ${f1(y - w * 0.8)} ${f1(x + w)} ${f1(y)}Q${f1(x)} ${f1(y + w * 0.8)} ${f1(x - w)} ${f1(y)}Z" fill="#000" stroke="${C.fg}" stroke-width="${f1(2 * u)}"/><circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(w * 0.3)}" fill="${A.hot}" filter="url(#${gid})"/>`;
            light.layers.push({ t: 'radial', x, y, r: w * 1.4, c: A.hot, p: 0.18 });
            continue;
          }
          closed += `M${f1(x - w)} ${f1(y)}Q${f1(x)} ${f1(y + w * 0.7)} ${f1(x + w)} ${f1(y)}`;
          for (let k = -2; k <= 2; k++) {
            const [lx, ly] = [x + k * w * 0.42, y + w * 0.35 * (1 - (k * k) / 6)];
            closed += `M${f1(lx)} ${f1(ly)}l${f1(k * 3 * u)} ${f1(12 * u)}`;
          }
        }
      s += `<path d="${closed}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.6 * u)}" opacity=".32" stroke-linecap="round"/>`;
      break;
    }
    case 'slit': {
      const rp = rI * 0.9;
      light.layers.push({
        t: 'radial',
        x: cx,
        y: cy,
        r: rI * 0.7,
        ry: rI * 1.1,
        c: A.hot,
        p: 0.22,
      });
      s += irisFibers(c2, cx, cy, rI * 0.12, rI, 600, { hot: A.hot, deep: A.deep });
      const sw = rI * 0.12;
      s += `<path d="M${f1(cx)} ${f1(cy - rp)}Q${f1(cx + sw * 2)} ${f1(cy)} ${f1(cx)} ${f1(cy + rp)}Q${f1(cx - sw * 2)} ${f1(cy)} ${f1(cx)} ${f1(cy - rp)}Z" fill="#000" stroke="${A.hot}" stroke-width="${f1(2.4 * u)}" filter="url(#${gid})"/>`;
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rI)}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.4 * u)}" opacity=".4"/>`;
      break;
    }
    case 'scan': {
      const rp = rI * 0.32;
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 0.9, c: A.hot, p: 0.14 });
      s += irisFibers(c2, cx, cy, rp, rI, 800, { hot: A.hot, deep: A.deep });
      s += pupil(rp) + catch_(rp);
      light.layers.push({ t: 'disc', x: cx, y: cy, r: rp });
      const b = rI * 1.25;
      s += brackets(cx - b, cy - b, 2 * b, 2 * b, 46 * u, { color: C.fg, sw: 2 * u, opacity: 0.7 });
      const ly = cy + rI * (o.at ?? 0.35);
      s += laser(cx - b * 1.15, cx + b * 1.15, ly, {
        id: uid('l'),
        color: A.hot,
        deep: A.deep,
        thick: 2.4 * u,
      });
      s += text(F.mono, o.label ?? 'IRIS  MATCH 0.998   ID GB-07', {
        x: cx,
        y: cy + b + 70 * u,
        size: 24 * u,
        anchor: 'middle',
        tracking: 0.2,
        fill: C.dim,
      });
      break;
    }
    case 'pixel': {
      // an iris of small squares on polar rings
      const rp = rI * 0.3;
      const cell = (o.cell ?? 11) * u;
      let a1 = '';
      let a2 = '';
      let a3 = '';
      const N = noise2(`${ctx.seed}/px`, { octaves: 3 });
      for (let r = rp * 1.1; r < rI; r += cell * 1.35) {
        const n = Math.floor((2 * Math.PI * r) / (cell * 1.35));
        for (let k = 0; k < n; k++) {
          const a = (360 * k) / n;
          const [x, y] = polar(cx, cy, r, a);
          const v = N(Math.cos((a * Math.PI) / 180) * 3 + 9, (r / rI) * 6);
          if (v < 0.35) continue;
          const sq = `M${f1(x - cell / 2)} ${f1(y - cell / 2)}h${f1(cell)}v${f1(cell)}h${f1(-cell)}Z`;
          const t = (r - rp) / (rI - rp);
          if (t < 0.35 && v > 0.5) a1 += sq;
          else if (v > 0.55) a2 += sq;
          else a3 += sq;
        }
      }
      light.layers.push({ t: 'radial', x: cx, y: cy, r: rI * 0.7, c: A.hot, p: 0.14 });
      s += `<path d="${a3}" fill="${C.fg}" opacity=".14"/><path d="${a2}" fill="${A.deep}" opacity=".85"/><path d="${a1}" fill="${A.hot}" opacity=".9"/>`;
      s += `<path d="M${f1(cx - rp)} ${f1(cy - rp)}h${f1(2 * rp)}v${f1(2 * rp)}h${f1(-2 * rp)}Z" fill="#000" stroke="${A.hot}" stroke-width="${f1(3 * u)}" filter="url(#${gid})"/>`;
      break;
    }
    case 'lid': {
      const w = g.rf * 1.05;
      const h = w * 0.3;
      const rp = rI * 0.3;
      const lidY = cy - h * (o.lid ?? 0.2);
      const cid = uid('c');
      s += `<defs><clipPath id="${cid}"><path d="${almond(w, h)}"/><rect x="0" y="${f1(lidY)}" width="0" height="0"/></clipPath><clipPath id="${cid}b"><rect x="0" y="${f1(lidY)}" width="${W}" height="${f1(H - lidY)}"/></clipPath></defs>`;
      light.layers.push({
        t: 'radial',
        x: cx,
        y: cy + h * 0.3,
        r: rI * 0.6,
        ry: rI * 0.35,
        c: A.hot,
        p: 0.16,
      });
      s += `<g clip-path="url(#${cid}b)"><g clip-path="url(#${cid})">${irisFibers(c2, cx, cy, rp, rI * 0.75, 700, { hot: A.hot, deep: A.deep })}${pupil(rp)}</g></g>`;
      const lid = `M${f1(cx - w)} ${f1(cy)}Q${f1(cx)} ${f1(lidY - h * 0.35)} ${f1(cx + w)} ${f1(cy)}`;
      light.layers.push({ t: 'disc', x: cx, y: cy, r: rp });
      s += `<path d="${lid}" fill="none" stroke="${C.fg}" stroke-width="${f1(3 * u)}"/>`;
      s += `<path d="M${f1(cx - w)} ${f1(cy)}Q${f1(cx)} ${f1(cy + h * 2)} ${f1(cx + w)} ${f1(cy)}" fill="none" stroke="${C.fg}" stroke-width="${f1(2 * u)}" opacity=".7"/>`;
      let lash = '';
      for (let k = 1; k < 16; k++) {
        const t = k / 16;
        const x = lerp(cx - w, cx + w, t);
        const y = (1 - t) ** 2 * cy + 2 * (1 - t) * t * (lidY - h * 0.35) + t ** 2 * cy;
        lash += `M${f1(x)} ${f1(y)}l${f1((t - 0.5) * 20 * u)} ${f1(26 * u * Math.sin(Math.PI * t))}`;
      }
      s += `<path d="${lash}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.6 * u)}" opacity=".6" stroke-linecap="round"/>`;
      break;
    }
    default:
      throw new Error(`eye: unknown shape ${o.shape}`);
  }
  return { svg: s, light };
}

// ---- 16 honeycomb: bee-hex in fine lines, a little honey ------------------------------------------

async function honeycomb(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const mode = o.mode ?? 'field';
  const r = (o.r ?? 34) * u;
  const hw = Math.sqrt(3) * r;
  const vh = 1.5 * r;
  const gid = uid('gl');
  let s = glow(gid, f1(10 * u), 1.4);
  const light = { layers: [], grain: 0.2 };
  const N = noise2(`${ctx.seed}/comb`, { octaves: 3 });
  const cells = [];
  const rows = Math.ceil(H / vh) + 2;
  const cols = Math.ceil(W / hw) + 2;
  // lens: cells pulled towards the focus (a fisheye), sizes shrink with distance
  const lens = mode === 'lens';
  for (let row = -1; row < rows; row++)
    for (let col = -1; col < cols; col++) {
      let x = col * hw + (row % 2 ? hw / 2 : 0);
      let y = row * vh;
      let rr = r;
      if (lens) {
        // a magnifier over the focus: ρ' = ρ (1 + 0.8 e^(−ρ/rf)) (monotonic, covers the canvas)
        const dx = x - g.cx;
        const dy = y - g.cy;
        const k = 1 + 0.8 * Math.exp(-Math.hypot(dx, dy) / g.rf);
        x = g.cx + dx * k;
        y = g.cy + dy * k;
        rr = r * k;
      }
      const d = Math.hypot(x - g.cx, (y - g.cy) * (g.land ? 1.4 : 0.72)) / g.rf;
      cells.push({ x, y, r: rr, d, n: N(x / (380 * u), y / (380 * u)), row, col });
    }
  const vm = uid('v');
  const m = uid('m');
  const wrap = (body) =>
    `${calmMask(W, H, m, { top: 0.08, bottom: 0.25 })}${vignetteMask(W, H, vm, { cy: g.cy / H, r: o.reach ?? 0.62, edge: 0 })}<g mask="url(#${m})"><g mask="url(#${vm})">${body}</g></g>`;
  const sw = f1((o.sw ?? 1.3) * u);
  const near = (c, k) => Math.hypot(c.x - g.cx, c.y - g.cy) < k;
  const lines = ['', '', '', ''];
  let honey = '';
  let hot = '';
  if (
    mode === 'field' ||
    mode === 'wall' ||
    mode === 'lens' ||
    mode === 'cluster' ||
    mode === 'scan' ||
    mode === 'bee'
  ) {
    const th = o.th ?? (mode === 'cluster' ? 0.5 : 0.2);
    const scanY = mode === 'scan' ? g.cy + g.rf * (o.at ?? 0.15) : 0;
    const honeyN = o.honey ?? 0;
    const hc = [g.cx + R.range(-0.4, 0.4) * g.rf, g.cy + R.range(-0.5, 0.5) * g.rf];
    for (const c of cells) {
      if (mode === 'cluster' && (c.n < th || c.d > 1.25)) continue;
      if (mode !== 'cluster' && c.n < th) continue;
      if (mode === 'bee' && near(c, g.rf * 0.6)) continue;
      const k = clamp(Math.floor((c.n - th) * 7), 0, 3);
      const d = hexPath(c.x, c.y, c.r * 0.97);
      if (
        honeyN &&
        Math.hypot(c.x - hc[0], c.y - hc[1]) < r * 2.2 * Math.sqrt(honeyN) &&
        R.chance(0.75)
      ) {
        honey += d;
        continue;
      }
      if (
        mode === 'scan' &&
        Math.abs(c.y - scanY) < r * 2.5 &&
        R.chance(0.7 - Math.abs(c.y - scanY) / (r * 5))
      ) {
        hot += d;
        continue;
      }
      if (mode !== 'scan' && c.d < 0.7 && R.chance(o.hotRate ?? 0.012)) {
        hot += d;
        continue;
      }
      lines[k] += d;
      if (mode === 'wall') lines[Math.max(0, k - 1)] += hexPath(c.x, c.y, c.r * 0.8);
    }
    lines.forEach((d, i) => {
      if (d)
        s += `<path d="${d}" fill="none" stroke="${C.fg}" stroke-width="${sw}" opacity="${f3(0.22 + i * 0.15)}" stroke-linejoin="round"/>`;
    });
    if (honey)
      s += `<path d="${honey}" fill="${C.amber}" fill-opacity=".14" stroke="${C.amber}" stroke-width="${f1(1.4 * u)}" opacity=".75"/>`;
    if (hot)
      s += `<path d="${hot}" fill="${A.hot}" fill-opacity=".12" stroke="${A.hot}" stroke-width="${f1(1.8 * u)}" filter="url(#${gid})"/>`;
    if (mode === 'scan') {
      s += laser(0, W, scanY, { id: uid('l'), color: A.hot, deep: A.deep, thick: 2 * u });
      light.layers.push({ t: 'band', y: scanY, h: r * 2.2, c: A.hot, p: 0.07, soft: 0.2 });
    }
    let top = '';
    if (mode === 'bee') {
      const R0 = g.rf * 0.5;
      top += `<path d="${hexPath(g.cx, g.cy, R0)}" fill="#000" stroke="${A.hot}" stroke-width="${f1(2.4 * u)}" filter="url(#${gid})"/><path d="${hexPath(g.cx, g.cy, R0 * 1.12)}" fill="none" stroke="${C.fg}" stroke-width="${sw}" opacity=".4"/>${beeImage(o.look === 'ghost' ? ctx.bee.ghost : ctx.bee.color, g.cx, g.cy, R0 * 1.25)}`;
      light.layers.push({ t: 'radial', x: g.cx, y: g.cy, r: R0 * 1.3, c: A.hot, p: 0.08 });
    }
    if (o.eye) {
      const c = cells.filter((q) => q.d < 0.3 && !near(q, 1)).sort((a, b) => a.d - b.d)[
        R.int(0, 3)
      ] ?? { x: g.cx, y: g.cy };
      top += `<path d="${hexPath(c.x, c.y, r * 0.97)}" fill="${A.hot}" fill-opacity=".2" stroke="${A.hot}" stroke-width="${f1(2.2 * u)}" filter="url(#${gid})"/><circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(r * 0.22)}" fill="${A.hot}"/>`;
      light.layers.push({ t: 'radial', x: c.x, y: c.y, r: r * 2.4, c: A.hot, p: 0.16 });
    }
    return { svg: wrap(s) + top, light };
  }
  if (mode === 'dots') {
    // only the vertices, and one route through the comb
    let dots = '';
    const seen = new Set();
    for (const c of cells) {
      if (c.d > 1.6) continue;
      for (let i = 0; i < 6; i++) {
        const a = ((60 * i + 30) * Math.PI) / 180;
        const x = c.x + c.r * Math.cos(a);
        const y = c.y + c.r * Math.sin(a);
        const key = `${Math.round(x)}/${Math.round(y)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        dots += `M${f1(x - 2.4 * u)} ${f1(y)}a${f1(2.4 * u)} ${f1(2.4 * u)} 0 1 0 ${f1(4.8 * u)} 0a${f1(2.4 * u)} ${f1(2.4 * u)} 0 1 0 ${f1(-4.8 * u)} 0`;
      }
    }
    s += `<path d="${dots}" fill="${C.fg}" opacity=".7"/>`;
    // the route: a walk along cell edges
    const c = cells.reduce((a, b) => (a.d < b.d ? a : b));
    let v = 0;
    const route = [];
    let x = c.x + c.r * Math.cos(Math.PI / 6);
    let y = c.y + c.r * Math.sin(Math.PI / 6);
    route.push([x, y]);
    for (let i = 0; i < (o.steps ?? 40); i++) {
      v = (v + (R.chance(0.5) ? 1 : 5)) % 6;
      const a = ((60 * v + 30) * Math.PI) / 180;
      x += r * Math.cos(a + Math.PI / 6) * 1;
      y += r * Math.sin(a + Math.PI / 6) * 1;
      route.push([x, y]);
    }
    s += `<path d="${poly(route)}" fill="none" stroke="${A.hot}" stroke-width="${f1(2.6 * u)}" stroke-linejoin="round" filter="url(#${gid})"/>`;
    const e = route[route.length - 1];
    s += `<circle cx="${f1(e[0])}" cy="${f1(e[1])}" r="${f1(8 * u)}" fill="${A.hot}" filter="url(#${gid})"/>`;
    light.layers.push({ t: 'radial', x: e[0], y: e[1], r: r * 3, c: A.hot, p: 0.12 });
    return { svg: wrap(s), light };
  }
  if (mode === 'iso') {
    // extruded hex prisms, drawn back to front
    const rr = (o.r ?? 46) * u;
    const sx = Math.sqrt(3) * rr;
    const sy = 1.5 * rr * 0.58;
    const n = Math.ceil((g.land ? W * 0.5 : W * 1.1) / sx);
    const m2 = Math.ceil((H * 0.5) / sy);
    const x0 = g.cx - (n * sx) / 2;
    const y0 = g.cy - (m2 * sy) / 2;
    const top = (x, y) => {
      const pts = [];
      for (let i = 0; i < 6; i++) {
        const a = ((60 * i + 30) * Math.PI) / 180;
        pts.push([x + rr * 0.96 * Math.cos(a), y + rr * 0.96 * Math.sin(a) * 0.58]);
      }
      return pts;
    };
    for (let j = 0; j < m2; j++)
      for (let i = 0; i < n; i++) {
        const x = x0 + i * sx + (j % 2 ? sx / 2 : 0);
        const yb = y0 + j * sy;
        const dd = Math.hypot((x - g.cx) / (g.rf * 1.1), (yb - g.cy) / (H * 0.24));
        if (dd > 1) continue;
        const nn = N(x / (300 * u), yb / (300 * u));
        const h = (nn * 2 - 0.4) * 120 * u * (1 - dd) ** 0.7;
        if (h < 4 * u) continue;
        const T = top(x, yb - h);
        const B = top(x, yb);
        const sides = [0, 1, 2].map((k) => poly([T[k], T[k + 1], B[k + 1], B[k]], true)).join('');
        const lit = nn > 0.72 && R.chance(0.35);
        const amber = !lit && o.honey && nn > 0.66 && R.chance(0.2);
        const op = f3(lerp(0.4, 0.95, 1 - dd));
        s += `<path d="${sides}" fill="#000" stroke="${C.fg}" stroke-width="${sw}" stroke-opacity="${op}"/><path d="${poly(T, true)}" fill="${lit ? A.hot : amber ? C.amber : '#000'}" fill-opacity="${lit ? 0.22 : amber ? 0.18 : 1}" stroke="${lit ? A.hot : amber ? C.amber : C.fg}" stroke-width="${f1((lit ? 1.8 : 1.1) * u)}" stroke-opacity="${lit || amber ? 1 : op}"/>`;
      }
    return {
      svg: `${calmMask(W, H, m, { top: 0.1, bottom: 0.25 })}<g mask="url(#${m})">${s}</g>`,
      light,
    };
  }
  throw new Error(`honeycomb: unknown mode ${mode}`);
}

// ---- 17 noise: film grain gradients, very dark ---------------------------------------------------

async function noiseFam(ctx) {
  const { W, H, A, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const cx = g.cx;
  const cy = g.cy;
  const L = [];
  let s = '';
  const p = o.p ?? 1;
  switch (o.shape ?? 'glow') {
    case 'glow':
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 0.75, c: A.hot, p: 0.26 * p });
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 1.6, c: A.deep, p: 0.08 * p });
      break;
    case 'eclipse': {
      const r = g.rf * 0.62;
      L.push({ t: 'radial', x: cx, y: cy, r: r * 0.05, ring: r * 1.01, c: A.hot, p: 0.55 * p });
      L.push({ t: 'radial', x: cx, y: cy, r: r * 0.35, ring: r, c: A.deep, p: 0.2 * p });
      L.push({ t: 'radial', x: cx, y: cy - r * 0.2, r: r * 1.6, c: A.deep, p: 0.07 * p });
      L.push({ t: 'disc', x: cx, y: cy, r });
      break;
    }
    case 'leak':
      L.push({
        t: 'radial',
        x: W * 1.02,
        y: cy - g.rf * 0.3,
        r: g.rf * 0.9,
        ry: g.rf * 1.6,
        c: A.hot,
        p: 0.3 * p,
      });
      L.push({
        t: 'radial',
        x: W * 1.05,
        y: cy - g.rf * 0.35,
        r: g.rf * 0.28,
        ry: g.rf * 0.6,
        c: o.amber ? C.amber : A.hot,
        p: 0.22 * p,
      });
      L.push({
        t: 'radial',
        x: -W * 0.05,
        y: cy + g.rf * 0.6,
        r: g.rf * 0.7,
        c: A.deep,
        p: 0.1 * p,
      });
      break;
    case 'beam':
      L.push({ t: 'beam', x: cx, w: 60 * u, y0: H * 0.2, y1: H * 0.9, c: A.hot, p: 0.3 * p });
      L.push({ t: 'beam', x: cx, w: 260 * u, y0: H * 0.18, y1: H * 0.92, c: A.deep, p: 0.12 * p });
      s += `<rect x="${f1(cx - 1 * u)}" y="${f1(H * 0.34)}" width="${f1(2 * u)}" height="${f1(H * 0.4)}" fill="${A.hot}" opacity=".55"/>`;
      break;
    case 'fog':
      L.push({
        t: 'fog',
        s: `${ctx.seed}/fog`,
        sc: 620 * u,
        th: o.th ?? 0.3,
        y0: H * 0.15,
        y1: H * 0.92,
        c: A.hot,
        p: 0.55 * p,
      });
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 1.3, c: A.deep, p: 0.05 * p });
      break;
    case 'horizon': {
      const y = H * (o.y ?? 0.62);
      L.push({ t: 'band', y: y - 30 * u, h: H * 0.045, c: A.hot, p: 0.24 * p, soft: 0.35 });
      L.push({ t: 'band', y: y - 120 * u, h: H * 0.12, c: A.deep, p: 0.09 * p, soft: 0.2 });
      s += `<rect x="${f1(W * 0.1)}" y="${f1(y)}" width="${f1(W * 0.8)}" height="${f1(1.5 * u)}" fill="${C.fg}" opacity=".45"/><rect x="0" y="${f1(y + 1.5 * u)}" width="${W}" height="${f1(H - y)}" fill="#000"/>`;
      L.push({ t: 'disc', x: cx, y: y + W * 40, r: W * 40 });
      break;
    }
    case 'static':
      L.push({ t: 'static', y0: H * 0.3, y1: H * 0.78, c: C.fg, p: 0.16 * p });
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 0.5, c: A.hot, p: 0.08 * p });
      s += `<rect x="${f1(cx - 220 * u)}" y="${f1(cy - 70 * u)}" width="${f1(440 * u)}" height="${f1(140 * u)}" fill="#000"/>${wordmark(cx, cy + 16 * u, 46 * u, { anchor: 'middle', cursor: A.hot }).svg}`;
      break;
    case 'ring':
      L.push({
        t: 'radial',
        x: cx,
        y: cy,
        r: g.rf * 0.09,
        ring: g.rf * 0.62,
        c: A.hot,
        p: 0.3 * p,
      });
      L.push({
        t: 'radial',
        x: cx,
        y: cy,
        r: g.rf * 0.3,
        ring: g.rf * 0.62,
        c: A.deep,
        p: 0.1 * p,
      });
      break;
    case 'dual':
      L.push({
        t: 'radial',
        x: cx - g.rf * 0.45,
        y: cy - g.rf * 0.35,
        r: g.rf * 0.6,
        c: A.hot,
        p: 0.22 * p,
      });
      L.push({
        t: 'radial',
        x: cx + g.rf * 0.5,
        y: cy + g.rf * 0.55,
        r: g.rf * 0.42,
        c: o.amber ? C.amberDeep : A.deep,
        p: 0.2 * p,
      });
      break;
    case 'eye':
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 0.22, c: A.hot, p: 0.35 * p, fall: 'exp' });
      L.push({ t: 'radial', x: cx, y: cy, r: g.rf * 1.2, c: A.deep, p: 0.06 * p });
      s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(12 * u)}" fill="${A.hot}"/>`;
      break;
    default:
      throw new Error(`noise: unknown shape ${o.shape}`);
  }
  return {
    svg: s,
    light: { layers: L, grain: o.grain ?? 0.42, env: o.env },
    finish: { lines: 0.03 },
  };
}

export const FAMILIES2 = {
  'glitch-rgb': glitchRgb,
  'glitch-scan': glitchScan,
  terminal,
  wire,
  eye: eyeFam,
  honeycomb,
  noise: noiseFam,
};
