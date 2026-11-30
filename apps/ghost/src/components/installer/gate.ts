/**
 * The entry dialog of the GhostBee Pixel installer: recommends the official installer, links the
 * Installer Terms of Use and Privacy Policy, and enables Continue only when both boxes are
 * ticked. Acceptance is kept in sessionStorage only (never sent anywhere). Esc / Back return to
 * the wizard's first question. Focus stays inside the dialog (native modal + an explicit Tab loop).
 * Tested in test/installer-gate.test.ts (happy-dom).
 */

export const ACCEPT_KEY = 'ghostbee.installer.accepted';
/** Bump when the Installer Terms or Privacy Policy change: everybody is asked again. */
export const TERMS_VERSION = '2026-11-29';

type Store = Pick<Storage, 'getItem' | 'setItem'> | null;

export function sessionStore(): Store {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function hasAccepted(store: Store): boolean {
  try {
    return store?.getItem(ACCEPT_KEY) === TERMS_VERSION;
  } catch {
    return false;
  }
}

function remember(store: Store) {
  try {
    store?.setItem(ACCEPT_KEY, TERMS_VERSION);
  } catch {
    /* storage blocked: the dialog simply shows again next time */
  }
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface Gate {
  open(): void;
  close(): void;
  readonly continueEnabled: boolean;
}

export function initGate(
  dialog: HTMLDialogElement,
  opts: { store: Store; onAccept: () => void; onCancel: () => void },
): Gate {
  const terms = dialog.querySelector<HTMLInputElement>('[data-gate="terms"]');
  const privacy = dialog.querySelector<HTMLInputElement>('[data-gate="privacy"]');
  const cont = dialog.querySelector<HTMLButtonElement>('[data-gate="continue"]');
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-gate="cancel"]');
  if (!terms || !privacy || !cont || !cancel) throw new Error('installer gate: markup missing');

  const sync = () => {
    cont.disabled = !(terms.checked && privacy.checked);
  };
  terms.addEventListener('change', sync);
  privacy.addEventListener('change', sync);
  sync();

  cont.addEventListener('click', () => {
    if (!(terms.checked && privacy.checked)) return;
    remember(opts.store);
    dialog.close();
    opts.onAccept();
  });
  cancel.addEventListener('click', () => {
    dialog.close();
    opts.onCancel();
  });
  // Esc closes the dialog (back to the question).
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    dialog.close();
    opts.onCancel();
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !x.hidden);
    if (f.length === 0) return;
    const first = f[0] as HTMLElement;
    const last = f[f.length - 1] as HTMLElement;
    const active = dialog.ownerDocument.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  });

  return {
    open() {
      sync();
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      }
      dialog.querySelector<HTMLElement>('[data-gate="focus"]')?.focus();
    },
    close() {
      dialog.close();
    },
    get continueEnabled() {
      return !cont.disabled;
    },
  };
}
