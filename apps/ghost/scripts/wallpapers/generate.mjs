#!/usr/bin/env node
/**
 * GhostBee wallpapers generator: 176 phone wallpapers (1440×3120) in 17 families (specs.mjs), 56 of
 * them also as Fold / tablet landscape (2560×1600), AVIF thumbnails (360 px) for the gallery, one
 * ZIP per family (built into dist by src/pages/wallpapers/zip/[file].ts), and the manifest the
 * gallery page reads (src/components/wallpapers/wallpapers.json).
 *
 *   node scripts/wallpapers/generate.mjs                 # render what changed (SVG hash cache)
 *   node scripts/wallpapers/generate.mjs --force         # render everything again
 *   node scripts/wallpapers/generate.mjs --only=gb-rain-03,gb-hud-01
 *   node scripts/wallpapers/generate.mjs --copy-to=<dir> # also copy the set + ZIPs there (owner)
 *
 * Deterministic: a spec's SVG depends only on its id and options (seeded PRNG, glyph outlines,
 * no fonts or clock at render time; smooth light from light.mjs is written into the SVG as data);
 * `svgHash` in the manifest pins it (test/wallpapers.test.ts).
 * Limits: each phone WebP ≤ 700 KB (quality steps down from 94 until it fits), each file ≤ 25 MiB
 * (Workers static assets), public/wallpapers ≤ 120 MB in total.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { avifThumb, pixelsOf, svgOf, webpUnder } from './render.mjs';
import { FAMILY_IDS, SIZES, SPECS } from './specs.mjs';
import { familyZip, zipName } from './zip.mjs';

const APP = new URL('../../', import.meta.url).pathname;
export const OUT = join(APP, 'public/wallpapers');
export const MANIFEST = join(APP, 'src/components/wallpapers/wallpapers.json');
export const LIMITS = {
  phoneBytes: 700 * 1024,
  tabletBytes: 900 * 1024,
  fileBytes: 25 * 1024 * 1024,
  totalBytes: 120 * 1000 * 1000,
};
export const paths = {
  phone: (id) => `phone/${id}.webp`,
  tablet: (id) => `tablet/${id}-tablet.webp`,
  thumb: (id) => `thumb/${id}.avif`,
  /** Built into dist by src/pages/wallpapers/zip/[file].ts (not in public/). */
  zip: (family) => `zip/${zipName(family)}`,
};

export const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

function walk(d) {
  return readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const only = args
    .find((a) => a.startsWith('--only='))
    ?.slice(7)
    .split(',');
  const copyTo = args.find((a) => a.startsWith('--copy-to='))?.slice(10);
  for (const d of ['phone', 'tablet', 'thumb']) mkdirSync(join(OUT, d), { recursive: true });
  const prev = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { items: [] };
  const prevById = new Map(prev.items.map((x) => [x.id, x]));
  const items = [];
  const t0 = Date.now();
  for (const spec of SPECS) {
    const old = prevById.get(spec.id);
    const sizes = spec.tablet ? ['phone', 'tablet'] : ['phone'];
    const item = {
      id: spec.id,
      family: spec.family,
      n: spec.n,
      palette: spec.palette,
      tablet: spec.tablet,
      svgHash: {},
      bytes: {},
      quality: {},
    };
    for (const size of sizes) {
      const file = join(OUT, size === 'phone' ? paths.phone(spec.id) : paths.tablet(spec.id));
      const thumb = join(OUT, paths.thumb(spec.id));
      const skip = only && !only.includes(spec.id);
      if (skip || !force) {
        // cheap: compare the SVG hash with the manifest before rendering pixels
        const h = sha(await svgOf(spec, size));
        if (
          old?.svgHash?.[size] === h &&
          existsSync(file) &&
          (size !== 'phone' || existsSync(thumb))
        ) {
          item.svgHash[size] = h;
          item.bytes[size] = statSync(file).size;
          item.quality[size] = old.quality?.[size];
          continue;
        }
        if (skip) throw new Error(`${spec.id} ${size}: out of date, run without --only`);
      }
      const { data, info, svg } = await pixelsOf(spec, size);
      const { buf, quality } = await webpUnder(
        data,
        info,
        size === 'phone' ? LIMITS.phoneBytes - 8 * 1024 : LIMITS.tabletBytes - 8 * 1024,
      );
      writeFileSync(file, buf);
      if (size === 'phone') writeFileSync(thumb, await avifThumb(data, info, 360));
      item.svgHash[size] = sha(svg);
      item.bytes[size] = buf.length;
      item.quality[size] = quality;
      console.log(
        `${spec.id} ${size} q${quality} ${(buf.length / 1024).toFixed(0)} KB (${((Date.now() - t0) / 1000).toFixed(0)} s)`,
      );
    }
    items.push(item);
  }
  // ZIPs (phone + tablet files of one family): sizes for the manifest; the files themselves are
  // built into dist at `astro build` (and written to --copy-to for the owner).
  const zips = {};
  const zipBytes = {};
  for (const family of FAMILY_IDS) {
    zipBytes[family] = familyZip(family, items);
    zips[family] = zipBytes[family].length;
  }
  const all = walk(OUT);
  // public/wallpapers + the ZIPs in dist count against the budget
  const total =
    all.reduce((a, f) => a + statSync(f).size, 0) + Object.values(zips).reduce((a, b) => a + b, 0);
  const manifest = {
    generated: 'scripts/wallpapers/generate.mjs',
    sizes: SIZES,
    total,
    zips,
    items,
  };
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  const big = all.filter((f) => statSync(f).size > LIMITS.fileBytes);
  console.log(
    `wallpapers: ${items.length} phone, ${items.filter((x) => x.tablet).length} tablet, total ${(total / 1e6).toFixed(1)} MB`,
  );
  if (big.length || total > LIMITS.totalBytes) {
    console.error('wallpapers: over the size budget', { big, total });
    process.exit(1);
  }
  if (copyTo) {
    for (const d of ['phone', 'tablet']) {
      mkdirSync(join(copyTo, d), { recursive: true });
      for (const f of readdirSync(join(OUT, d))) copyFileSync(join(OUT, d, f), join(copyTo, d, f));
    }
    mkdirSync(join(copyTo, 'zip'), { recursive: true });
    for (const family of FAMILY_IDS)
      writeFileSync(join(copyTo, 'zip', zipName(family)), zipBytes[family]);
    console.log(`copied to ${copyTo}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
