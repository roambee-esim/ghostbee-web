/**
 * One ZIP per wallpaper family (phone + tablet files + a licence note), reproducible: fixed entry
 * dates, stored (WebP is already compressed). Used by the generator (owner copy, manifest sizes)
 * and by the static endpoint src/pages/wallpapers/zip/[file].ts, so the ZIPs are built into dist
 * at `astro build` and the WebP files are not kept twice in the repo.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';

const APP = new URL('../../', import.meta.url).pathname;
const PUB = join(APP, 'public/wallpapers');
const ZIP_DATE = new Date('2026-11-30T12:00:00Z');

export const zipName = (family) => `ghostbee-wallpapers-${family}.zip`;

export const LICENSE = `GhostBee wallpapers
(c) 2026 T&T 2026 Ltd, trading as GhostBee and Roambee. https://ghostbee.io/wallpapers

Free to use as wallpapers on your own devices. Please do not sell them or
present them as your own. The GhostBee name and the bee mark are our brand.

phone/   1440 x 3120 (Pixel 8, 9, 10, Pro and Pro XL: the system crops the centre)
tablet/  2560 x 1600 landscape, for Fold and tablets (some of the set)
`;

/**
 * ZIP bytes of one family. `items`: manifest items ({ id, family, tablet }); `dir`: the
 * public/wallpapers folder (the Astro endpoint passes it: its bundled copy has another URL).
 */
export function familyZip(family, items, dir = PUB) {
  const files = {
    'LICENSE.txt': [new TextEncoder().encode(LICENSE), { level: 0, mtime: ZIP_DATE }],
  };
  for (const it of items.filter((x) => x.family === family)) {
    files[`phone/${it.id}.webp`] = [
      readFileSync(join(dir, `phone/${it.id}.webp`)),
      { level: 0, mtime: ZIP_DATE },
    ];
    if (it.tablet)
      files[`tablet/${it.id}-tablet.webp`] = [
        readFileSync(join(dir, `tablet/${it.id}-tablet.webp`)),
        { level: 0, mtime: ZIP_DATE },
      ];
  }
  return zipSync(files);
}
