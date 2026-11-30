/**
 * Where the site's progressive effects (fx.ts) may run. The heading "decrypt" and the terminal
 * typing are for the reading pages only: never inside an app-like UI (the App Kit wizard, the Pixel
 * installer, the visualizer player), a dialog, a live region, or anything marked `data-fx="off"`,
 * and never on a heading whose text a script sets or changes (it would be drawn over with stale
 * copy, or scramble every time it appears).
 */

/** Section headings that decrypt once on first view (not in a <summary> or the hero). */
export const DECRYPT_HEADINGS = 'main h2, .page-head h1';
const NOT_SECTION = 'summary, .hero';

/** Terminal code lines that type themselves on first view. */
export const TYPING_LINES = '.term code, .foot__sys dl';

/** No effect runs on an element inside any of these. */
export const FX_OFF = [
  '[data-fx="off"]',
  // app-like roots: App Kit cards / wizard, Pixel installer, install visualizer player
  '[data-app]',
  '[data-ak]',
  '#ins-app',
  '.ins',
  '[data-vz]',
  // dialogs and regions whose content changes
  'dialog',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-live]',
  '[role="status"]',
  '[role="alert"]',
  '[role="log"]',
].join(', ');

/** Whether the effects may touch this element (and its text) at all. */
export function fxAllowed(el: Element): boolean {
  return !el.closest(FX_OFF);
}

/**
 * Whether a heading may decrypt: allowed here, with its own text in the HTML (an empty heading is
 * filled in by a script) and no `data-*` hook a script uses to rewrite it (e.g. `data-c="title"`).
 */
export function decryptable(h: Element): boolean {
  if (!fxAllowed(h)) return false;
  if (h.localName === 'h2' && h.closest(NOT_SECTION)) return false;
  if (!h.textContent?.trim()) return false;
  for (const a of h.getAttributeNames()) if (a.startsWith('data-') && a !== 'data-fx') return false;
  return true;
}

/** The headings to observe for the decrypt effect. */
export function decryptTargets(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(DECRYPT_HEADINGS)].filter(decryptable);
}

/** The code lines to arm for the typing effect. */
export function typingTargets(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TYPING_LINES)].filter(fxAllowed);
}

/**
 * The visible text of a heading (what decrypt draws), to notice a script changing it between
 * observing the heading and running the effect.
 */
export const textOf = (h: Element): string => (h.textContent ?? '').replace(/\s+/g, ' ').trim();
