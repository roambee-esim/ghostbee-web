import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ghostGuideFiles } from '@ghostbee/i18n/ghost-guides';
import en from '@ghostbee/i18n/locales/en/ghost.json';
import { describe, expect, it } from 'vitest';

/**
 * Delivered guide images in public/shots (SHOTLIST.md): every file belongs to a known slot with
 * the right format, diagrams are plain self-contained SVG (served under the site's strict CSP and
 * shown with <img>), and screenshots are portrait WebP, 1080 px wide.
 */

const dir = join(__dirname, '../public/shots');
const files = readdirSync(dir).filter((f) => !f.startsWith('.'));

/** Slot id → kind, from the EN guide files (library) and the `shots.*` keys (Shot.astro). */
type Section = { blocks?: { type: string; shot?: string; kind?: string }[] };
const slots = new Map<string, string>();
for (const g of Object.values(ghostGuideFiles.en ?? {})) {
  for (const s of (g.sections as Section[]) ?? [])
    for (const b of s.blocks ?? [])
      if (b.type === 'shot' && b.shot) slots.set(b.shot, b.kind ?? 'screen');
}
for (const id of Object.keys((en as { shots: Record<string, string> }).shots))
  if (!slots.has(id)) slots.set(id, 'screen');

/** Width and height of a WebP file (VP8, VP8L or VP8X). */
function webpSize(buf: Buffer): [number, number] {
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.toString('ascii', 8, 12)).toBe('WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1];
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1];
  }
  expect(chunk).toBe('VP8 ');
  return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
}

describe('delivered shots', () => {
  it('has files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const f of files) {
    const m = /^([a-z0-9-]+)\.(svg|webp)$/.exec(f);
    it(`${f}: known slot, right format`, () => {
      expect(m, f).not.toBeNull();
      const [, id = '', ext] = m as RegExpExecArray;
      expect(slots.has(id), `${id} is not a shot id in any guide or in shots.*`).toBe(true);
      expect(ext).toBe(slots.get(id) === 'diagram' ? 'svg' : 'webp');
    });

    if (f.endsWith('.svg'))
      it(`${f}: self-contained SVG for <img> under the CSP`, () => {
        const svg = readFileSync(join(dir, f), 'utf8');
        expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 560 \d+"/);
        for (const bad of [
          /<script/i,
          /<style/i,
          /\sstyle=/i,
          /<foreignObject/i,
          /\son[a-z]+=/i,
          /@import/i,
        ])
          expect(svg, `${f} ${bad}`).not.toMatch(bad);
        // Only same-document references (#id), never a URL or a web font.
        for (const [, ref = ''] of svg.matchAll(/(?:href|url\()\s*=?\s*"?([^")\s]+)/g))
          expect(ref.startsWith('#') || ref.startsWith('url(#'), `${f}: ${ref}`).toBe(true);
        // Text stays readable: at least 12 px at the 560 px design width.
        for (const [, size] of svg.matchAll(/font-size="(\d+(?:\.\d+)?)"/g))
          expect(Number(size), f).toBeGreaterThanOrEqual(12);
      });

    if (f.endsWith('.webp'))
      it(`${f}: portrait WebP, 1080 px wide`, () => {
        const [w, h] = webpSize(readFileSync(join(dir, f)));
        expect(w).toBe(1080);
        expect(h).toBeGreaterThan(w);
      });
  }
});
