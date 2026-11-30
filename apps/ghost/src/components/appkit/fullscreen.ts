/**
 * Fullscreen for the App Kit installer: the Fullscreen API when the browser has it and allows it
 * (needs a user gesture: the Start button), else a "fills the window" fallback (a CSS class that
 * makes the installer a fixed overlay and locks page scroll). iPhone Safari has no element
 * fullscreen, so it always takes the fallback.
 */

export type FullscreenMode = 'native' | 'fallback';

interface FsElement {
  requestFullscreen?: (o?: FullscreenOptions) => Promise<void>;
  webkitRequestFullscreen?: () => void;
  classList: { add(c: string): void; remove(c: string): void };
}
interface FsDocument {
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
  fullscreenEnabled?: boolean;
  documentElement: { classList: { add(c: string): void; remove(c: string): void } };
}

export const FALLBACK_CLASS = 'ak-fs';
export const LOCK_CLASS = 'ak-lock';

export async function enterFullscreen(el: FsElement, doc: FsDocument): Promise<FullscreenMode> {
  // The overlay class is always set: in native fullscreen it is the styled root, in the
  // fallback it is what makes the installer fill the window.
  el.classList.add(FALLBACK_CLASS);
  doc.documentElement.classList.add(LOCK_CLASS);
  try {
    if (doc.fullscreenEnabled !== false && typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen({ navigationUI: 'hide' });
      return 'native';
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      el.webkitRequestFullscreen();
      return 'native';
    }
  } catch {
    // Denied (Permissions-Policy, no user gesture, iframe…): the fallback stays.
  }
  return 'fallback';
}

export async function exitFullscreen(el: FsElement, doc: FsDocument): Promise<void> {
  el.classList.remove(FALLBACK_CLASS);
  doc.documentElement.classList.remove(LOCK_CLASS);
  try {
    if (doc.fullscreenElement && doc.exitFullscreen) await doc.exitFullscreen();
    else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) doc.webkitExitFullscreen();
  } catch {
    // Already left (Esc).
  }
}

/* ---- keeping fullscreen across the browser's USB device chooser ------------------------------ */

/**
 * Chrome leaves fullscreen when `navigator.usb.requestDevice()` opens its device chooser (and
 * for some permission prompts). `FullscreenKeeper` brings it back:
 *
 * - wrap every chooser call in `around(fn)`. If the session was fullscreen and fullscreen dropped
 *   while the chooser was open (or within `graceMs` after it closed), the keeper calls
 *   `requestFullscreen()` right away. The browser often refuses that (no user activation left);
 *   then it re-enters on the next pointerdown / pointerup / keydown anywhere in the wizard (a
 *   listener that removes itself once fullscreen is back) and meanwhile reports `chooser`, so
 *   the UI shows a small "Back to fullscreen" control;
 * - a drop the chooser did not cause (Esc, F11, the browser's own UI) is the user's choice: the
 *   keeper never forces them back. It reports `user` (the UI shows only the small control) and
 *   stays out of the way until `back()` is called from a click;
 * - the window-filling layout (FALLBACK_CLASS) is never touched here, so nothing moves on screen
 *   when fullscreen drops or comes back.
 *
 * Pure apart from the injected element and document (test/wizard-flow.test.ts fakes both).
 */
export type KeeperState = 'none' | 'chooser' | 'user';

interface KeeperListeners {
  addEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void;
  removeEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void;
}
export type KeeperElement = Pick<FsElement, 'requestFullscreen' | 'webkitRequestFullscreen'> &
  KeeperListeners;
export type KeeperDocument = Pick<FsDocument, 'fullscreenElement' | 'webkitFullscreenElement'> &
  KeeperListeners;

export interface KeeperOptions {
  /** Called whenever the state changes: show the "Back to fullscreen" control unless `none`. */
  onState?: (s: KeeperState) => void;
  /** A fullscreen drop this soon after the chooser closed still counts as the chooser's. */
  graceMs?: number;
  now?: () => number;
}

const REARM_EVENTS = ['pointerdown', 'pointerup', 'keydown'] as const;

export class FullscreenKeeper {
  #state: KeeperState = 'none';
  /** The session is (or should be) in native fullscreen. */
  #wanted = false;
  #listening = false;
  #choosers = 0;
  #lost = false;
  #graceUntil = 0;
  #armed = false;
  readonly #grace: number;
  readonly #now: () => number;

  constructor(
    private readonly el: KeeperElement,
    private readonly doc: KeeperDocument,
    private readonly opts: KeeperOptions = {},
  ) {
    this.#grace = opts.graceMs ?? 1500;
    this.#now = opts.now ?? (() => Date.now());
  }

  get state(): KeeperState {
    return this.#state;
  }
  get fullscreen(): boolean {
    return !!(this.doc.fullscreenElement ?? this.doc.webkitFullscreenElement);
  }
  /** True while the keeper waits for a tap or key to re-enter (after a chooser). */
  get armed(): boolean {
    return this.#armed;
  }

  /** Start watching (after `enterFullscreen`); `native` says whether fullscreen was reached. */
  start(native: boolean) {
    this.#wanted = native && this.fullscreen;
    if (!this.#listening) {
      this.#listening = true;
      this.doc.addEventListener('fullscreenchange', this.#onChange);
      this.doc.addEventListener('webkitfullscreenchange', this.#onChange);
    }
    this.#set('none');
  }

  /** Session over: no more re-entry, no control. */
  stop() {
    this.#disarm();
    if (this.#listening) {
      this.#listening = false;
      this.doc.removeEventListener('fullscreenchange', this.#onChange);
      this.doc.removeEventListener('webkitfullscreenchange', this.#onChange);
    }
    this.#wanted = false;
    this.#lost = false;
    this.#choosers = 0;
    this.#set('none');
  }

  /** Runs a call that opens the browser's USB chooser, then restores fullscreen if it dropped. */
  async around<T>(fn: () => Promise<T>): Promise<T> {
    this.#choosers++;
    try {
      return await fn();
    } finally {
      this.#choosers--;
      if (this.#choosers === 0) {
        this.#graceUntil = this.#now() + this.#grace;
        if (this.#lost) await this.#restore(true);
      }
    }
  }

  /** "Back to fullscreen" (call it from a click: that is the user activation it needs). */
  async back(): Promise<boolean> {
    return this.#restore(false);
  }

  #set(s: KeeperState) {
    if (s === this.#state) return;
    this.#state = s;
    this.opts.onState?.(s);
  }

  readonly #onChange = () => {
    if (this.fullscreen) {
      this.#wanted = true;
      this.#lost = false;
      this.#disarm();
      this.#set('none');
      return;
    }
    if (!this.#wanted) return;
    if (this.#choosers > 0) {
      // the chooser took fullscreen away: restore once it closes (around → finally)
      this.#lost = true;
      this.#set('chooser');
      return;
    }
    if (this.#now() < this.#graceUntil) {
      this.#lost = true;
      void this.#restore(true);
      return;
    }
    // Esc / F11 / browser UI: the user's choice. Never force them back.
    this.#wanted = false;
    this.#lost = false;
    this.#disarm();
    this.#set('user');
  };

  async #restore(auto: boolean): Promise<boolean> {
    if (this.fullscreen) {
      this.#lost = false;
      this.#disarm();
      this.#set('none');
      return true;
    }
    try {
      if (typeof this.el.requestFullscreen === 'function') {
        await this.el.requestFullscreen({ navigationUI: 'hide' });
      } else if (typeof this.el.webkitRequestFullscreen === 'function') {
        this.el.webkitRequestFullscreen();
      } else {
        throw new Error('no Fullscreen API');
      }
      this.#wanted = true;
      this.#lost = false;
      this.#disarm();
      this.#set('none');
      return true;
    } catch {
      // No user activation left after the chooser: wait for the next tap or key.
      if (auto && this.#lost) {
        this.#arm();
        this.#set('chooser');
      }
      return false;
    }
  }

  readonly #onInput = (e: Event) => {
    if ((e as KeyboardEvent).key === 'Escape') {
      // Esc while we wait: they don't want fullscreen back.
      this.#wanted = false;
      this.#lost = false;
      this.#disarm();
      this.#set('user');
      return;
    }
    void this.#restore(true);
  };

  #arm() {
    if (this.#armed) return;
    this.#armed = true;
    for (const t of REARM_EVENTS) this.el.addEventListener(t, this.#onInput, true);
  }
  #disarm() {
    if (!this.#armed) return;
    this.#armed = false;
    for (const t of REARM_EVENTS) this.el.removeEventListener(t, this.#onInput, true);
  }
}
