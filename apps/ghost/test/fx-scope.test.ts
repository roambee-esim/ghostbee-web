/// <reference lib="dom" />
// @vitest-environment happy-dom
/**
 * Scope of the site effects (src/scripts/fx-scope.ts, used by fx.ts): the heading decrypt and the
 * terminal typing run on reading pages only, never inside the App Kit wizard, the Pixel installer,
 * the visualizer player, dialogs, live regions or `data-fx="off"`, and never on a heading that a
 * script fills in or rewrites.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  decryptable,
  decryptTargets,
  FX_OFF,
  textOf,
  typingTargets,
} from '../src/scripts/fx-scope';

const ids = (els: Element[]) => els.map((e) => e.id);

beforeEach(() => {
  document.body.innerHTML = `
    <header class="page-head"><h1 id="page-h1">Guide</h1></header>
    <main id="main">
      <h2 id="plain">Why GrapheneOS</h2>
      <section class="hero"><h2 id="hero">Hero</h2></section>
      <details><summary><h2 id="summary">FAQ</h2></summary></details>
      <section class="ak" data-ak><h1 id="ak-h">App Kit</h1><h2 id="ak-step">Review</h2></section>
      <article data-app='{"id":"x"}'><h2 id="card">Card</h2></article>
      <div class="ins" id="ins-app" data-fx="off"><h2 id="ins-step">Unlock</h2></div>
      <div class="vz" data-vz><h2 id="vz-scene">Scene</h2></div>
      <dialog open><h2 id="dlg">Confirm</h2></dialog>
      <div role="dialog"><h2 id="role-dlg">Confirm</h2></div>
      <div aria-live="polite"><h2 id="live">Status</h2></div>
      <section data-fx="off"><h2 id="off">Off</h2></section>
      <h2 id="off-self" data-fx="off">Off too</h2>
      <h2 id="empty"></h2>
      <h2 id="scripted" data-c="title">Set by a script</h2>
      <div class="term"><code id="code-ok">adb devices</code></div>
      <section data-ak><div class="term"><code id="code-ak">adb install</code></div></section>
      <dialog><div class="term"><code id="code-dlg">fastboot</code></div></dialog>
    </main>`;
});

describe('fx scope', () => {
  it('decrypts only reading-page headings', () => {
    expect(ids(decryptTargets(document))).toEqual(['page-h1', 'plain']);
  });

  it('never decrypts inside app roots, dialogs, live regions or data-fx="off"', () => {
    for (const id of [
      'ak-step',
      'card',
      'ins-step',
      'vz-scene',
      'dlg',
      'role-dlg',
      'live',
      'off',
      'off-self',
    ])
      expect(decryptable(document.getElementById(id)!), id).toBe(false);
  });

  it('skips headings a script fills in or rewrites', () => {
    expect(decryptable(document.getElementById('empty')!)).toBe(false);
    expect(decryptable(document.getElementById('scripted')!)).toBe(false);
  });

  it('types only terminal lines outside app UIs and dialogs', () => {
    expect(ids(typingTargets(document))).toEqual(['code-ok']);
  });

  it('compares heading text ignoring whitespace', () => {
    const h = document.getElementById('plain')!;
    const before = textOf(h);
    h.innerHTML = '  Why\n   <b>GrapheneOS</b> ';
    expect(textOf(h)).toBe(before);
    h.textContent = 'Changed';
    expect(textOf(h)).not.toBe(before);
  });

  it('the real app roots carry data-fx="off" or match FX_OFF', () => {
    const src = (f: string) =>
      readFileSync(join(import.meta.dirname, '../src/components', f), 'utf8');
    expect(src('appkit/AppKit.astro')).toMatch(
      /class:list=\{\['ak',[^>]*?\s+data-ak\s[^>]*?data-fx="off"/,
    );
    expect(src('installer/Installer.astro')).toMatch(/id="ins-app" data-fx="off"/);
    expect(src('visualizer/Visualizer.astro')).toMatch(/data-vz data-fx="off"/);
    // The gate and the confirm dialogs are <dialog>s, covered by FX_OFF.
    expect(src('installer/Gate.astro')).toMatch(/<dialog class="ins-gate/);
    expect(FX_OFF).toContain('dialog');
  });
});
