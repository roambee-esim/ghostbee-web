/**
 * Renders one wallpaper spec: SVG (deterministic) → raw pixels (sharp/librsvg) → smooth light
 * (light.mjs, dithered; only families that return one) → grain + scanlines (seeded,
 * multiplicative so black stays black) → encoders.
 */
import sharp from 'sharp';
import { FAMILIES as FAMILIES1, geom } from './families.mjs';
import { FAMILIES2 } from './families2.mjs';
import { accent, beeMark, C, f1, finish, rng } from './lib.mjs';
import { applyLight } from './light.mjs';
import { SIZES } from './specs.mjs';

const FAMILIES = { ...FAMILIES1, ...FAMILIES2 };

/** The SVG document of a spec at a size (`phone` | `tablet`). */
export async function svgOf(spec, size = 'phone') {
  return (await docOf(spec, size)).svg;
}

/**
 * SVG + the family's light layer and finish options. A family returns the SVG body, or
 * { svg, light?, finish? }; the light data is written into the SVG as a comment so the hash
 * covers it.
 */
async function docOf(spec, size) {
  const { W, H } = SIZES[size];
  const A = accent(spec.palette);
  const R = rng(`${spec.id}/${size}`);
  let n = 0;
  const uid = (p) => `${p}${(n++).toString(36)}`;
  const bee = {
    color: await beeMark('color'),
    ghost: await beeMark('ghost', A.eye),
    line: await beeMark('line', A.eye),
  };
  const fam = FAMILIES[spec.family];
  if (!fam) throw new Error(`unknown wallpaper family ${spec.family}`);
  const out = await fam({ W, H, R, A, uid, o: spec.o, seed: spec.id, bee });
  const body = typeof out === 'string' ? out : out.svg;
  const light = typeof out === 'string' ? null : (out.light ?? null);
  const meta = light ? `<!--light ${JSON.stringify(light)}-->` : '';
  const g = geom(W, H);
  // True black canvas; the focus area lifts to the brand's near-black #07080A.
  const bg = `<defs><radialGradient id="bg" cx="${f1(g.cx)}" cy="${f1(g.cy)}" r="${f1(Math.max(W, H) * 0.55)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${C.bg}"/><stop offset=".7" stop-color="${C.bg}" stop-opacity=".5"/><stop offset="1" stop-color="#000"/></radialGradient></defs><rect width="${W}" height="${H}" fill="#000"/><rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${bg}${body}${meta}</svg>`;
  return { svg, light, finish: typeof out === 'string' ? null : (out.finish ?? null) };
}

/** Raw RGB pixels of a spec (finished: grain + scanlines). `scale` < 1 renders a preview. */
export async function pixelsOf(spec, size = 'phone', scale = 1) {
  const { svg, light, finish: fo } = await docOf(spec, size);
  const { W, H } = SIZES[size];
  const img = sharp(Buffer.from(svg), {
    density: 72 * scale,
    limitInputPixels: false,
    unlimited: true,
  });
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (light) applyLight(data, info, W, H, light, `${spec.id}/${size}`);
  finish(data, info.width, info.height, info.channels, `${spec.id}/${size}`, {
    grain: 0.07,
    lines: 0.06,
    ...fo,
    step: Math.max(2, Math.round(3 * scale)),
  });
  return { data, info, svg, W, H };
}

/**
 * WebP at the highest quality that fits `maxBytes` (starts at q 94, steps down by 4, floor 60).
 * Returns { buf, quality }.
 */
export async function webpUnder(data, info, maxBytes) {
  let q = 94;
  for (;;) {
    const buf = await sharp(data, { raw: info })
      .webp({ quality: q, effort: 6, smartSubsample: true })
      .toBuffer();
    if (buf.length <= maxBytes || q <= 60) return { buf, quality: q };
    q -= 4;
  }
}

/** AVIF thumbnail, `w` px wide. */
export async function avifThumb(data, info, w = 360) {
  return sharp(data, { raw: info })
    .resize({ width: w, kernel: 'lanczos3' })
    .avif({ quality: 55, effort: 6 })
    .toBuffer();
}
