/**
 * The ten wallpaper families. Each renderer takes a context (canvas size, seeded PRNG, accent,
 * geometry helper, bee mark URIs, variant options) and returns the SVG body (no <svg> wrapper).
 * Composition rules for every family: the top ~22 % (lock-screen clock) and the bottom ~10 % (nav
 * bar) stay calm (low detail via `calmMask`), the focus sits between ~30 % and ~80 % of the height,
 * and the canvas is true black wherever nothing is drawn (OLED).
 */
import {
  arc,
  beeImage,
  blur,
  brackets,
  C,
  calmMask,
  clamp,
  eye,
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

/** Canvas geometry: focal point, focus radius, unit scale, calm zone edges. */
export function geom(W, H) {
  const land = W > H;
  const u = Math.min(W, H) / 1440;
  return {
    land,
    u,
    cx: W / 2,
    cy: land ? H * 0.57 : H * 0.54,
    rf: land ? H * 0.3 : W * 0.4,
    top: H * 0.22,
    bot: H * 0.9,
  };
}

const HEX = '0123456789ABCDEF';
const TOKENS = [
  'esim.profile=ok',
  'net=lte',
  'sig=-71dBm',
  'ghost.mode=on',
  'trackers=0',
  'cookies=0',
  'dns=dot',
  'node=gb-07',
  'imei=****',
  'vpn=up',
  'eye=open',
  'lpa=ready',
  'roam=eu',
  'ttl=30d',
  'uplink=ok',
  'apn=ghost',
  'ping=24ms',
  'mode=quiet',
];

// ---- 1 rain: code rain + vertical terminal columns ------------------------------------------------

function rainColumns(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const chars = `${HEX}ghostbe`;
  const layers = o.layers ?? 3;
  let out = '';
  for (let L = 0; L < layers; L++) {
    const depth = layers === 1 ? 1 : L / (layers - 1); // 0 far … 1 near
    const size = o.size * g.u * lerp(0.55, 1, depth);
    const op = lerp(0.32, 1, depth);
    const { defs, id } = glyphDefs(F.mono, chars, size, uid('g'));
    const step = size * (o.spacing ?? 1.05);
    const lh = size * 1.22;
    const cols = Math.ceil(W / step);
    let body = '';
    let heads = '';
    const CN = noise2(`${ctx.seed}/cols${L}`, { octaves: 2 });
    for (let c = 0; c < cols; c++) {
      const colB = 0.3 + 0.7 * smooth(0.3, 0.7, CN(c / 9, L * 3.1));
      const streams = R.chance(o.density) ? (R.chance(0.35) ? 2 : 1) : 0;
      const taken = [];
      for (let s = 0; s < streams; s++) {
        const x = c * step + R.range(-1, 1) * size * 0.08;
        const len = R.int(o.minLen ?? 8, o.maxLen ?? 34);
        const headRow = R.int(Math.floor((g.top * 0.8) / lh), Math.floor((H * 1.02) / lh));
        // streams of one column never overlap (no doubled glyphs)
        if (taken.some(([a, b]) => headRow >= a - 2 && headRow - len + 1 <= b + 2)) continue;
        taken.push([headRow - len + 1, headRow]);
        const wordy = R.chance(0.08);
        for (let k = 0; k < len; k++) {
          const row = headRow - (len - 1 - k);
          const y = row * lh;
          if (y < 0 || y > H + lh) continue;
          const t = (k + 1) / len;
          const head = k === len - 1;
          const ch = wordy ? 'gh05tb33'[k % 8] : chars[R.int(0, 15)];
          const safe = /[0-9A-Fghstbe]/.test(ch) ? ch : '0';
          let fill = C.dim;
          let a = (0.08 + 0.62 * t ** 1.7) * op * colB;
          if (head) {
            fill = o.head === 'white' ? C.fg : A.hot;
            a = 0.95 * op;
            heads += `<use href="#${id(safe)}" x="${f1(x)}" y="${f1(y)}" fill="${fill}" opacity="${f3(a)}"/>`;
            continue;
          } else if (k >= len - 3) {
            fill = C.fg;
            a *= 0.9;
          } else if (R.chance(o.redRate ?? 0.03)) {
            fill = A.hot;
            a = Math.min(1, a * 1.4);
          }
          body += `<use href="#${id(safe)}" x="${f1(x)}" y="${f1(y)}" fill="${fill}" opacity="${f3(a)}"/>`;
        }
      }
    }
    const bl = L < layers - 1 && o.depthBlur !== false ? (layers - 1 - L) * 1.6 * g.u : 0;
    const fid = uid('b');
    const hid = uid('h');
    out += `<defs>${defs}</defs>${bl ? blur(fid, f2(bl)) : ''}${glow(hid, f1(size * 0.35), 1.6)}<g${bl ? ` filter="url(#${fid})"` : ''}>${body}<g filter="url(#${hid})">${heads}</g></g>`;
  }
  return out;
}

function termColumns(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const n = o.cols;
  const colW = W / n;
  const size = (o.size ?? 26) * g.u;
  let out = '';
  const hotCol = R.int(1, n - 2);
  for (let c = 0; c < n; c++) {
    const x = colW * c;
    if (c > 0)
      out += `<rect x="${f1(x)}" y="0" width="${f1(1.5 * g.u)}" height="${H}" fill="${C.line}" opacity=".9"/>`;
    const lines = Math.floor(colW / (size * 1.9));
    const colA = R.range(0.35, 1);
    for (let l = 0; l < lines; l++) {
      const lx = x + size * 1.15 + l * size * 1.9;
      const isHotLine = c === hotCol && l === Math.floor(lines / 2);
      if (!isHotLine && R.chance(0.35)) continue;
      // one long log line per text column, rotated to read bottom → top
      let s = '';
      while (measure(F.mono, s, size) < H * 1.1) {
        const tok = R.chance(0.25)
          ? Array.from({ length: 8 }, () => HEX[R.int(0, 15)]).join('')
          : R.pick(TOKENS);
        s += `${tok}  `;
      }
      const isHot = isHotLine;
      const a = isHot ? 0.95 : R.range(0.08, 0.34) * colA;
      const off = R.range(0, H * 0.4);
      out += text(F.mono, s, {
        x: lx,
        y: H + off,
        size,
        fill: isHot ? A.hot : R.chance(0.15) ? C.fg : C.dim,
        opacity: a,
        rotate: -90,
      });
    }
  }
  // cursor block + prompt in the hot column
  const cy = lerp(g.top + H * 0.1, g.bot - H * 0.1, R.range(0.3, 0.7));
  const cx = colW * hotCol + colW / 2;
  const id = uid('gl');
  out += `${glow(id, f1(10 * g.u), 1.2)}<rect x="${f1(cx - size * 0.45)}" y="${f1(cy)}" width="${f1(size * 0.9)}" height="${f1(size * 1.6)}" fill="${A.hot}" filter="url(#${id})"/>`;
  if (o.word) {
    const ws = (o.wordSize ?? 150) * g.u * (g.land ? 0.55 : 1);
    const wm = wordmark(0, 0, ws, { anchor: 'middle', cursor: A.hot });
    const wx = colW * (o.wordCol ?? n - 1) + colW / 2 + ws * 0.36;
    const wy = g.land ? g.cy : H * 0.56;
    out += `<g transform="translate(${f1(wx)} ${f1(wy)}) rotate(-90)"><rect x="${f1(-wm.w / 2 - 40)}" y="${f1(-ws * 1.05)}" width="${f1(wm.w + 80)}" height="${f1(ws * 1.35)}" fill="${C.black}"/>${wm.svg}</g>`;
  }
  return out;
}

async function rain(ctx) {
  const { W, H, uid, o, A } = ctx;
  const g = geom(W, H);
  const m = uid('m');
  const body = o.mode === 'term' ? termColumns(ctx) : rainColumns(ctx);
  let top = '';
  if (o.laser)
    top += laser(0, W, g.bot - H * 0.16, {
      id: uid('l'),
      color: A.hot,
      deep: A.deep,
      thick: 2 * g.u,
    });
  if (o.word && o.mode !== 'term') {
    const ws = 120 * g.u;
    const wm = wordmark(g.cx, g.cy + ws * 0.35, ws, { anchor: 'middle', cursor: A.hot });
    top += `<rect x="${f1(g.cx - wm.w / 2 - 50)}" y="${f1(g.cy - ws * 0.75)}" width="${f1(wm.w + 100)}" height="${f1(ws * 1.5)}" fill="${C.black}" opacity=".92"/>${brackets(g.cx - wm.w / 2 - 50, g.cy - ws * 0.75, wm.w + 100, ws * 1.5, 28 * g.u, { color: A.hot, sw: 3 * g.u })}${wm.svg}`;
  }
  if (o.bee) {
    const s = 300 * g.u;
    const id = uid('e');
    top += `${eye(g.cx, g.cy, s * 1.1, { id, color: A.hot, deep: A.deep, core: 0, glow: 0.6 })}<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(s * 0.62)}" fill="${C.black}" opacity=".9"/>${beeImage(ctx.bee.ghost, g.cx, g.cy, s)}`;
  }
  return `${calmMask(W, H, m, { top: o.mode === 'term' ? 0.22 : 0.1, bottom: 0.25 })}<g mask="url(#${m})">${body}</g>${top}`;
}

// ---- 2 hud: reticle, rings, readouts ----------------------------------------------------------------

async function hud(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const cx = g.cx + (o.dx ?? 0) * W;
  const cy = g.cy + (o.dy ?? 0) * H;
  const rf = g.rf * (o.scale ?? 1);
  const sw = 2 * g.u;
  const rot = o.rot ?? R.range(0, 360);
  let s = '';
  // crosshair hairlines
  const gap = rf * 0.18;
  s += `<path d="M0 ${f1(cy)}H${f1(cx - gap)}M${f1(cx + gap)} ${f1(cy)}H${W}M${f1(cx)} ${f1(g.top * 1.05)}V${f1(cy - gap)}M${f1(cx)} ${f1(cy + gap)}V${f1(g.bot)}" stroke="${C.line2}" stroke-width="${f1(1.5 * g.u)}" opacity=".7"/>`;
  // rings
  for (const [k, op] of o.rings ?? [
    [1, 0.55],
    [0.84, 0.35],
    [0.6, 0.45],
    [0.36, 0.3],
  ]) {
    s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rf * k)}" fill="none" stroke="${C.fg}" stroke-width="${f1(sw * 0.8)}" opacity="${op * 0.6}"/>`;
  }
  // tick ring
  let ticks = '';
  const nt = o.ticks ?? 120;
  for (let i = 0; i < nt; i++) {
    const a = rot + (i * 360) / nt;
    const long = i % 5 === 0;
    const [x0, y0] = polar(cx, cy, rf * 0.92, a);
    const [x1, y1] = polar(cx, cy, rf * (long ? 0.97 : 0.95), a);
    ticks += `M${f1(x0)} ${f1(y0)}L${f1(x1)} ${f1(y1)}`;
  }
  s += `<path d="${ticks}" stroke="${C.fg}" stroke-width="${f1(sw * 0.75)}" opacity=".42"/>`;
  // degree labels
  if (o.labels !== false) {
    for (let i = 0; i < 12; i++) {
      const a = i * 30;
      const [x, y] = polar(cx, cy, rf * 1.07, a + rot * 0);
      s += text(F.mono, String(a).padStart(3, '0'), {
        x,
        y: y + 9 * g.u,
        size: 24 * g.u,
        anchor: 'middle',
        fill: C.dim,
        opacity: 0.75,
      });
    }
  }
  // accent arcs
  const gid = uid('gl');
  s += glow(gid, f1(8 * g.u), 1.1);
  let arcs = '';
  for (let i = 0; i < (o.arcs ?? 3); i++) {
    const r = rf * R.pick([0.84, 0.6, 0.72, 1.0]);
    const a0 = R.range(0, 360);
    const a1 = a0 + R.range(18, 75);
    arcs += `<path d="${arc(cx, cy, r, a0, a1)}" fill="none" stroke="${A.hot}" stroke-width="${f1(sw * R.pick([2, 3, 4]))}" stroke-linecap="butt"/>`;
  }
  s += `<g filter="url(#${gid})">${arcs}</g>`;
  // dashed inner ring
  s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rf * 0.48)}" fill="none" stroke="${A.hot}" stroke-width="${f1(sw)}" stroke-dasharray="${f1(4 * g.u)} ${f1(14 * g.u)}" opacity=".55"/>`;
  // centre
  const center = o.center ?? 'eye';
  if (center === 'eye')
    s += eye(cx, cy, rf * 0.3, { id: uid('e'), color: A.hot, deep: A.deep, core: 0.07 });
  if (center === 'bee') {
    const bs = rf * 0.5;
    s += `${eye(cx, cy, rf * 0.34, { id: uid('e'), color: A.hot, deep: A.deep, core: 0, glow: 0.7 })}${beeImage(o.beeLook === 'color' ? ctx.bee.color : ctx.bee.ghost, cx, cy, bs)}`;
  }
  if (center === 'square') {
    const q = rf * 0.08;
    s += `<rect x="${f1(cx - q / 2)}" y="${f1(cy - q / 2)}" width="${f1(q)}" height="${f1(q)}" fill="${A.hot}"/>${brackets(cx - q * 2, cy - q * 2, q * 4, q * 4, q * 0.8, { color: C.fg, sw: sw, opacity: 0.8 })}`;
  }
  // target lock box
  if (o.lock) {
    const [tx, ty] = polar(cx, cy, rf * R.range(0.55, 0.8), R.range(20, 160));
    const b = 80 * g.u;
    s += `${brackets(tx - b / 2, ty - b / 2, b, b, 18 * g.u, { color: A.hot, sw: sw * 1.2 })}<circle cx="${f1(tx)}" cy="${f1(ty)}" r="${f1(5 * g.u)}" fill="${A.hot}"/>`;
    s += text(F.mono, `LOCK ${R.int(10, 99)}.${R.int(100, 999)}`, {
      x: tx + b * 0.7,
      y: ty - b * 0.4,
      size: 22 * g.u,
      fill: A.hot,
    });
  }
  // frame brackets + readouts
  const fx = W * 0.07;
  const fy0 = g.top + H * 0.035;
  const fy1 = g.bot - H * 0.04;
  s += brackets(fx, fy0, W - 2 * fx, fy1 - fy0, 46 * g.u, { color: C.fg, sw: sw, opacity: 0.55 });
  const rs = 24 * g.u;
  const rl = [
    `NODE GB-${String(R.int(1, 99)).padStart(2, '0')}`,
    `SIG -${R.int(60, 92)} dBm`,
    'TRK 0  CK 0',
  ];
  rl.forEach((t, i) => {
    s += text(F.mono, t, {
      x: fx + 24 * g.u,
      y: fy1 - 26 * g.u - (2 - i) * rs * 1.5,
      size: rs,
      fill: i === 2 ? A.hot : C.dim,
      opacity: 0.9,
    });
  });
  const rr = [
    `AZ ${String(Math.round(rot) % 360).padStart(3, '0')}`,
    `R ${f1(R.range(1, 9))} km`,
    o.word ? '' : 'GHOST MODE',
  ];
  rr.forEach((t, i) => {
    if (t)
      s += text(F.mono, t, {
        x: W - fx - 24 * g.u,
        y: fy1 - 26 * g.u - (2 - i) * rs * 1.5,
        size: rs,
        anchor: 'end',
        fill: C.dim,
        opacity: 0.9,
      });
  });
  if (o.word) {
    const wm = wordmark(W - fx - 24 * g.u, fy1 - 26 * g.u, 40 * g.u, {
      anchor: 'end',
      cursor: A.hot,
    });
    s += wm.svg;
  }
  const m = uid('m');
  return `${calmMask(W, H, m, { top: 0.15, bottom: 0.4, topEnd: 0.2 })}<g mask="url(#${m})">${s}</g>`;
}

// ---- 3 hex: grids, perspective floors, concentric hexes ---------------------------------------------

function hexPath(cx, cy, r, rot = 30) {
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = ((60 * i + rot) * Math.PI) / 180;
    d += `${i ? 'L' : 'M'}${f1(cx + r * Math.cos(a))} ${f1(cy + r * Math.sin(a))}`;
  }
  return `${d}Z`;
}

async function hex(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const m = uid('m');
  let s = '';
  const gid = uid('gl');
  s += glow(gid, f1(14 * g.u), 1.4);
  if (o.mode === 'concentric') {
    const n = o.rings ?? 14;
    for (let i = 1; i <= n; i++) {
      const r = (g.rf * 1.25 * i) / n;
      const hot = i === (o.hotRing ?? n - 3);
      s += `<path d="${hexPath(g.cx, g.cy, r, o.rot ?? 30)}" fill="none" stroke="${hot ? A.hot : C.fg}" stroke-width="${f1((hot ? 3 : 1.5) * g.u)}" opacity="${hot ? 1 : f3(0.12 + 0.4 * (1 - i / n))}"${hot ? ` filter="url(#${gid})"` : ''}/>`;
    }
    s += eye(g.cx, g.cy, g.rf * 0.16, { id: uid('e'), color: A.hot, deep: A.deep, core: 0.12 });
    return `${calmMask(W, H, m)}<g mask="url(#${m})">${s}</g>`;
  }
  const N = noise2(`${ctx.seed}/hex`, { octaves: 3 });
  const r = o.r * g.u;
  const hw = Math.sqrt(3) * r;
  const vh = 1.5 * r;
  const buckets = Array.from({ length: 8 }, () => '');
  let hot = '';
  let warm = '';
  let white = '';
  const proj = o.mode === 'floor';
  const horizon = H * (o.horizon ?? 0.4);
  const f = W * 0.9;
  const cam = (o.cam ?? 380) * g.u;
  const project = (x, z) => [g.cx + (f * x) / z, horizon + (f * cam) / z];
  const zNear = (f * cam) / (H * 1.02 - horizon);
  const rows = proj ? 46 : Math.ceil(H / vh) + 2;
  const cols = proj ? 60 : Math.ceil(W / hw) + 2;
  for (let row = 0; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      let px = col * hw + (row % 2 ? hw / 2 : 0);
      let py = row * vh;
      if (proj) {
        px -= (cols * hw) / 2;
        py += zNear;
      }
      const n = N(px / (o.scale ?? 520) / g.u, py / (o.scale ?? 520) / g.u);
      let d;
      let fade = 1;
      let sx = px;
      let sy = py;
      if (proj) {
        const pts = [];
        for (let i = 0; i < 6; i++) {
          const a = ((60 * i + 30) * Math.PI) / 180;
          pts.push(project(px + r * 0.94 * Math.cos(a), py + r * 0.94 * Math.sin(a)));
        }
        [sx, sy] = project(px, py);
        if (sy > H + 50 || sx < -200 || sx > W + 200) continue;
        d = `M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')}Z`;
        fade = smooth(horizon + H * 0.01, horizon + H * 0.3, sy);
        if (fade < 0.03) continue;
        const hotN = n > (o.hot ?? 0.62);
        if (hotN && R.chance(0.6)) hot += d;
        else buckets[Math.min(7, Math.floor(fade * 6))] += d;
        continue;
      } else {
        d = hexPath(px, py, r * 0.93);
      }
      const v = clamp((n - 0.3) / 0.45, 0, 1) * fade;
      if (v < 0.04) continue;
      if (n > (o.hot ?? 0.68) && R.chance(o.hotRate ?? 0.5)) hot += d;
      else if (n > (o.hot ?? 0.68) - 0.05 && R.chance(0.35)) warm += d;
      else if (R.chance(o.whiteRate ?? 0.006)) white += d;
      else buckets[Math.min(7, Math.floor(v * 8))] += d;
    }
  }
  buckets.forEach((d, i) => {
    if (d)
      s += `<path d="${d}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.4 * g.u)}" opacity="${f3(0.05 + i * 0.05)}"/>`;
  });
  if (warm)
    s += `<path d="${warm}" fill="${A.deep}" fill-opacity=".22" stroke="${A.deep}" stroke-width="${f1(1.5 * g.u)}" opacity=".9"/>`;
  if (hot)
    s += `<path d="${hot}" fill="${A.hot}" fill-opacity=".14" stroke="${A.hot}" stroke-width="${f1(2.2 * g.u)}" filter="url(#${gid})"/>`;
  if (white)
    s += `<path d="${white}" fill="${C.fg}" fill-opacity=".1" stroke="${C.fg}" stroke-width="${f1(1.6 * g.u)}" opacity=".8"/>`;
  if (proj) {
    s += laser(0, W, horizon, {
      id: uid('l'),
      color: A.hot,
      deep: A.deep,
      thick: 2 * g.u,
      opacity: 0.9,
    });
  }
  let top = '';
  if (o.bee) {
    const bs = 330 * g.u;
    top += `<path d="${hexPath(g.cx, g.cy, bs * 0.72)}" fill="${C.black}" stroke="${A.hot}" stroke-width="${f1(3 * g.u)}" filter="url(#${gid})"/>${beeImage(ctx.bee.color, g.cx, g.cy, bs * 0.95)}`;
  }
  const vm = uid('v');
  return `${calmMask(W, H, m, { top: 0.1 })}${proj ? '' : vignetteMask(W, H, vm, { cy: geom(W, H).cy / H, r: 0.7, edge: 0.15 })}<g mask="url(#${m})"><g${proj ? '' : ` mask="url(#${vm})"`}>${s}</g></g>${top}`;
}

// ---- 4 radar: rings, sweep, blips --------------------------------------------------------------------

async function radar(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const cx = g.cx + (o.dx ?? 0) * W;
  const cy = o.horizon ? H * 1.02 : g.cy + (o.dy ?? 0) * H;
  const rf = o.horizon ? H * 0.72 : g.rf * (o.scale ?? 1.08);
  let s = '';
  const n = o.rings ?? 5;
  for (let i = 1; i <= n; i++) {
    s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1((rf * i) / n)}" fill="none" stroke="${C.fg}" stroke-width="${f1(1.5 * g.u)}" opacity="${f3(i === n ? 0.45 : 0.2)}"/>`;
  }
  let spokes = '';
  for (let a = 0; a < 360; a += o.spokes ?? 30) {
    const [x, y] = polar(cx, cy, rf, a);
    spokes += `M${f1(cx)} ${f1(cy)}L${f1(x)} ${f1(y)}`;
  }
  s += `<path d="${spokes}" stroke="${C.fg}" stroke-width="${f1(1.2 * g.u)}" opacity=".12"/>`;
  let ticks = '';
  for (let a = 0; a < 360; a += 2) {
    const [x0, y0] = polar(cx, cy, rf, a);
    const [x1, y1] = polar(cx, cy, rf + (a % 10 === 0 ? 22 : 10) * g.u, a);
    ticks += `M${f1(x0)} ${f1(y0)}L${f1(x1)} ${f1(y1)}`;
  }
  s += `<path d="${ticks}" stroke="${C.fg}" stroke-width="${f1(1.4 * g.u)}" opacity=".35"/>`;
  // sweep wedge: stacked wedges that all end at the sweep line (no seams), denser near it
  const sweep = o.sweep ?? R.range(0, 360);
  const wedge = o.wedge ?? 80;
  let fan = '';
  const NW = 36;
  for (let i = 1; i <= NW; i++) {
    const span = wedge * (i / NW) ** 1.6;
    const [x0, y0] = polar(cx, cy, rf, sweep - span);
    const [x1, y1] = polar(cx, cy, rf, sweep);
    fan += `<path d="M${f1(cx)} ${f1(cy)}L${f1(x0)} ${f1(y0)}A${f1(rf)} ${f1(rf)} 0 0 1 ${f1(x1)} ${f1(y1)}Z"/>`;
  }
  s += `<g fill="${A.deep}" fill-opacity="${o.horizon ? 0.014 : 0.024}">${fan}</g>`;
  const gid = uid('gl');
  const [lx, ly] = polar(cx, cy, rf, sweep);
  s += `${glow(gid, f1(6 * g.u), 1.4)}<path d="M${f1(cx)} ${f1(cy)}L${f1(lx)} ${f1(ly)}" stroke="${A.hot}" stroke-width="${f1(3 * g.u)}" filter="url(#${gid})"/>`;
  // blips
  const nb = o.blips ?? 7;
  for (let i = 0; i < nb; i++) {
    const a = R.range(0, 360);
    const rr = rf * R.range(0.18, 0.95);
    const [bx, by] = polar(cx, cy, rr, a);
    if (by < g.top + 40 || by > g.bot - 40 || bx < 40 || bx > W - 40) continue;
    const behind = (((sweep - a) % 360) + 360) % 360;
    const fresh = behind < wedge * 1.6 ? 1 - behind / (wedge * 1.6) : 0.12;
    const hotb = fresh > 0.3;
    s += `<circle cx="${f1(bx)}" cy="${f1(by)}" r="${f1(7 * g.u)}" fill="${hotb ? A.hot : C.fg}" opacity="${f3(0.35 + 0.65 * fresh)}"${hotb ? ` filter="url(#${gid})"` : ''}/>`;
    if (hotb) {
      s += `<circle cx="${f1(bx)}" cy="${f1(by)}" r="${f1(22 * g.u)}" fill="none" stroke="${A.hot}" stroke-width="${f1(1.5 * g.u)}" opacity="${f3(0.6 * fresh)}"/>`;
      s += text(F.mono, `T-${String(R.int(1, 99)).padStart(2, '0')}`, {
        x: bx + 30 * g.u,
        y: by - 14 * g.u,
        size: 22 * g.u,
        fill: A.hot,
        opacity: 0.9,
      });
    }
  }
  // bearing labels
  if (!o.horizon) {
    for (const [a, l] of [
      [0, 'N'],
      [90, 'E'],
      [180, 'S'],
      [270, 'W'],
    ]) {
      const [x, y] = polar(cx, cy, rf + 52 * g.u, a);
      s += text(F.monoB, l, { x, y: y + 10 * g.u, size: 28 * g.u, anchor: 'middle', fill: C.dim });
    }
  }
  const center = o.center ?? 'dot';
  if (center === 'dot')
    s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(9 * g.u)}" fill="${A.hot}"/>`;
  if (center === 'bee') {
    const bs = rf * 0.36;
    s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(bs * 0.55)}" fill="${C.black}"/>${beeImage(ctx.bee.color, cx, cy, bs)}`;
  }
  if (o.readout) {
    const x = W * 0.08;
    const y = g.bot - H * 0.05;
    s += text(F.mono, `SCAN ${String(Math.round(sweep) % 360).padStart(3, '0')}°  CONTACTS ${nb}`, {
      x,
      y,
      size: 26 * g.u,
      fill: C.dim,
    });
  }
  const m = uid('m');
  return `${calmMask(W, H, m, { top: 0.14, bottom: 0.35 })}<g mask="url(#${m})">${s}</g>`;
}

// ---- 5 topo: contour lines (marching squares) --------------------------------------------------------

function contours(field, gw, gh, cell, level) {
  // marching squares → segments → chained polylines
  const segs = [];
  const v = (x, y) => field[y * gw + x];
  const interp = (x0, y0, v0, x1, y1, v1) => {
    const t = (level - v0) / (v1 - v0 || 1e-9);
    return [(x0 + (x1 - x0) * t) * cell, (y0 + (y1 - y0) * t) * cell];
  };
  for (let y = 0; y < gh - 1; y++) {
    for (let x = 0; x < gw - 1; x++) {
      const a = v(x, y);
      const b = v(x + 1, y);
      const c = v(x + 1, y + 1);
      const d = v(x, y + 1);
      const idx =
        (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const top = () => interp(x, y, a, x + 1, y, b);
      const right = () => interp(x + 1, y, b, x + 1, y + 1, c);
      const bottom = () => interp(x, y + 1, d, x + 1, y + 1, c);
      const left = () => interp(x, y, a, x, y + 1, d);
      const map = {
        1: [[left, bottom]],
        2: [[bottom, right]],
        3: [[left, right]],
        4: [[top, right]],
        5: [
          [left, top],
          [bottom, right],
        ],
        6: [[top, bottom]],
        7: [[left, top]],
        8: [[left, top]],
        9: [[top, bottom]],
        10: [
          [left, bottom],
          [top, right],
        ],
        11: [[top, right]],
        12: [[left, right]],
        13: [[bottom, right]],
        14: [[left, bottom]],
      };
      for (const [p, q] of map[idx]) segs.push([p(), q()]);
    }
  }
  // chain
  const key = (p) => `${Math.round(p[0] * 4)},${Math.round(p[1] * 4)}`;
  const ends = new Map();
  const used = new Uint8Array(segs.length);
  segs.forEach((sg, i) => {
    for (const p of sg) {
      const k = key(p);
      const l = ends.get(k);
      if (l) l.push(i);
      else ends.set(k, [i]);
    }
  });
  let d = '';
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [segs[i][0], segs[i][1]];
    for (const dir of [1, 0]) {
      for (;;) {
        const tip = dir ? line[line.length - 1] : line[0];
        const cand = (ends.get(key(tip)) ?? []).find((j) => !used[j]);
        if (cand === undefined) break;
        used[cand] = 1;
        const [p, q] = segs[cand];
        const nxt = key(p) === key(tip) ? q : p;
        if (dir) line.push(nxt);
        else line.unshift(nxt);
      }
    }
    // light smoothing by skipping every other point on long lines
    d += `M${line
      .map((p, k) => (k % 2 === 0 || k === line.length - 1 ? `${f1(p[0])} ${f1(p[1])}` : null))
      .filter(Boolean)
      .join('L')}`;
  }
  return d;
}

async function topo(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const cell = 6 * g.u;
  const gw = Math.ceil(W / cell) + 1;
  const gh = Math.ceil(H / cell) + 1;
  const N = noise2(`${ctx.seed}/topo`, { octaves: o.octaves ?? 5, gain: 0.5 });
  const sc = (o.scale ?? 900) * g.u;
  const field = new Float32Array(gw * gh);
  let max = -1;
  let mx = 0;
  let my = 0;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const px = x * cell;
      const py = y * cell;
      let h = N(px / sc, py / (sc * (o.stretch ?? 1)));
      if (o.peak) {
        const dx = (px - g.cx) / (g.rf * 1.3);
        const dy = (py - g.cy) / (g.rf * 1.3);
        h = h * 0.6 + 0.55 * Math.exp(-(dx * dx + dy * dy) * 1.6);
      }
      field[y * gw + x] = h;
      if (
        py > g.top + H * 0.08 &&
        py < g.bot - H * 0.12 &&
        px > W * 0.15 &&
        px < W * 0.85 &&
        h > max
      ) {
        max = h;
        mx = px;
        my = py;
      }
    }
  }
  const levels = o.levels ?? 26;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const v of field) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  let s = '';
  const hotLevel = o.hotLevel ?? levels - 4;
  const gid = uid('gl');
  s += glow(gid, f1(7 * g.u), 1.3);
  for (let l = 1; l < levels; l++) {
    const level = lo + ((hi - lo) * l) / levels;
    const d = contours(field, gw, gh, cell, level);
    if (!d) continue;
    const index = l % 5 === 0;
    const isHot = l === hotLevel || (o.hot2 && l === hotLevel - 7);
    const op = index ? 0.5 : 0.2 + 0.12 * (l / levels);
    s += `<path d="${d}" fill="none" stroke="${isHot ? A.hot : C.fg}" stroke-width="${f1((isHot ? 2.6 : index ? 1.8 : 1.2) * g.u)}" stroke-linejoin="round" opacity="${isHot ? 1 : f3(op)}"${isHot ? ` filter="url(#${gid})"` : ''}/>`;
  }
  // peak marker
  const b = 54 * g.u;
  let mark = `<path d="M${f1(mx - b)} ${f1(my)}H${f1(mx - 12 * g.u)}M${f1(mx + 12 * g.u)} ${f1(my)}H${f1(mx + b)}M${f1(mx)} ${f1(my - b)}V${f1(my - 12 * g.u)}M${f1(mx)} ${f1(my + 12 * g.u)}V${f1(my + b)}" stroke="${A.hot}" stroke-width="${f1(2.5 * g.u)}"/><circle cx="${f1(mx)}" cy="${f1(my)}" r="${f1(5 * g.u)}" fill="${A.hot}"/>`;
  const elev = Math.round(1200 + max * 2400);
  const lx = mx > W * 0.6 ? mx - b - 16 * g.u : mx + b + 16 * g.u;
  mark += text(F.mono, `ELEV ${elev.toLocaleString('en-US')} m`, {
    x: lx,
    y: my - 10 * g.u,
    size: 24 * g.u,
    fill: A.hot,
    anchor: mx > W * 0.6 ? 'end' : 'start',
  });
  mark += text(F.mono, `${f2(R.range(10, 60))}N ${f2(R.range(1, 30))}E`, {
    x: lx,
    y: my + 26 * g.u,
    size: 22 * g.u,
    fill: C.dim,
    anchor: mx > W * 0.6 ? 'end' : 'start',
  });
  const m = uid('m');
  let out = `${calmMask(W, H, m, { top: 0.14, bottom: 0.3 })}`;
  if (o.lens) {
    const lm = uid('lm');
    out += `<defs><mask id="${lm}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(g.rf * 1.05)}" fill="#fff"/></mask></defs>`;
    out += `<g mask="url(#${m})"><g opacity=".22">${s}</g><g mask="url(#${lm})">${s}</g><circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(g.rf * 1.05)}" fill="none" stroke="${C.fg}" stroke-width="${f1(2 * g.u)}" opacity=".6"/>${brackets(g.cx - g.rf * 1.12, g.cy - g.rf * 1.12, g.rf * 2.24, g.rf * 2.24, 40 * g.u, { color: A.hot, sw: 2.5 * g.u })}</g>`;
  } else out += `<g mask="url(#${m})">${s}</g>`;
  return out + mark;
}

// ---- 6 circuit: PCB traces ------------------------------------------------------------------------

async function circuit(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const cell = (o.cell ?? 34) * g.u;
  const gw = Math.floor(W / cell);
  const gh = Math.floor(H / cell);
  const occ = new Uint8Array(gw * gh);
  const DIRS = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  const chip = o.chip
    ? {
        x0: Math.floor(gw / 2 - (o.chipW ?? 5)),
        x1: Math.ceil(gw / 2 + (o.chipW ?? 5)),
        y0: Math.floor(g.cy / cell - (o.chipW ?? 5)),
        y1: Math.ceil(g.cy / cell + (o.chipW ?? 5)),
      }
    : null;
  if (chip)
    for (let y = chip.y0 - 1; y <= chip.y1 + 1; y++)
      for (let x = chip.x0 - 1; x <= chip.x1 + 1; x++)
        if (x >= 0 && y >= 0 && x < gw && y < gh) occ[y * gw + x] = 1;
  const traces = [];
  const starts = [];
  if (chip) {
    for (let x = chip.x0; x <= chip.x1; x += 1) {
      starts.push([x, chip.y0 - 2, 6]);
      starts.push([x, chip.y1 + 2, 2]);
    }
    for (let y = chip.y0; y <= chip.y1; y += 1) {
      starts.push([chip.x0 - 2, y, 4]);
      starts.push([chip.x1 + 2, y, 0]);
    }
  }
  for (let i = 0; i < (o.traces ?? 160); i++)
    starts.push([R.int(0, gw - 1), R.int(0, gh - 1), R.int(0, 7) & ~1]);
  for (const [sx, sy, sd] of starts) {
    if (sx < 0 || sy < 0 || sx >= gw || sy >= gh || occ[sy * gw + sx]) continue;
    let x = sx;
    let y = sy;
    let d = sd;
    const pts = [[x, y]];
    occ[y * gw + x] = 1;
    const len = R.int(o.minLen ?? 6, o.maxLen ?? 40);
    for (let k = 0; k < len; k++) {
      if (R.chance(o.turn ?? 0.18)) d = (d + (R.chance(0.5) ? 1 : 7)) % 8;
      const [dx, dy] = DIRS[d];
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || occ[ny * gw + nx]) break;
      x = nx;
      y = ny;
      occ[y * gw + x] = 1;
      pts.push([x, y]);
    }
    if (pts.length > 2) traces.push(pts);
  }
  const P = (p) => [(p[0] + 0.5) * cell, (p[1] + 0.5) * cell];
  let dim = '';
  let dimPads = '';
  let hot = '';
  let hotPads = '';
  for (const t of traces) {
    // simplify collinear points
    const simp = [t[0]];
    for (let i = 1; i < t.length - 1; i++) {
      const a = t[i - 1];
      const b = t[i];
      const c = t[i + 1];
      if (b[0] - a[0] !== c[0] - b[0] || b[1] - a[1] !== c[1] - b[1]) simp.push(b);
    }
    simp.push(t[t.length - 1]);
    const d = `M${simp.map((p) => P(p).map(f1).join(' ')).join('L')}`;
    const [ex, ey] = P(t[t.length - 1]);
    const [bx, by] = P(t[0]);
    const isHot = R.chance(o.hotRate ?? 0.07);
    const pad = `<circle cx="${f1(ex)}" cy="${f1(ey)}" r="${f1(cell * 0.2)}"/>`;
    const via = `<circle cx="${f1(bx)}" cy="${f1(by)}" r="${f1(cell * 0.12)}"/>`;
    if (isHot) {
      hot += d;
      hotPads += pad + via;
    } else {
      dim += d;
      dimPads += pad + via;
    }
  }
  const gid = uid('gl');
  const sw = (o.sw ?? 2.2) * g.u;
  let s = `${glow(gid, f1(8 * g.u), 1.5)}<path d="${dim}" fill="none" stroke="${C.line2}" stroke-width="${f1(sw)}" stroke-linejoin="round" opacity=".85"/><g fill="none" stroke="${C.line2}" stroke-width="${f1(sw)}" opacity=".9">${dimPads}</g>`;
  s += `<g filter="url(#${gid})"><path d="${hot}" fill="none" stroke="${A.hot}" stroke-width="${f1(sw * 1.1)}" stroke-linejoin="round"/><g fill="${C.black}" stroke="${A.hot}" stroke-width="${f1(sw)}">${hotPads}</g></g>`;
  let top = '';
  if (chip) {
    const x0 = chip.x0 * cell;
    const y0 = chip.y0 * cell;
    const w = (chip.x1 - chip.x0 + 1) * cell;
    const h = (chip.y1 - chip.y0 + 1) * cell;
    let pins = '';
    for (let x = chip.x0; x <= chip.x1; x++) {
      const px = (x + 0.5) * cell;
      pins += `M${f1(px)} ${f1(y0 - cell * 1.5)}V${f1(y0)}M${f1(px)} ${f1(y0 + h)}V${f1(y0 + h + cell * 1.5)}`;
    }
    for (let y = chip.y0; y <= chip.y1; y++) {
      const py = (y + 0.5) * cell;
      pins += `M${f1(x0 - cell * 1.5)} ${f1(py)}H${f1(x0)}M${f1(x0 + w)} ${f1(py)}H${f1(x0 + w + cell * 1.5)}`;
    }
    top += `<path d="${pins}" stroke="${C.dim}" stroke-width="${f1(sw)}"/><rect x="${f1(x0)}" y="${f1(y0)}" width="${f1(w)}" height="${f1(h)}" fill="${C.panel}" stroke="${C.line2}" stroke-width="${f1(2 * g.u)}"/>${brackets(x0 + 14 * g.u, y0 + 14 * g.u, w - 28 * g.u, h - 28 * g.u, 22 * g.u, { color: A.hot, sw: 2.5 * g.u })}`;
    if (o.bee) top += beeImage(ctx.bee.color, x0 + w / 2, y0 + h * 0.45, Math.min(w, h) * 0.66);
    else
      top += eye(x0 + w / 2, y0 + h * 0.45, w * 0.3, {
        id: uid('e'),
        color: A.hot,
        deep: A.deep,
        core: 0.1,
      });
    top += text(F.mono, o.chipLabel ?? 'GB-C4', {
      x: x0 + w / 2,
      y: y0 + h - 30 * g.u,
      size: 26 * g.u,
      anchor: 'middle',
      fill: C.dim,
    });
  }
  const m = uid('m');
  return `${calmMask(W, H, m, { top: 0.1, bottom: 0.25 })}<g mask="url(#${m})">${s}</g>${top}`;
}

// ---- 7 glitch: sliced subject, colour offset, noise blocks -------------------------------------------

async function glitch(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const sid = uid('s');
  const red = uid('r');
  let subject = '';
  let box = { y0: g.cy - g.rf, y1: g.cy + g.rf };
  if (o.subject === 'word') {
    const lines = o.lines ?? ['GHOST', 'BEE_'];
    const size = (o.size ?? (g.land ? 210 : 250)) * g.u;
    const lh = size * 0.98;
    const y0 = g.cy - (lh * (lines.length - 1)) / 2 + size * 0.36;
    lines.forEach((l, i) => {
      const isLast = i === lines.length - 1 && l.endsWith('_');
      const word = isLast ? l.slice(0, -1) : l;
      const tw = measure(F.display, word, size, 0.06);
      const cw = isLast ? measure(F.display, '_', size, 0) : 0;
      const x = g.cx - (tw + cw + (isLast ? size * 0.06 : 0)) / 2;
      subject += text(F.display, word, { x, y: y0 + i * lh, size, tracking: 0.06, fill: C.fg });
      if (isLast)
        subject += text(F.display, '_', {
          x: x + tw + size * 0.06,
          y: y0 + i * lh,
          size,
          fill: A.hot,
        });
    });
    box = { y0: y0 - size * 0.85, y1: y0 + (lines.length - 1) * lh + size * 0.2 };
  } else if (o.subject === 'bee') {
    const bs = g.rf * 1.8;
    subject = beeImage(
      o.look === 'color' ? ctx.bee.color : o.look === 'ghost' ? ctx.bee.ghost : ctx.bee.line,
      g.cx,
      g.cy,
      bs,
    );
    box = { y0: g.cy - bs * 0.45, y1: g.cy + bs * 0.45 };
  } else if (o.subject === 'eye') {
    const r = g.rf * 0.55;
    subject = `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(r)}" fill="none" stroke="${C.fg}" stroke-width="${f1(10 * g.u)}"/><circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(r * 0.36)}" fill="${A.hot}"/>`;
    box = { y0: g.cy - r * 1.1, y1: g.cy + r * 1.1 };
  } else {
    // bars: stacked horizontal bars of varying width
    let y = g.cy - g.rf * 0.9;
    while (y < g.cy + g.rf * 0.9) {
      const h = R.range(8, 40) * g.u;
      const w = R.range(0.2, 0.75) * W;
      const x = R.chance(0.5) ? g.cx - w / 2 : R.range(W * 0.08, W * 0.92 - w);
      subject += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="${R.chance(0.15) ? A.hot : C.fg}" opacity="${f3(R.range(0.25, 0.9))}"/>`;
      y += h + R.range(6, 30) * g.u;
    }
    box = { y0: g.cy - g.rf * 0.95, y1: g.cy + g.rf * 0.95 };
  }
  const hexToMat = (h) => [1, 3, 5].map((i) => f3(Number.parseInt(h.slice(i, i + 2), 16) / 255));
  const [rr, rg, rb] = hexToMat(A.hot);
  let defs = `<defs><g id="${sid}">${subject}</g><filter id="${red}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 ${rr}  0 0 0 0 ${rg}  0 0 0 0 ${rb}  0 0 0 1 0"/></filter>`;
  // slices
  const slices = [];
  let y = box.y0 - 40 * g.u;
  while (y < box.y1 + 40 * g.u) {
    const h = R.range(o.minSlice ?? 6, o.maxSlice ?? 70) * g.u;
    const off = R.chance(o.rate ?? 0.3) ? R.gauss() * (o.amp ?? 60) * g.u : 0;
    slices.push([y, h, off]);
    y += h;
  }
  let s = '';
  // colour ghost (behind)
  const cdx = (o.split ?? 14) * g.u;
  slices.forEach(([sy, sh, off], i) => {
    const cid = uid('c');
    defs += `<clipPath id="${cid}"><rect x="0" y="${f1(sy)}" width="${W}" height="${f1(sh + 0.6)}"/></clipPath>`;
    s += `<g clip-path="url(#${cid})"><use href="#${sid}" x="${f1(off + cdx)}" filter="url(#${red})" opacity=".55"/><use href="#${sid}" x="${f1(off)}"/></g>`;
    if (off !== 0 && R.chance(0.5)) {
      s += `<rect x="${f1(R.range(0, W * 0.7))}" y="${f1(sy)}" width="${f1(R.range(40, 400) * g.u)}" height="${f1(Math.max(2, sh * R.range(0.1, 0.5)))}" fill="${R.chance(0.4) ? A.hot : C.fg}" opacity="${f3(R.range(0.15, 0.6))}"/>`;
    }
    if (i % 7 === 3 && R.chance(0.5))
      s += `<rect x="0" y="${f1(sy)}" width="${W}" height="${f1(1.5 * g.u)}" fill="${C.fg}" opacity=".18"/>`;
  });
  defs += '</defs>';
  // noise blocks outside the subject
  let noise = '';
  for (let i = 0; i < (o.blocks ?? 40); i++) {
    const bx = R.range(0, W);
    const by = R.range(g.top + H * 0.04, g.bot - H * 0.02);
    const bw = R.range(10, 180) * g.u;
    const bh = R.range(2, 14) * g.u;
    noise += `<rect x="${f1(bx)}" y="${f1(by)}" width="${f1(bw)}" height="${f1(bh)}" fill="${R.chance(0.3) ? A.hot : C.dim}" opacity="${f3(R.range(0.08, 0.45))}"/>`;
  }
  // hairline readout
  const ry = box.y1 + 90 * g.u;
  const ro = text(
    F.mono,
    `ERR 0x${R.int(4096, 65535).toString(16).toUpperCase()}  SIGNAL LOST / FOUND`,
    {
      x: g.cx,
      y: Math.min(ry, g.bot - H * 0.05),
      size: 24 * g.u,
      anchor: 'middle',
      fill: C.dim,
      opacity: 0.9,
    },
  );
  const m = uid('m');
  return `${defs}${calmMask(W, H, m, { top: 0.1, bottom: 0.3 })}<g mask="url(#${m})">${noise}</g>${s}${o.readout === false ? '' : ro}`;
}

// ---- 8 stars: star field + constellations --------------------------------------------------------

async function stars(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const N = noise2(`${ctx.seed}/stars`, { octaves: 4 });
  let s = '';
  const buckets = Array.from({ length: 6 }, () => '');
  const count = Math.round(((o.count ?? 2600) * (W * H)) / (1440 * 3120));
  const bandA = o.band ?? 0.35; // band angle (rad from vertical)
  for (let i = 0; i < count; i++) {
    const x = R.range(0, W);
    const y = R.range(0, H);
    // milky band density
    const bx = (x - g.cx) * Math.cos(bandA) - (y - g.cy) * Math.sin(bandA);
    const band = Math.exp(-((bx / (W * 0.28)) ** 2));
    const n = N(x / 500, y / 500);
    if (!R.chance(0.25 + 0.75 * band * n * 1.4)) continue;
    const r = R.chance(0.04) ? R.range(2, 3.4) : R.range(0.8, 2);
    const b = Math.min(5, Math.floor(R.range(0, 6) * (0.4 + band * 0.6)));
    buckets[b] += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f2(r * g.u)}"/>`;
  }
  buckets.forEach((d, i) => {
    s += `<g fill="${C.fg}" opacity="${f3(0.2 + i * 0.15)}">${d}</g>`;
  });
  // haze
  if (o.haze) {
    const hid = uid('h');
    s += `<defs><radialGradient id="${hid}"><stop offset="0" stop-color="${A.deep}" stop-opacity=".22"/><stop offset="1" stop-color="${A.deep}" stop-opacity="0"/></radialGradient></defs><ellipse cx="${f1(g.cx)}" cy="${f1(g.cy)}" rx="${f1(W * 0.6)}" ry="${f1(H * 0.18)}" transform="rotate(${f1((-bandA * 180) / Math.PI)} ${f1(g.cx)} ${f1(g.cy)})" fill="url(#${hid})"/>`;
  }
  // constellations
  let lines = '';
  let nodes = '';
  let labels = '';
  const groups = o.groups ?? 3;
  for (let c = 0; c < groups; c++) {
    const ccx = R.range(W * 0.2, W * 0.8);
    const ccy = R.range(g.top + H * 0.08, g.bot - H * 0.1);
    const pts = [];
    const k = R.int(5, 9);
    const spread = R.range(160, 340) * g.u;
    if (o.hive && c === 0) {
      for (let i = 0; i < 6; i++)
        pts.push([
          g.cx + Math.cos((Math.PI / 3) * i + Math.PI / 6) * g.rf * 0.6,
          g.cy + Math.sin((Math.PI / 3) * i + Math.PI / 6) * g.rf * 0.6,
        ]);
      pts.push([g.cx, g.cy]);
    } else
      for (let i = 0; i < k; i++)
        pts.push([ccx + R.gauss() * spread * 0.5, ccy + R.gauss() * spread * 0.5]);
    // Prim MST
    const inT = [0];
    const edges = [];
    while (inT.length < pts.length) {
      let best = null;
      for (const a of inT)
        for (let b = 0; b < pts.length; b++) {
          if (inT.includes(b)) continue;
          const d = Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
          if (!best || d < best[2]) best = [a, b, d];
        }
      inT.push(best[1]);
      edges.push(best);
    }
    if (o.hive && c === 0) for (let i = 0; i < 6; i++) edges.push([i, (i + 1) % 6]);
    for (const [a, b] of edges)
      lines += `M${f1(pts[a][0])} ${f1(pts[a][1])}L${f1(pts[b][0])} ${f1(pts[b][1])}`;
    for (const p of pts)
      nodes += `<circle cx="${f1(p[0])} " cy="${f1(p[1])}" r="${f1(4.5 * g.u)}"/>`;
    const lp = pts[0];
    labels += text(F.mono, `C4-${String(R.int(1, 99)).padStart(2, '0')}`, {
      x: lp[0] + 16 * g.u,
      y: lp[1] - 14 * g.u,
      size: 22 * g.u,
      fill: C.dim,
    });
  }
  s += `<path d="${lines}" stroke="${C.fg}" stroke-width="${f1(1.4 * g.u)}" opacity=".32"/><g fill="${C.fg}" opacity=".85">${nodes}</g>${labels}`;
  // the red star
  const [ex, ey] = o.eyeAt
    ? [o.eyeAt[0] * W, o.eyeAt[1] * H]
    : [R.range(W * 0.3, W * 0.7), R.range(g.top + H * 0.15, g.bot - H * 0.2)];
  s += eye(ex, ey, 170 * g.u, { id: uid('e'), color: A.hot, deep: A.deep, core: 0.045 });
  s += `<path d="M${f1(ex - 60 * g.u)} ${f1(ey)}H${f1(ex + 60 * g.u)}M${f1(ex)} ${f1(ey - 60 * g.u)}V${f1(ey + 60 * g.u)}" stroke="${A.hot}" stroke-width="${f1(1.5 * g.u)}" opacity=".6"/>`;
  if (o.ring)
    s += `<circle cx="${f1(ex)}" cy="${f1(ey)}" r="${f1(90 * g.u)}" fill="none" stroke="${A.hot}" stroke-width="${f1(1.5 * g.u)}" stroke-dasharray="${f1(3 * g.u)} ${f1(9 * g.u)}" opacity=".8"/>`;
  const m = uid('m');
  return `${calmMask(W, H, m, { top: 0.35, bottom: 0.45, topEnd: 0.18 })}<g mask="url(#${m})">${s}</g>`;
}

// ---- 9 bokeh: out-of-focus red points + one sharp element ------------------------------------------

async function bokeh(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  let s = '';
  const gr = uid('gr');
  const grW = uid('gw');
  s += `<defs><radialGradient id="${gr}"><stop offset="0" stop-color="${A.hot}" stop-opacity=".45"/><stop offset=".8" stop-color="${A.hot}" stop-opacity=".6"/><stop offset=".95" stop-color="${A.hot}" stop-opacity=".9"/><stop offset="1" stop-color="${A.hot}" stop-opacity="0"/></radialGradient><radialGradient id="${grW}"><stop offset="0" stop-color="${C.fg}" stop-opacity=".3"/><stop offset=".85" stop-color="${C.fg}" stop-opacity=".45"/><stop offset="1" stop-color="${C.fg}" stop-opacity="0"/></radialGradient></defs>`;
  const layers = [
    { n: o.far ?? 70, r: [8, 22], blur: 3, op: [0.25, 0.7] },
    { n: o.mid ?? 34, r: [24, 70], blur: 9, op: [0.18, 0.5] },
    { n: o.near ?? 10, r: [90, 220], blur: 26, op: [0.08, 0.22] },
  ];
  const angle = o.angle ?? R.range(-0.6, 0.6);
  for (const [li, L] of layers.entries()) {
    const fid = uid('b');
    let body = '';
    for (let i = 0; i < L.n; i++) {
      // along a diagonal band through the focal point
      const t = R.range(-1, 1);
      const off = R.gauss() * (o.spread ?? 0.22) * W;
      const x = g.cx + t * W * 0.75 * Math.cos(angle) - off * Math.sin(angle);
      const y =
        g.cy +
        t * H * 0.36 * Math.sin(angle + Math.PI / 2) * (o.vertical ?? 1) +
        off * Math.cos(angle) * 0.6;
      const r = R.range(L.r[0], L.r[1]) * g.u;
      const white = R.chance(o.whiteRate ?? 0.08);
      const fill = white ? grW : gr;
      const op = R.range(L.op[0], L.op[1]);
      if (o.shape === 'hex') {
        let d = '';
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k + 0.2;
          d += `${k ? 'L' : 'M'}${f1(x + r * Math.cos(a))} ${f1(y + r * Math.sin(a))}`;
        }
        body += `<path d="${d}Z" fill="url(#${fill})" opacity="${f3(op)}"/>`;
      } else
        body += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="url(#${fill})" opacity="${f3(op)}"/>`;
    }
    s += `${blur(fid, f1(L.blur * g.u * (li === 2 ? 1 : 1)))}<g filter="url(#${fid})">${body}</g>`;
  }
  const m = uid('m');
  let top = '';
  if (o.sharp === 'bee') {
    const bs = (o.beeSize ?? 420) * g.u;
    top += beeImage(ctx.bee.ghost, g.cx, g.cy, bs);
  } else if (o.sharp === 'rule') {
    top += laser(W * 0.1, W * 0.9, g.cy, {
      id: uid('l'),
      color: A.hot,
      deep: A.deep,
      thick: 2 * g.u,
    });
    top += text(F.mono, o.label ?? 'FOCUS  f/1.4', {
      x: W * 0.1,
      y: g.cy - 26 * g.u,
      size: 24 * g.u,
      fill: C.dim,
    });
  } else if (o.sharp === 'word') {
    top += wordmark(g.cx, g.cy + 20 * g.u, 64 * g.u, { anchor: 'middle', cursor: A.hot }).svg;
  } else if (o.sharp === 'ring') {
    top += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(g.rf * 0.55)}" fill="none" stroke="${C.fg}" stroke-width="${f1(2 * g.u)}" opacity=".8"/><circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(7 * g.u)}" fill="${A.hot}"/>`;
  }
  return `${calmMask(W, H, m, { top: 0.2, bottom: 0.3 })}<g mask="url(#${m})">${s}</g>${top}`;
}

// ---- 10 mono: minimal pure geometry --------------------------------------------------------------

async function mono(ctx) {
  const { W, H, R, A, uid, o } = ctx;
  const g = geom(W, H);
  const u = g.u;
  const gid = uid('gl');
  let s = glow(gid, f1(16 * u), 1.6);
  switch (o.shape) {
    case 'ring': {
      s += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(g.rf * 0.72)}" fill="none" stroke="${A.hot}" stroke-width="${f1(5 * u)}" filter="url(#${gid})"/>`;
      s += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(g.rf * 0.9)}" fill="none" stroke="${C.line2}" stroke-width="${f1(1.5 * u)}"/>`;
      break;
    }
    case 'line': {
      const x = W * (o.x ?? 0.5);
      const y0 = g.top + H * 0.04;
      const y1 = g.bot - H * 0.04;
      const ny = lerp(y0, y1, 0.618);
      s += `<defs><linearGradient id="${gid}l" x1="0" y1="${f1(y0)}" x2="0" y2="${f1(y1)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${A.deep}" stop-opacity="0"/><stop offset=".618" stop-color="${A.hot}"/><stop offset="1" stop-color="${A.deep}" stop-opacity="0"/></linearGradient></defs><rect x="${f1(x - 1.5 * u)}" y="${f1(y0)}" width="${f1(3 * u)}" height="${f1(y1 - y0)}" fill="url(#${gid}l)" filter="url(#${gid})"/><rect x="${f1(x - 9 * u)}" y="${f1(ny - 9 * u)}" width="${f1(18 * u)}" height="${f1(18 * u)}" fill="${A.hot}"/>`;
      s += text(F.mono, '> ghost.mode=on', {
        x: x + 34 * u,
        y: ny + 9 * u,
        size: 26 * u,
        fill: C.dim,
      });
      break;
    }
    case 'squares': {
      const n = 9;
      for (let i = 1; i <= n; i++) {
        const r = (g.rf * 1.05 * i) / n;
        const hot = i === 3;
        s += `<rect x="${f1(g.cx - r)}" y="${f1(g.cy - r)}" width="${f1(2 * r)}" height="${f1(2 * r)}" fill="none" stroke="${hot ? A.hot : C.fg}" stroke-width="${f1((hot ? 3 : 1.4) * u)}" opacity="${hot ? 1 : f3(0.5 - i * 0.04)}"${hot ? ` filter="url(#${gid})"` : ''} transform="rotate(${o.rot ?? 0} ${f1(g.cx)} ${f1(g.cy)})"/>`;
      }
      break;
    }
    case 'eye': {
      const w = g.rf * 1.1;
      const h = w * 0.42;
      const d = `M${f1(g.cx - w)} ${f1(g.cy)}Q${f1(g.cx)} ${f1(g.cy - h * 1.6)} ${f1(g.cx + w)} ${f1(g.cy)}Q${f1(g.cx)} ${f1(g.cy + h * 1.6)} ${f1(g.cx - w)} ${f1(g.cy)}Z`;
      s += `<path d="${d}" fill="none" stroke="${C.fg}" stroke-width="${f1(3 * u)}" opacity=".85"/>`;
      s += `<path d="M${f1(g.cx - w * 1.15)} ${f1(g.cy - h * 0.95)}Q${f1(g.cx)} ${f1(g.cy - h * 2.3)} ${f1(g.cx + w * 1.15)} ${f1(g.cy - h * 0.95)}" fill="none" stroke="${C.line2}" stroke-width="${f1(2 * u)}"/>`;
      s += eye(g.cx, g.cy, h * 1.6, { id: uid('e'), color: A.hot, deep: A.deep, core: 0.28 });
      break;
    }
    case 'dots': {
      const step = 56 * u;
      let d = '';
      const hotI = [
        R.int(4, Math.floor(W / step) - 4),
        R.int(Math.ceil(g.top / step) + 6, Math.floor(g.bot / step) - 6),
      ];
      for (let y = step / 2; y < H; y += step) {
        for (let x = step / 2; x < W; x += step)
          d += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(2.6 * u)}"/>`;
      }
      const vm = uid('v');
      s += `${vignetteMask(W, H, vm, { cy: g.cy / H, r: 0.6, edge: 0 })}<g fill="${C.fg}" opacity=".35" mask="url(#${vm})">${d}</g>`;
      const hx = step / 2 + hotI[0] * step;
      const hy = step / 2 + hotI[1] * step;
      s += eye(hx, hy, 120 * u, { id: uid('e'), color: A.hot, deep: A.deep, core: 0.07 });
      break;
    }
    case 'horizon': {
      const r = g.rf * 0.95;
      const cy = g.cy + r * 0.25;
      const sid = uid('sun');
      let cuts = '';
      for (let i = 0; i < 9; i++) {
        const y = cy - r * 0.05 - i * r * 0.11;
        cuts += `<rect x="0" y="${f1(y)}" width="${W}" height="${f1(Math.max(2, (9 - i) * 2.2 * u))}" fill="#000"/>`;
      }
      s += `<defs><linearGradient id="${sid}" x1="0" y1="${f1(cy - r)}" x2="0" y2="${f1(cy)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${A.hot}"/><stop offset="1" stop-color="${A.deep}"/></linearGradient><clipPath id="${sid}c"><rect x="0" y="0" width="${W}" height="${f1(cy)}"/></clipPath></defs><g clip-path="url(#${sid}c)"><circle cx="${f1(g.cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="url(#${sid})" filter="url(#${gid})"/>${cuts}</g><rect x="${f1(W * 0.06)}" y="${f1(cy)}" width="${f1(W * 0.88)}" height="${f1(2 * u)}" fill="${C.fg}" opacity=".6"/>`;
      break;
    }
    case 'triangle': {
      const r = g.rf * 0.95;
      const pts = [0, 120, 240].map((a) => polar(g.cx, g.cy + r * 0.12, r, a));
      s += `<path d="M${pts.map((p) => p.map(f1).join(' ')).join('L')}Z" fill="none" stroke="${C.fg}" stroke-width="${f1(2 * u)}" opacity=".7"/>`;
      s += `<path d="M${pts.map((p) => p.map(f1).join(' ')).join('L')}Z" fill="none" stroke="${C.line2}" stroke-width="${f1(1.2 * u)}" transform="rotate(180 ${f1(g.cx)} ${f1(g.cy + r * 0.12)}) " opacity=".8"/>`;
      s += eye(pts[0][0], pts[0][1], 110 * u, {
        id: uid('e'),
        color: A.hot,
        deep: A.deep,
        core: 0.08,
      });
      break;
    }
    case 'word': {
      const wm = wordmark(g.cx, g.cy + 22 * u, 76 * u, { anchor: 'middle', cursor: A.hot });
      s += wm.svg;
      s += `<rect x="${f1(g.cx - wm.w / 2)}" y="${f1(g.cy + 70 * u)}" width="${f1(wm.w)}" height="${f1(1.5 * u)}" fill="${C.line2}"/>`;
      s += text(F.mono, 'eSIM / GRAPHENEOS', {
        x: g.cx,
        y: g.cy + 118 * u,
        size: 24 * u,
        anchor: 'middle',
        tracking: 0.3,
        fill: C.dim,
      });
      break;
    }
    case 'bee': {
      const bs = 300 * u;
      s += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(bs * 0.78)}" fill="none" stroke="${C.line2}" stroke-width="${f1(1.6 * u)}"/>${arc(g.cx, g.cy, bs * 0.78, -40, 40) ? `<path d="${arc(g.cx, g.cy, bs * 0.78, -38, 38)}" fill="none" stroke="${A.hot}" stroke-width="${f1(4 * u)}" filter="url(#${gid})"/>` : ''}${beeImage(o.look === 'ghost' ? ctx.bee.ghost : ctx.bee.color, g.cx, g.cy, bs)}`;
      break;
    }
    case 'online': {
      const r = g.rf * 0.6;
      for (let i = 0; i < 4; i++) {
        const a0 = i * 90 + 8;
        s += `<path d="${arc(g.cx, g.cy, r, a0, a0 + 74)}" fill="none" stroke="${i === 0 ? A.hot : C.line2}" stroke-width="${f1((i === 0 ? 5 : 3) * u)}"${i === 0 ? ` filter="url(#${gid})"` : ''}/>`;
      }
      s += `<circle cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(14 * u)}" fill="${A.hot}" filter="url(#${gid})"/>`;
      s += text(F.monoB, 'ONLINE', {
        x: g.cx,
        y: g.cy + r + 90 * u,
        size: 30 * u,
        anchor: 'middle',
        tracking: 0.25,
        fill: A.hot,
      });
      break;
    }
    default:
      throw new Error(`mono: unknown shape ${o.shape}`);
  }
  return s;
}

export const FAMILIES = { rain, hud, hex, radar, topo, circuit, glitch, stars, bokeh, mono };
