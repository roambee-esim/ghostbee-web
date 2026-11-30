#!/usr/bin/env node
/**
 * Contact sheets of the wallpaper set (owner material, not on the site):
 *   node scripts/wallpapers/sheet.mjs <dir>   → <dir>/contact-sheet-phone.png, contact-sheet-tablet.png,
 *                                               contact-sheet-new.png (round 2: families2.mjs + glitch 11+)
 * Labels are glyph outlines (lib.mjs), so the sheet looks the same on every machine.
 */
import { join } from 'node:path';
import sharp from 'sharp';
import manifest from '../../src/components/wallpapers/wallpapers.json' with { type: 'json' };
import { FAMILIES2 } from './families2.mjs';
import { OUT, paths } from './generate.mjs';
import { C, F, text, wordmark } from './lib.mjs';

const dir = process.argv[2];
if (!dir) throw new Error('usage: sheet.mjs <dir>');

const isNew = (x) => x.family in FAMILIES2 || (x.family === 'glitch' && x.n > 10);

async function sheet(kind) {
  const items = manifest.items.filter((x) =>
    kind === 'new' ? isNew(x) : kind === 'phone' || x.tablet,
  );
  const big = kind === 'tablet';
  const cols = 10;
  const [tw, th] = big ? [384, 240] : [216, 468];
  const gap = 18;
  const head = 150;
  const label = 34;
  const rows = Math.ceil(items.length / (big ? 5 : cols));
  const c = big ? 5 : cols;
  const W = gap + c * (tw + gap);
  const H = head + rows * (th + label + gap) + gap;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${C.bg}"/>`;
  svg += wordmark(gap, 70, 44, { cursor: C.red }).svg;
  svg += text(
    F.mono,
    `WALLPAPERS  ${big ? '2560 x 1600' : '1440 x 3120'}  ${items.length} files${kind === 'new' ? '  NEW IN ROUND 2' : ''}  ghostbee.io/wallpapers`,
    { x: gap, y: 116, size: 20, fill: C.muted },
  );
  const comp = [];
  for (const [i, it] of items.entries()) {
    const x = gap + (i % c) * (tw + gap);
    const y = head + Math.floor(i / c) * (th + label + gap);
    const src = join(OUT, big ? paths.tablet(it.id) : paths.phone(it.id));
    comp.push({ input: await sharp(src).resize(tw, th).png().toBuffer(), left: x, top: y });
    svg += `<rect x="${x - 1}" y="${y - 1}" width="${tw + 2}" height="${th + 2}" fill="none" stroke="${C.line2}"/>`;
    svg += text(F.mono, it.id, {
      x,
      y: y + th + 24,
      size: 18,
      fill: it.palette === 'online' ? C.green : C.fg,
    });
  }
  svg += '</svg>';
  const out = join(dir, `contact-sheet-${kind}.png`);
  await sharp(Buffer.from(svg)).composite(comp).png({ compressionLevel: 9 }).toFile(out);
  console.log(out);
}

await sheet('phone');
await sheet('tablet');
await sheet('new');
