#!/usr/bin/env node
/**
 * Social card for ghostbee.io (GhostBee): public/brand/og.png (1200 x 630) from the owner's base image
 * public/brand/ghost-og-base.png (mark on the left, empty right side) + our HUD frame, a thin red
 * rule and the title, drawn as paths by satori from the OFL font in scripts/fonts (dev only, never
 * served). Output is committed; the build does not run this.
 *
 *   pnpm --filter @ghostbee/ghost brand
 *
 * The icons (favicon-16/32/48/192.png, apple-touch-icon.png, brand/ghost-icon-*.png,
 * brand/ghost-mark-*.png) are the owner's final files and are used as they are.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '../public');

const font = readFileSync(join(here, 'fonts/JetBrainsMono-Bold.ttf'));
/** One line of text as an SVG (glyphs converted to paths by satori: no system font involved). */
const text = async (spans, size, width = 540) =>
  Buffer.from(
    await satori(
      {
        type: 'div',
        props: {
          style: { display: 'flex', fontFamily: 'JetBrains Mono', fontSize: size, fontWeight: 700 },
          children: spans.map(([t, color]) => ({
            type: 'span',
            props: { style: { color }, children: t },
          })),
        },
      },
      {
        width,
        height: Math.round(size * 1.3),
        fonts: [{ name: 'JetBrains Mono', data: font, weight: 700 }],
      },
    ),
  );

const frame = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <g fill="none" stroke="#A9ADB3" stroke-width="2">
      <path d="M40 88V40h48M1112 40h48v48M1160 542v48h-48M88 590H40v-48"/>
    </g>
    <path d="M640 330h480" stroke="#FF4438" stroke-width="2"/>
    <circle cx="640" cy="330" r="5" fill="#FF4438"/>
  </svg>`,
);

// The wordmark as in the site header: GHOSTBEE with the red cursor.
const [title, sub, host] = await Promise.all([
  text(
    [
      ['GHOSTBEE', '#E8E6E1'],
      ['_', '#FF4438'],
    ],
    72,
  ),
  text([['eSIM for GrapheneOS', '#A9ADB3']], 32),
  text([['ghostbee.io', '#8B9198']], 24),
]);

await sharp(join(pub, 'brand/ghost-og-base.png'))
  .composite([
    { input: frame, top: 0, left: 0 },
    { input: title, top: 218, left: 640 },
    { input: sub, top: 356, left: 640 },
    { input: host, top: 520, left: 640 },
  ])
  .png({ compressionLevel: 9 })
  .toFile(join(pub, 'brand/og.png'));
console.log('brand: public/brand/og.png');
