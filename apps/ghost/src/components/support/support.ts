/**
 * Shows the result of the browser check (src/lib/browser-support.ts) in BrowserSupport.astro:
 * the "not supported" panel with only the failing reasons, or the soft notes when the tool runs.
 */
import type { HardReason, Support } from '../../lib/browser-support';

export function showSupport(kind: 'installer' | 'appkit', s: Support, doc: Document = document) {
  // A page can hold the same panel twice (the /install hero and the wizard's first question).
  const panels = [...doc.querySelectorAll<HTMLElement>(`[data-bsup="${kind}"]`)];
  for (const panel of panels) {
    panel.hidden = s.ok;
    for (const li of panel.querySelectorAll<HTMLElement>('[data-bsup-reason]'))
      li.hidden = !s.hard.includes(li.dataset.bsupReason as HardReason);
  }
  for (const soft of doc.querySelectorAll<HTMLElement>(`[data-bsup-soft="${kind}"]`)) {
    let any = false;
    for (const li of soft.querySelectorAll<HTMLElement>('[data-bsup-soft-reason]')) {
      li.hidden = !s.ok || !s.soft.includes(li.dataset.bsupSoftReason as Support['soft'][number]);
      any ||= !li.hidden;
    }
    soft.hidden = !any;
  }
  return panels[0] ?? null;
}
