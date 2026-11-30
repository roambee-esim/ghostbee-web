import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkDist } from '../scripts/check-dist.mjs';
import { dist } from './helpers/dist';

/** The install visualizer (/install/visual): built pages, CSP safety, a11y basics, motion rules. */
let out = '';
const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const pre = (l: string) => (l === 'en' ? '' : `${l}/`);
const page = (p: string) => readFileSync(join(out, p), 'utf8');
const visual = (l: string) => page(`${pre(l)}install/visual.html`);
const INSTALLER = 'href="https://grapheneos.org/install/web"';

/** The markup of one scene (`<li … id="scene-N">` up to the next scene or the checklist). */
function scene(html: string, n: number): string {
  const start = html.indexOf(`id="scene-${n}"`);
  expect(start, `scene ${n}`).toBeGreaterThan(-1);
  const next = html.indexOf(`id="scene-${n + 1}"`, start);
  const end = next > -1 ? next : html.indexOf('data-vz-checklist', start);
  return html.slice(start, end);
}

beforeAll(async () => {
  out = await dist('preview');
}, 240_000);

describe('install visualizer', () => {
  it('builds in all 10 locales and passes the dist checks (no inline script or style)', () => {
    for (const l of LOCALES)
      expect(existsSync(join(out, `${pre(l)}install/visual.html`)), l).toBe(true);
    expect(checkDist(out, { launched: false, seo: true })).toEqual([]);
    const html = visual('en');
    expect(html).toMatch(/<script type="module" src="\/_assets\/Visualizer[^"]+\.js">/);
    const inline = [...html.matchAll(/<script\b([^>]*)>/g)].filter(
      (m) => !/\bsrc=/.test(m[1]!) && !/type="application\/ld\+json"/.test(m[1]!),
    );
    expect(inline).toEqual([]);
  });

  it('has ten scenes, each with a text description, and an aria-live region', () => {
    for (const l of LOCALES) {
      const html = visual(l);
      expect(html, l).toContain('aria-live="polite"');
      for (let n = 0; n <= 9; n++) {
        const s = scene(html, n);
        expect(s, `${l} scene ${n}`).toMatch(
          /<figcaption class="vz-scene__cap">[^<]{20,}<\/figcaption>/,
        );
        expect(s).toMatch(/<div class="vzs[^"]*" aria-hidden="true">/);
      }
    }
  });

  it('gives every button an accessible name and makes controls real buttons', () => {
    for (const l of LOCALES) {
      const html = visual(l);
      for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
        const named = /aria-label="[^"]+"/.test(m[1]!) || m[2]!.replace(/<[^>]+>/g, '').trim();
        expect(named, `${l}: ${m[0].slice(0, 80)}`).toBeTruthy();
        expect(m[1]).toContain('type="button"');
      }
      for (const a of [
        'data-vz-prev',
        'data-vz-next',
        'data-vz-check',
        'data-vz-start',
        'data-vz-exit',
      ])
        expect(html, `${l} ${a}`).toMatch(new RegExp(`<button[^>]*${a}`));
      expect((html.match(/data-vz-go="/g) ?? []).length).toBe(10);
    }
  });

  it('links the official installer prominently, in a new tab, on scenes 4–7', () => {
    for (const l of LOCALES) {
      const html = visual(l);
      for (const n of [4, 5, 6, 7]) {
        const s = scene(html, n);
        expect(s, `${l} scene ${n}`).toContain(INSTALLER);
        expect(s).toMatch(
          /href="https:\/\/grapheneos\.org\/install\/web" target="_blank" rel="noopener noreferrer"/,
        );
      }
      for (const n of [0, 1, 2, 3, 8, 9])
        expect(scene(html, n), `${l} scene ${n}`).not.toContain(INSTALLER);
      // Also in the page head and in the checklist.
      expect((html.match(new RegExp(INSTALLER, 'g')) ?? []).length).toBe(6);
      expect(scene(html, 8)).toContain('https://grapheneos.org/install/web#verifying-installation');
    }
  });

  it('ends with the next steps: eSIM, the app, and the app kit hook', () => {
    const s = scene(visual('de'), 9);
    expect(s).toContain('href="/de/guide/esim"');
    expect(s).toContain('href="/de/guide/download"');
    expect(s).toContain('href="/de/apps"');
    expect(scene(visual('en'), 9)).toContain('href="/apps"');
  });

  it('has a checklist with labelled checkboxes, hidden without JS', () => {
    const html = visual('en');
    expect(html).toMatch(/<section class="vz-check" data-vz-checklist hidden/);
    const boxes = [...html.matchAll(/<input type="checkbox" id="([^"]+)"/g)].map((m) => m[1]!);
    expect(boxes.length).toBeGreaterThan(10);
    for (const id of boxes) expect(html).toContain(`<label for="${id}">`);
  });

  it('mirrors for Arabic but keeps the device screens LTR', () => {
    const html = visual('ar');
    expect(html).toContain('<html lang="ar" dir="rtl"');
    expect(html).toMatch(/class="vzs__screen vzs__screen--term" dir="ltr"/);
    expect(html).toMatch(/class="vzp__ui vzp__ui--boot" dir="ltr"/);
  });

  it('keeps the honest wording', () => {
    for (const l of LOCALES) {
      const html = visual(l);
      expect(html, l).not.toMatch(/anonymous|untraceable/i);
      expect(html, l).not.toMatch(/x GrapheneOS/);
    }
    expect(visual('en')).toContain('GhostBee is not affiliated with the GrapheneOS project.');
  });

  it('animates only under prefers-reduced-motion: no-preference', () => {
    // Every stylesheet that carries visualizer rules (Vite may split or merge chunks).
    const css = readdirSync(join(out, '_assets'))
      .filter((f) => f.endsWith('.css'))
      .map((f) => readFileSync(join(out, '_assets', f), 'utf8'))
      .filter((c) => c.includes('.vzs'))
      .join('\n');
    expect(css).toContain('.vzs__laptop');
    // Strip every no-preference block (brace matching), then no animation may remain.
    let rest = css;
    const open = /@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/g;
    let m: RegExpExecArray | null = open.exec(rest);
    expect(m).toBeTruthy();
    while (m) {
      let depth = 1;
      let i = m.index + m[0].length;
      for (; i < rest.length && depth; i++) depth += rest[i] === '{' ? 1 : rest[i] === '}' ? -1 : 0;
      rest = rest.slice(0, m.index) + rest.slice(i);
      open.lastIndex = 0;
      m = open.exec(rest);
    }
    expect(rest).not.toMatch(/(?:^|[;{])animation(?:-name)?:\s*vz-/);
    expect(rest).not.toMatch(/\.vz[^{]*\{[^}]*transition:\s*transform/);
  });

  it('lends the installer its scenes: phone-only ones have no laptop, no cable, no step tag', () => {
    for (const l of LOCALES) {
      const html = page(`${pre(l)}install.html`);
      const scenes = [
        ...html.matchAll(/<div class="ins-scene">([\s\S]*?)<\/div>\s*<\/div>\s*<\/section>/g),
      ];
      expect(scenes.length, l).toBeGreaterThan(3);
      expect(html, l).not.toContain('vzs__tag');
      const solo = [...html.matchAll(/class="vzs vzs--(\d+)[^"]*vzs--solo"/g)].map((m) => m[1]);
      expect(solo, l).toEqual(['5', '6', '7']);
    }
    // The stage carries its own colour tokens (not only the player root .vz).
    const css = readdirSync(join(out, '_assets'))
      .filter((f) => f.endsWith('.css'))
      .map((f) => readFileSync(join(out, '_assets', f), 'utf8'))
      .join('\n');
    expect(css).toMatch(/[,}]\.vzs\{[^}]*--vz-screen:/);
    // A solo stage really leaves the laptop out (not just hides it).
    const en = page('install.html');
    const i = en.indexOf('vzs--solo');
    const soloStage = en.slice(i, en.indexOf('vzs__phone', i));
    expect(soloStage).not.toContain('vzs__laptop');
    expect(soloStage).not.toContain('vzs__cable');
  });

  it('links the visualizer from the written install guide in every locale', () => {
    for (const l of LOCALES) {
      const html = page(`${pre(l)}guide/install.html`);
      expect(html, l).toMatch(
        new RegExp(`class="vzcard[^"]*" href="/${l === 'en' ? '' : `${l}/`}install/visual"`),
      );
    }
  });
});
