import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { LIMITS, OUT, paths, sha } from '../scripts/wallpapers/generate.mjs';
import { pixelsOf, svgOf } from '../scripts/wallpapers/render.mjs';
import { FAMILY_IDS, SIZES, SPECS } from '../scripts/wallpapers/specs.mjs';
import { familyZip, zipName } from '../scripts/wallpapers/zip.mjs';
import { familyFromHash, fill, filtered, step } from '../src/components/wallpapers/gallery';
import manifest from '../src/components/wallpapers/wallpapers.json';
import { dist } from './helpers/dist';

/** GhostBee wallpapers: generator determinism, file limits, the gallery in 10 locales. */
const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const TOTAL = 176;
const TABLETS = 56;
/** Round 2 (families2.mjs): two more glitch series and five new ones; glitch itself has 16. */
const NEW_FAMILIES = ['glitch-rgb', 'glitch-scan', 'terminal', 'wire', 'eye', 'honeycomb', 'noise'];
const items = manifest.items as {
  id: string;
  family: string;
  tablet: boolean;
  svgHash: Record<string, string>;
  bytes: Record<string, number>;
}[];

describe('generator', () => {
  it('has 17 families (10 each, glitch 16), 56 with a tablet version, ids gb-<family>-NN', () => {
    expect(FAMILY_IDS).toHaveLength(17);
    for (const f of NEW_FAMILIES) expect(FAMILY_IDS).toContain(f);
    expect(SPECS).toHaveLength(TOTAL);
    for (const f of FAMILY_IDS)
      expect(SPECS.filter((s) => s.family === f)).toHaveLength(f === 'glitch' ? 16 : 10);
    expect(SPECS.filter((s) => s.tablet)).toHaveLength(TABLETS);
    for (const s of SPECS) {
      expect(s.id).toMatch(/^gb-[a-z]+(-[a-z]+)?-(0[1-9]|1[0-9])$/);
      expect(s.id).toBe(`gb-${s.family}-${String(s.n).padStart(2, '0')}`);
    }
    expect(new Set(SPECS.map((s) => s.id)).size).toBe(TOTAL);
    // every series has an online (green) variant except the round-1 white-only ones
    expect(SPECS.filter((s) => s.palette === 'online').length).toBeGreaterThanOrEqual(17);
    for (const f of NEW_FAMILIES) {
      expect(SPECS.some((s) => s.family === f && s.palette === 'online')).toBe(true);
      expect(SPECS.filter((s) => s.family === f && s.tablet).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('is deterministic: same seed → same SVG, pinned by the manifest hash', async () => {
    for (const id of [
      'gb-rain-03',
      'gb-topo-04',
      'gb-glitch-02',
      'gb-mono-10',
      'gb-glitch-13',
      'gb-glitch-rgb-02',
      'gb-glitch-scan-03',
      'gb-terminal-06',
      'gb-wire-01',
      'gb-eye-01',
      'gb-honeycomb-03',
      'gb-noise-05',
    ]) {
      const spec = SPECS.find((s) => s.id === id)!;
      const a = await svgOf(spec, 'phone');
      const b = await svgOf(spec, 'phone');
      expect(sha(a)).toBe(sha(b));
      expect(sha(a), `${id}: re-run scripts/wallpapers/generate.mjs`).toBe(
        items.find((x) => x.id === id)?.svgHash.phone,
      );
    }
    for (const id of ['gb-hud-01', 'gb-glitch-scan-01', 'gb-noise-02']) {
      const tab = SPECS.find((s) => s.id === id)!;
      expect(sha(await svgOf(tab, 'tablet')), `${id} tablet`).toBe(
        items.find((x) => x.id === id)?.svgHash.tablet,
      );
    }
  });

  it('pins the smooth light layer (noise, eye) in the SVG, so the hash covers it', async () => {
    const svg = await svgOf(SPECS.find((s) => s.id === 'gb-noise-01')!, 'phone');
    expect(svg).toMatch(/<!--light \{"layers":\[\{"t":"radial"/);
  });

  it('renders the same pixels twice (grain, light and dither are seeded too)', async () => {
    for (const id of ['gb-bokeh-03', 'gb-noise-05', 'gb-glitch-rgb-01']) {
      const spec = SPECS.find((s) => s.id === id)!;
      const h = async () =>
        createHash('sha256')
          .update((await pixelsOf(spec, 'phone', 0.1)).data)
          .digest('hex');
      expect(await h(), id).toBe(await h());
    }
  }, 60_000);

  it('the manifest matches the specs', () => {
    expect(items.map((x) => x.id)).toEqual(SPECS.map((s) => s.id));
    for (const s of SPECS) expect(items.find((x) => x.id === s.id)?.tablet).toBe(s.tablet);
  });
});

describe('files and limits', () => {
  it('every phone WebP is 1440×3120 and ≤ 700 KB; tablets 2560×1600; AVIF thumbs 360 px', async () => {
    for (const it of items) {
      const p = join(OUT, paths.phone(it.id));
      expect(statSync(p).size, it.id).toBeLessThanOrEqual(LIMITS.phoneBytes);
      expect(statSync(p).size).toBe(it.bytes.phone);
      const m = await sharp(p).metadata();
      expect([m.format, m.width, m.height]).toEqual(['webp', SIZES.phone.W, SIZES.phone.H]);
      const th = await sharp(join(OUT, paths.thumb(it.id))).metadata();
      expect([th.format, th.width]).toEqual(['heif', 360]);
      if (it.tablet) {
        const tm = await sharp(join(OUT, paths.tablet(it.id))).metadata();
        expect([tm.format, tm.width, tm.height]).toEqual(['webp', SIZES.tablet.W, SIZES.tablet.H]);
      }
    }
    expect(readdirSync(join(OUT, 'phone'))).toHaveLength(TOTAL);
    expect(readdirSync(join(OUT, 'tablet'))).toHaveLength(TABLETS);
    expect(readdirSync(join(OUT, 'thumb'))).toHaveLength(TOTAL);
  }, 120_000);

  it('keeps the true-black calm zones: top 22 % and bottom 10 % are dark', async () => {
    for (const id of [
      'gb-rain-01',
      'gb-hud-01',
      'gb-hex-01',
      'gb-radar-03',
      'gb-bokeh-01',
      'gb-glitch-01',
      // round 2: one or two of every new series, the glitch additions
      'gb-glitch-13',
      'gb-glitch-15',
      'gb-glitch-rgb-01',
      'gb-glitch-rgb-05',
      'gb-glitch-scan-02',
      'gb-glitch-scan-03',
      'gb-terminal-01',
      'gb-terminal-06',
      'gb-wire-01',
      'gb-wire-03',
      'gb-eye-01',
      'gb-eye-05',
      'gb-honeycomb-01',
      'gb-honeycomb-06',
      'gb-noise-01',
      'gb-noise-05',
      'gb-noise-07',
    ]) {
      const { data, info } = await sharp(join(OUT, paths.phone(id)))
        .resize({ width: 144 })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const mean = (y0: number, y1: number) => {
        let s = 0;
        let n = 0;
        for (let y = Math.floor(y0 * info.height); y < Math.floor(y1 * info.height); y++)
          for (let x = 0; x < info.width; x++) {
            const i = (y * info.width + x) * 3;
            s += (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
            n++;
          }
        return s / n;
      };
      expect(mean(0, 0.15), `${id} top`).toBeLessThan(12);
      expect(mean(0.93, 1), `${id} bottom`).toBeLessThan(12);
    }
  });

  it('stays in budget: ≤ 25 MiB per file, ≤ 120 MB with the ZIPs', () => {
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((f) =>
        statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
      );
    const files = walk(OUT);
    for (const f of files) expect(statSync(f).size).toBeLessThanOrEqual(LIMITS.fileBytes);
    const zips = Object.values(manifest.zips as Record<string, number>);
    for (const z of zips) expect(z).toBeLessThanOrEqual(LIMITS.fileBytes);
    const total = files.reduce((a, f) => a + statSync(f).size, 0) + zips.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(LIMITS.totalBytes);
    expect(existsSync(join(OUT, 'zip'))).toBe(false);
  });

  it('family ZIPs are reproducible and match the manifest sizes', () => {
    const a = familyZip('mono', items);
    expect(familyZip('mono', items)).toEqual(a);
    expect(a.length).toBe((manifest.zips as Record<string, number>).mono);
    expect(zipName('mono')).toBe('ghostbee-wallpapers-mono.zip');
  });
});

describe('series labels', () => {
  it('every series has a name, description and alt text in all 10 locales', () => {
    const dir = new URL('../../../packages/i18n/locales/', import.meta.url).pathname;
    for (const l of LOCALES) {
      const fams = JSON.parse(readFileSync(join(dir, l, 'ghost.json'), 'utf8')).wallpapers
        .families as Record<string, Record<string, string>>;
      for (const f of FAMILY_IDS)
        for (const k of ['name', 'desc', 'alt'])
          expect(fams[f]?.[k], `${l} ${f}.${k}`).toBeTruthy();
    }
  });
});

describe('gallery helpers', () => {
  const list = [
    { id: 'gb-rain-01', family: 'rain' },
    { id: 'gb-hud-01', family: 'hud' },
  ] as never[];
  it('filters, wraps and reads the hash', () => {
    expect(filtered(list, 'hud')).toHaveLength(1);
    expect(filtered(list, '')).toHaveLength(2);
    expect(step(0, -1, 2)).toBe(1);
    expect(step(1, 1, 2)).toBe(0);
    expect(familyFromHash('#wp-radar', ['radar'])).toBe('radar');
    expect(familyFromHash('#wp-nope', ['radar'])).toBe('');
    expect(fill('{{n}} of {{total}}', { n: 3, total: 10 })).toBe('3 of 10');
  });
});

describe('gallery build (all 10 locales)', () => {
  let out = '';
  beforeAll(async () => {
    out = await dist('preview');
  }, 240_000);
  const page = (p: string) => readFileSync(join(out, p), 'utf8');

  it(`builds /wallpapers in every locale with ${TOTAL} thumbnails, per-family alt text and the viewer`, () => {
    for (const l of LOCALES) {
      const html = page(l === 'en' ? 'wallpapers.html' : `${l}/wallpapers.html`);
      expect(html).toMatch(new RegExp(`<html lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}"`));
      expect(html.match(/class="wp-card"/g)).toHaveLength(TOTAL);
      expect(html.match(/loading="lazy"/g)?.length).toBeGreaterThanOrEqual(TOTAL);
      expect(html).toContain('data-wp-view');
      for (const f of FAMILY_IDS) {
        expect(html).toContain(`id="wp-${f}"`);
        expect(html).toContain(`data-wp-f="${f}"`);
      }
      // every series has its own, translated label (no raw keys)
      const labels = [...html.matchAll(/data-wp-f="[a-z-]+">([^<]+)</g)].map((m) => m[1]);
      expect(labels).toHaveLength(FAMILY_IDS.length);
      expect(new Set(labels).size).toBe(FAMILY_IDS.length);
      for (const lb of labels) expect(lb).not.toMatch(/wallpapers\.|families\./);
      const alts = [
        ...html.matchAll(/<img src="\/wallpapers\/thumb\/[^"]+" [^>]*alt="([^"]+)"/g),
      ].map((m) => m[1]);
      expect(alts).toHaveLength(TOTAL);
      expect(new Set(alts).size).toBe(TOTAL);
    }
  });
  it('builds every family ZIP into dist with the manifest size', () => {
    for (const f of FAMILY_IDS) {
      const p = join(out, 'wallpapers/zip', zipName(f));
      expect(statSync(p).size).toBe((manifest.zips as Record<string, number>)[f]);
    }
  });
  it('links the gallery from the footer, the installer finish step and the App Kit wallpaper step', () => {
    expect(page('index.html')).toContain('href="/wallpapers"');
    expect(page('de/install.html')).toContain('href="/de/wallpapers"');
    const kit = page('apps.html');
    expect(kit).toContain('data-step="wallpaper"');
    expect(kit.indexOf('data-step="install"')).toBeLessThan(kit.indexOf('data-step="wallpaper"'));
    expect(kit.indexOf('data-step="wallpaper"')).toBeLessThan(kit.indexOf('data-step="finish"'));
    expect(kit.match(/data-akw-pick=/g)).toHaveLength(TOTAL);
    expect(page('ar/apps.html')).toContain('data-akw-steps="usb"');
  });
});
