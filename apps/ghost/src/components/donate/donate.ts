/**
 * Donate card (DonateCard.astro), progressive enhancement: "Donate" turns from a link to /donate
 * into a disclosure button that shows the addresses in place; "Maybe later" hides the card for
 * this visit. The choice lives in sessionStorage only (gone when the tab closes); nothing is
 * sent anywhere and nothing records who donated.
 */
export const LATER_KEY = 'ghostbee.donate.later';

function dismissed(): boolean {
  try {
    return window.sessionStorage.getItem(LATER_KEY) === '1';
  } catch {
    return false;
  }
}

function remember() {
  try {
    window.sessionStorage.setItem(LATER_KEY, '1');
  } catch {
    // Storage blocked: the card still hides for this page view.
  }
}

for (const card of document.querySelectorAll<HTMLElement>('[data-donate-card]')) {
  if (dismissed()) {
    card.hidden = true;
    continue;
  }
  const link = card.querySelector<HTMLAnchorElement>('[data-donate-link]');
  const open = card.querySelector<HTMLButtonElement>('[data-donate-open]');
  const later = card.querySelector<HTMLButtonElement>('[data-donate-later]');
  const panel = card.querySelector<HTMLElement>('[data-donate-panel]');
  if (!link || !open || !later || !panel) continue;
  link.hidden = true;
  open.hidden = false;
  later.hidden = false;
  open.addEventListener('click', () => {
    const show = panel.hidden;
    panel.hidden = !show;
    open.setAttribute('aria-expanded', String(show));
  });
  later.addEventListener('click', () => {
    remember();
    // Keep keyboard focus on the step: its heading, else the card's previous control.
    const step = card.parentElement?.closest('section');
    const h = step?.querySelector<HTMLElement>('h2');
    card.hidden = true;
    if (h) {
      if (!h.hasAttribute('tabindex')) h.tabIndex = -1;
      h.focus();
    }
  });
}
