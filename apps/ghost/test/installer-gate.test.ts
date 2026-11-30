/// <reference lib="dom" />
// @vitest-environment happy-dom
/**
 * Gate dialog of the GhostBee Pixel installer: the REAL markup of Gate.astro (expressions
 * replaced by placeholder text) driven by gate.ts. Continue stays disabled until both boxes are
 * ticked; acceptance lives in sessionStorage only; Esc / Back return to the wizard's question;
 * a11y basics.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCEPT_KEY, hasAccepted, initGate, TERMS_VERSION } from '../src/components/installer/gate';

const dir = join(import.meta.dirname, '../src/components/installer');
function markup(file: string): string {
  const src = readFileSync(join(dir, file), 'utf8');
  const tpl = src.slice(src.indexOf('---', 3) + 3);
  return tpl
    .replace(/(\s[\w-]+)=\{[^{}]*(?:\([^()]*\)[^{}]*)*\}/g, '$1="x"')
    .replace(/\{[^{}]*(?:\([^()]*\)[^{}]*)*\}/g, 'text');
}

class MemStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

let dialog: HTMLDialogElement;
beforeEach(() => {
  document.body.innerHTML = markup('Gate.astro');
  dialog = document.querySelector('#ins-gate') as HTMLDialogElement;
});

const $ = <T extends HTMLElement>(s: string) => dialog.querySelector(s) as T;

describe('installer gate', () => {
  it('Continue is disabled until BOTH boxes are ticked', () => {
    const store = new MemStore();
    const onAccept = vi.fn();
    const g = initGate(dialog, { store, onAccept, onCancel: vi.fn() });
    g.open();
    const terms = $<HTMLInputElement>('[data-gate="terms"]');
    const privacy = $<HTMLInputElement>('[data-gate="privacy"]');
    const cont = $<HTMLButtonElement>('[data-gate="continue"]');
    expect(cont.disabled).toBe(true);
    terms.click();
    expect(cont.disabled).toBe(true);
    terms.click();
    privacy.click();
    expect(cont.disabled).toBe(true);
    terms.click();
    expect(cont.disabled).toBe(false);
    expect(g.continueEnabled).toBe(true);
    cont.click();
    expect(onAccept).toHaveBeenCalledOnce();
    expect(store.getItem(ACCEPT_KEY)).toBe(TERMS_VERSION);
    expect(hasAccepted(store)).toBe(true);
  });

  it('a disabled Continue does nothing, nothing is stored', () => {
    const store = new MemStore();
    const onAccept = vi.fn();
    initGate(dialog, { store, onAccept, onCancel: vi.fn() }).open();
    $<HTMLButtonElement>('[data-gate="continue"]').click();
    expect(onAccept).not.toHaveBeenCalled();
    expect(hasAccepted(store)).toBe(false);
  });

  it('an acceptance of an older terms version does not count', () => {
    const store = new MemStore();
    store.setItem(ACCEPT_KEY, '2026-01-01');
    expect(hasAccepted(store)).toBe(false);
    expect(hasAccepted(null)).toBe(false);
  });

  it('Esc and Back return to the wizard (onCancel)', () => {
    const onCancel = vi.fn();
    initGate(dialog, { store: new MemStore(), onAccept: vi.fn(), onCancel }).open();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    $<HTMLButtonElement>('[data-gate="cancel"]').click();
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('a11y basics: labelled modal dialog, labelled checkboxes, real buttons, new-tab links', () => {
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.getAttribute('aria-labelledby')).toBe('ins-gate-h');
    expect(dialog.querySelector('#ins-gate-h')?.tagName).toBe('H2');
    expect(dialog.getAttribute('aria-describedby')).toBe('ins-gate-intro');
    for (const box of dialog.querySelectorAll('input[type="checkbox"]')) {
      expect(box.closest('label')?.textContent?.trim().length).toBeGreaterThan(0);
    }
    for (const b of dialog.querySelectorAll('button'))
      expect(b.getAttribute('type')).toBe('button');
    const cont = $<HTMLButtonElement>('[data-gate="continue"]');
    expect(cont.hasAttribute('disabled')).toBe(true);
    expect(cont.getAttribute('aria-describedby')).toBe('ins-gate-hint');
    const blank = [...dialog.querySelectorAll('a[target="_blank"]')];
    expect(blank.length).toBe(3);
    for (const a of blank) expect(a.getAttribute('rel')).toContain('noopener');
  });

  it('the installer part markup: labelled region, progress bars, confirm dialog, no own log', () => {
    document.body.innerHTML = markup('Installer.astro');
    const app = document.querySelector('#ins-app') as HTMLDialogElement; // (typed like the gate: worker tsconfig has no DOM lib)
    expect(app.getAttribute('role')).toBe('region');
    expect(app.getAttribute('aria-labelledby')).toBe('ins-name');
    expect(app.querySelector('#ins-name')).not.toBeNull();
    // one live log for the whole wizard session: it lives in AppKit.astro, not here
    expect(app.querySelector('[role="log"]')).toBeNull();
    const kit = readFileSync(join(dir, '../appkit/AppKit.astro'), 'utf8');
    expect(kit.match(/role="log"/g)).toHaveLength(1);
    expect(kit).toMatch(/role="log" aria-live="polite"/);
    for (const p of app.querySelectorAll('progress')) {
      expect(app.querySelector(`label[for="${p.id}"]`)).not.toBeNull();
    }
    const c = app.querySelector('#ins-confirm') as HTMLDialogElement;
    expect(c.tagName).toBe('DIALOG');
    expect(c.getAttribute('aria-labelledby')).toBe('ins-confirm-h');
    expect(app.querySelector('[data-c="yes"]')?.hasAttribute('disabled')).toBe(true);
    expect(app.querySelector('[data-act="lock"]')?.hasAttribute('disabled')).toBe(true);
    expect(app.querySelector('[data-ins="warn"]')?.getAttribute('role')).toBe('alert');
    expect(app.querySelector('.ins__official')?.getAttribute('target')).toBe('_blank');
    // no Next / Back / Exit of its own: the wizard drives the sub-steps
    expect(app.querySelector('[data-ins="next"], [data-ins="back"], [data-ins="exit"]')).toBeNull();
  });
  it('Back in the gate stays in the wizard (no navigation to the guide)', () => {
    expect($('[data-gate="cancel"]').hasAttribute('data-href')).toBe(false);
  });
});

describe('busy USB message', () => {
  it('shows adb kill-server as one unbreakable <code>, the rest as text', async () => {
    const { setTextWithCommands } = await import('../src/components/appkit/cmd');
    const p = document.createElement('p');
    setTextWithCommands(p, 'Close it or run “adb kill-server”. On a Mac, run “adb kill-server”.');
    const codes = [...p.querySelectorAll('code')];
    expect(codes.map((c) => c.textContent)).toEqual(['adb kill-server', 'adb kill-server']);
    expect(codes[0]?.className).toBe('gw-cmd');
    expect(p.textContent).toBe(
      'Close it or run “adb kill-server”. On a Mac, run “adb kill-server”.',
    );
    setTextWithCommands(p, '<b>no html</b>');
    expect(p.querySelector('b')).toBeNull();
  });
});
