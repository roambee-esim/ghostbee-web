/**
 * Smooth light for the wallpapers (glows, beams, fog, film grain): computed in floating point on
 * the raw pixels after the SVG render and added with TPDF dither + monochrome film grain, so dark
 * gradients do not band at 8 bit (an SVG gradient that goes from 0 to 20/255 would show 20 rings).
 *
 * A family returns `{ svg, light }`; `light` is plain data (it is written into the SVG as a
 * comment, so the manifest hash pins it too):
 *   { layers: [...], grain: 0.3, env: [a, b, c, d] }
 * Coordinates are canvas px of the spec's size (W × H); a preview render scales them.
 * Layer types (c = colour '#RRGGBB', p = peak 0..1 of that colour):
 * - radial { x, y, r, ry?, ring?, fall?: 'gauss' | 'exp' }   soft disc / ellipse / annulus
 * - band   { y, h, x0?, x1?, soft? }                          horizontal band (gauss in y)
 * - beam   { x, w, y0, y1 }                                   vertical beam
 * - fog    { s, sc, th, y0, y1 }                              fbm clouds (seed s, scale sc px)
 * - static { y0, y1, x0?, x1? }                               neutral grain only (TV static)
 * - disc   { x, y, r }                                        occluder: blacks out the light
 * `env` = vertical envelope as fractions of H (rises a→b, falls c→d): the calm zones stay black.
 * Where the light adds less than ~0.3/255 the pixel is left untouched, so black stays true black.
 */
import { noise2, rng, smooth } from './lib.mjs';

const rgb = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255);

/** Adds `light` to raw RGB(A) pixels in place. W, H: the canvas size the layers are given in. */
export function applyLight(data, info, W, H, light, seed) {
  const { width: w, height: h, channels: ch } = info;
  const k = w / W;
  const F = new Float32Array(w * h * 3);
  const M = new Float32Array(w * h).fill(1); // occlusion
  let any = false;
  for (const L of light.layers) {
    const [cr, cg, cb] = L.c ? rgb(L.c) : [1, 1, 1];
    const p = L.p ?? 0.2;
    const add = (i, v) => {
      F[i * 3] += v * cr;
      F[i * 3 + 1] += v * cg;
      F[i * 3 + 2] += v * cb;
    };
    if (L.t === 'radial') {
      const x = L.x * k;
      const y = L.y * k;
      const rx = L.r * k;
      const ry = (L.ry ?? L.r) * k;
      const ring = (L.ring ?? 0) * k;
      const exp = L.fall === 'exp';
      const reach = exp ? 9 : 3.6;
      const ext = ring + reach * Math.max(rx, ry);
      const y0 = Math.max(0, Math.floor(y - ext));
      const y1 = Math.min(h - 1, Math.ceil(y + ext));
      const x0 = Math.max(0, Math.floor(x - ext));
      const x1 = Math.min(w - 1, Math.ceil(x + ext));
      for (let py = y0; py <= y1; py++) {
        const dy = (py + 0.5 - y) / ry;
        for (let px = x0; px <= x1; px++) {
          const dx = (px + 0.5 - x) / rx;
          let d = Math.sqrt(dx * dx + dy * dy);
          if (ring) d = Math.abs(d - ring / rx);
          const v = exp ? Math.exp(-d) : Math.exp(-d * d);
          if (v > 1e-4) add(py * w + px, p * v);
        }
      }
      any = true;
    } else if (L.t === 'band') {
      const y = L.y * k;
      const bh = L.h * k;
      const xa = (L.x0 ?? 0) * k;
      const xb = (L.x1 ?? W) * k;
      const soft = (L.soft ?? 0.15) * (xb - xa);
      const y0 = Math.max(0, Math.floor(y - bh * 3.6));
      const y1 = Math.min(h - 1, Math.ceil(y + bh * 3.6));
      for (let py = y0; py <= y1; py++) {
        const dy = (py + 0.5 - y) / bh;
        const vy = Math.exp(-dy * dy);
        for (let px = 0; px < w; px++) {
          const vx =
            soft > 0
              ? smooth(xa, xa + soft, px) * (1 - smooth(xb - soft, xb, px))
              : px >= xa && px < xb
                ? 1
                : 0;
          if (vx > 0) add(py * w + px, p * vy * vx);
        }
      }
      any = true;
    } else if (L.t === 'beam') {
      const x = L.x * k;
      const bw = L.w * k;
      const ya = L.y0 * k;
      const yb = L.y1 * k;
      const fade = (yb - ya) * 0.25;
      const x0 = Math.max(0, Math.floor(x - bw * 3.6));
      const x1 = Math.min(w - 1, Math.ceil(x + bw * 3.6));
      for (let py = Math.max(0, Math.floor(ya)); py <= Math.min(h - 1, yb); py++) {
        const vy = smooth(ya, ya + fade, py) * (1 - smooth(yb - fade, yb, py));
        for (let px = x0; px <= x1; px++) {
          const dx = (px + 0.5 - x) / bw;
          add(py * w + px, p * vy * Math.exp(-dx * dx));
        }
      }
      any = true;
    } else if (L.t === 'fog') {
      const N = noise2(L.s, { octaves: L.oct ?? 5 });
      const sc = L.sc * k;
      const ya = (L.y0 ?? 0) * k;
      const yb = (L.y1 ?? H) * k;
      const th = L.th ?? 0.45;
      // fbm on a 4 px lattice, bilinear in between (it is low frequency; the grain adds the fine)
      const S = 4;
      const gw = Math.ceil(w / S) + 2;
      const gh = Math.ceil((yb - ya) / S) + 2;
      const G = new Float32Array(gw * gh);
      for (let j = 0; j < gh; j++)
        for (let i = 0; i < gw; i++) {
          const n = N((i * S) / sc, (ya + j * S) / sc);
          G[j * gw + i] = smooth(th, 1, n);
        }
      for (let py = Math.max(0, Math.floor(ya)); py < Math.min(h, yb); py++) {
        const fy = (py - ya) / S;
        const j = Math.floor(fy);
        const ty = fy - j;
        for (let px = 0; px < w; px++) {
          const fx = px / S;
          const i = Math.floor(fx);
          const tx = fx - i;
          const a = G[j * gw + i];
          const b = G[j * gw + i + 1];
          const c = G[(j + 1) * gw + i];
          const d = G[(j + 1) * gw + i + 1];
          const v = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
          if (v > 0) add(py * w + px, p * v * v);
        }
      }
      any = true;
    } else if (L.t === 'static') {
      const R = rng(`static/${seed}/${L.y0}`);
      const ya = Math.max(0, Math.floor(L.y0 * k));
      const yb = Math.min(h, Math.ceil(L.y1 * k));
      const xa = Math.max(0, Math.floor((L.x0 ?? 0) * k));
      const xb = Math.min(w, Math.ceil((L.x1 ?? W) * k));
      const fade = (yb - ya) * 0.2;
      for (let py = ya; py < yb; py++) {
        const vy = smooth(ya, ya + fade, py) * (1 - smooth(yb - fade, yb, py));
        for (let px = xa; px < xb; px++) {
          const r = R.next();
          add(py * w + px, p * vy * r * r);
        }
      }
      any = true;
    } else if (L.t === 'disc') {
      const x = L.x * k;
      const y = L.y * k;
      const r = L.r * k;
      const aa = 1.2;
      for (let py = Math.max(0, Math.floor(y - r - 2)); py <= Math.min(h - 1, y + r + 2); py++)
        for (let px = Math.max(0, Math.floor(x - r - 2)); px <= Math.min(w - 1, x + r + 2); px++) {
          const d = Math.hypot(px + 0.5 - x, py + 0.5 - y);
          const cover = 1 - smooth(r - aa, r + aa, d);
          M[py * w + px] *= 1 - cover;
        }
    } else throw new Error(`light: unknown layer ${L.t}`);
  }
  if (!any) return data;
  const [ea, eb, ec, ed] = (light.env ?? [0.17, 0.3, 0.8, 0.895]).map((f) => f * h);
  const R = rng(`light/${seed}`);
  const grain = light.grain ?? 0.3;
  for (let py = 0; py < h; py++) {
    const env = smooth(ea, eb, py) * (1 - smooth(ec, ed, py));
    if (env <= 0) continue;
    for (let px = 0; px < w; px++) {
      const i = py * w + px;
      const m = env * M[i];
      const r = F[i * 3] * m;
      const g = F[i * 3 + 1] * m;
      const b = F[i * 3 + 2] * m;
      if (Math.max(r, g, b) * 255 < 0.3) continue;
      // monochrome film grain (≈ gaussian, sd `grain`) + TPDF dither per channel
      const n = 1 + (R.next() + R.next() + R.next() - 1.5) * 2 * grain;
      const j = i * ch;
      const out = [r, g, b];
      for (let c = 0; c < 3; c++) {
        const v = data[j + c] + out[c] * 255 * n + (R.next() - R.next());
        data[j + c] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
      }
    }
  }
  return data;
}
