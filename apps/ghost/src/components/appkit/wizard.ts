/**
 * The GhostBee setup wizard's step gating (pure; test/wizard-flow.test.ts, test/appkit-client.
 * test.ts). One wizard, two parts:
 *
 *   start      "Is GrapheneOS already on your Pixel?"  yes → apps part, no / not sure → os
 *   os         the GhostBee Pixel installer (its own sub-steps, src/components/installer/app.ts),
 *              behind the installer gate (terms + privacy) and the browser check
 *   setup      bridge: the phone starts GrapheneOS, first-boot setup, developer options, USB
 *              debugging; a checkbox confirms it
 *   choose → review → method → install   the App Kit
 *   wallpaper  optional, skippable
 *   finish
 *
 * Rail parts: GrapheneOS (start + os) · Set up · Apps (choose…install) · Wallpapers · Finish.
 * /install starts at `start`; /apps is a deep link into the apps part (path `has-os`).
 *
 * Rules:
 * - only `choose` is usable before the fullscreen session started (the /apps page shows it);
 * - `os` needs path `needs-os`, a browser that can run the installer and the installer gate
 *   accepted; `setup` needs a flash without errors in this session;
 * - on the `needs-os` path the apps part needs the bridge step confirmed;
 * - review / method need ≥ 1 selected app;
 * - install needs a method; USB also needs the Installer Terms accepted and WebUSB;
 * - wallpaper (optional: Next goes on to finish) and finish need the install step done
 *   (Obtainium: the import file or links were produced; USB: the run finished);
 * - while the phone is busy (installer step, USB install, wallpapers pushed) nothing moves;
 * - leaving the session after a USB run requires the "USB debugging is off" confirmation.
 */

export const STEPS = [
  'start',
  'os',
  'setup',
  'choose',
  'review',
  'method',
  'install',
  'wallpaper',
  'finish',
] as const;
export type Step = (typeof STEPS)[number];
export type Method = 'obtainium' | 'usb';
/** unknown: not answered yet; has-os: GrapheneOS is on the phone; needs-os: install it first. */
export type Path = 'unknown' | 'has-os' | 'needs-os';

export const PARTS = ['os', 'setup', 'apps', 'wallpaper', 'finish'] as const;
export type Part = (typeof PARTS)[number];
/** The App Kit sub-steps shown under the "Apps" part. */
export const APP_STEPS = ['choose', 'review', 'method', 'install'] as const;

export function partOf(s: Step): Part {
  if (s === 'start' || s === 'os') return 'os';
  if (s === 'setup' || s === 'wallpaper' || s === 'finish') return s;
  return 'apps';
}

export interface WizardState {
  started: boolean;
  step: Step;
  path: Path;
  selected: number;
  method: Method | null;
  termsAccepted: boolean;
  usbSupported: boolean;
  /** The browser can run the Pixel installer (WebUSB, HTTPS, Ed25519). */
  osSupported: boolean;
  /** The installer gate (Terms of Use + Privacy Policy) was accepted in this tab. */
  osAccepted: boolean;
  /** Installer engine: idle, busy (a step talks to the phone), flashed (install without errors). */
  os: 'idle' | 'busy' | 'flashed';
  /** The bridge step's checkbox: GrapheneOS started and is set up. */
  phoneReady: boolean;
  /** idle → running → done (USB), or idle → done (Obtainium file / links produced). */
  install: 'idle' | 'running' | 'done';
  usbOffConfirmed: boolean;
  /** Wallpaper step: `running` while files are pushed over USB (wallpaper-ui.ts). */
  wallpaper?: 'idle' | 'running';
}

export const initialState = (o: Partial<WizardState> = {}): WizardState => ({
  started: false,
  step: 'choose',
  path: 'unknown',
  selected: 1,
  method: 'obtainium',
  termsAccepted: false,
  usbSupported: false,
  osSupported: false,
  osAccepted: false,
  os: 'idle',
  phoneReady: false,
  install: 'idle',
  usbOffConfirmed: false,
  ...o,
});

export const indexOf = (s: Step) => STEPS.indexOf(s);

/** Something is talking to the phone: no step may change. */
export const phoneBusy = (s: WizardState) =>
  s.install === 'running' || s.wallpaper === 'running' || s.os === 'busy';

/** Why `to` is not reachable (null = allowed). */
export function blocker(s: WizardState, to: Step): string | null {
  if (phoneBusy(s) && to !== s.step) return 'running';
  if (to === 'choose' && !s.started) return null;
  if (!s.started) return 'not-started';
  if (to === 'start') return null;
  if (to === 'os' || to === 'setup') {
    if (s.path !== 'needs-os') return 'path';
    if (!s.osSupported) return 'os-unsupported';
    if (!s.osAccepted) return 'os-terms';
    if (to === 'os') return null;
    return s.os === 'flashed' ? null : 'os-not-installed';
  }
  // the apps part and after
  if (s.path === 'unknown') return 'path';
  if (s.path === 'needs-os' && s.os !== 'flashed') return 'os-not-installed';
  if (s.path === 'needs-os' && !s.phoneReady) return 'phone-not-ready';
  if (to === 'choose') return null;
  if (s.selected < 1) return 'no-apps';
  if (to === 'review' || to === 'method') return null;
  if (!s.method) return 'no-method';
  if (s.method === 'usb' && !s.usbSupported) return 'usb-unsupported';
  if (s.method === 'usb' && !s.termsAccepted) return 'terms';
  if (to === 'install') return null;
  if (s.install !== 'done') return 'not-installed';
  return null;
}

export const canGo = (s: WizardState, to: Step) => blocker(s, to) === null;

/** The step after this one on the visitor's path (null at the end, or before the question). */
export function next(s: WizardState): Step | null {
  switch (s.step) {
    case 'start':
      return s.path === 'has-os' ? 'choose' : s.path === 'needs-os' ? 'os' : null;
    case 'os':
      return 'setup';
    case 'setup':
      return 'choose';
    default: {
      const i = indexOf(s.step);
      return i < STEPS.length - 1 ? (STEPS[i + 1] as Step) : null;
    }
  }
}

export function prev(s: WizardState): Step | null {
  switch (s.step) {
    case 'start':
      return null;
    case 'os':
      return 'start';
    case 'setup':
      return 'os';
    case 'choose':
      return s.path === 'needs-os' ? 'setup' : 'start';
    default:
      return STEPS[indexOf(s.step) - 1] as Step;
  }
}

/** The installer's own sub-step position, for Back / Next while the `os` step is shown. */
export interface OsNav {
  index: number;
  count: number;
  /** The installer allows its next sub-step (the current one is done). */
  canNext: boolean;
}

export type Move = { kind: 'sub'; dir: 1 | -1 } | { kind: 'step'; to: Step } | null;

/**
 * What Next does: inside the installer it walks the installer's sub-steps first, then goes on to
 * the bridge step (once the install finished without errors; locking is optional).
 */
export function nextMove(s: WizardState, os?: OsNav): Move {
  if (phoneBusy(s)) return null;
  if (s.step === 'os' && os && os.index < os.count - 1) {
    return os.canNext ? { kind: 'sub', dir: 1 } : null;
  }
  const n = next(s);
  return n && canGo(s, n) ? { kind: 'step', to: n } : null;
}

/** What Back does: inside the installer it walks back its sub-steps, then to the question. */
export function backMove(s: WizardState, os?: OsNav): Move {
  if (phoneBusy(s)) return null;
  if (s.step === 'os' && os && os.index > 0) return { kind: 'sub', dir: -1 };
  const p = prev(s);
  return p && canGo(s, p) ? { kind: 'step', to: p } : null;
}

/** The answer to "Is GrapheneOS already on your Pixel?". */
export function answer(s: WizardState, a: 'yes' | 'no' | 'unsure'): WizardState {
  if (phoneBusy(s)) return s;
  return { ...s, path: a === 'yes' ? 'has-os' : 'needs-os' };
}

/** Where a rail part leads (the step its button opens). */
export function partTarget(s: WizardState, part: Part): Step {
  switch (part) {
    case 'os':
      return s.path === 'needs-os' && canGo(s, 'os') ? 'os' : 'start';
    case 'apps':
      return partOf(s.step) === 'apps' ? s.step : 'choose';
    default:
      return part;
  }
}

/** A rail part: current, done, skipped (GrapheneOS was already there), or still ahead. */
export function partStatus(s: WizardState, part: Part): 'current' | 'done' | 'skipped' | 'todo' {
  const cur = partOf(s.step);
  if (part === cur) return 'current';
  const before = PARTS.indexOf(part) < PARTS.indexOf(cur);
  if ((part === 'os' || part === 'setup') && s.path === 'has-os')
    return before ? 'skipped' : 'todo';
  if (part === 'os') return s.os === 'flashed' ? 'done' : 'todo';
  if (part === 'setup') return s.phoneReady && before ? 'done' : 'todo';
  return before ? 'done' : 'todo';
}

/** Can the session be closed now without asking? */
export function exitNeedsConfirm(s: WizardState): boolean {
  return s.install === 'running' || s.wallpaper === 'running';
}

/** The installer is writing to the phone: the session can't be closed at all. */
export function exitBlocked(s: WizardState): boolean {
  return s.os === 'busy';
}

/** Can "Done" close the session? (USB: only after confirming USB debugging is off.) */
export function canFinish(s: WizardState): boolean {
  if (s.step !== 'finish') return false;
  if (s.method === 'usb' && s.install === 'done') return s.usbOffConfirmed;
  return true;
}

/** Changing the selection or the method after an install invalidates it (a new run is needed). */
export function withSelection(s: WizardState, selected: number): WizardState {
  return { ...s, selected, install: s.install === 'running' ? 'running' : 'idle' };
}
export function withMethod(s: WizardState, method: Method): WizardState {
  if (s.install === 'running') return s;
  return { ...s, method, install: 'idle', usbOffConfirmed: false };
}

/**
 * Installer Terms acceptance, shared with the GhostBee Pixel installer (src/components/installer/
 * gate.ts `ACCEPT_KEY` / `TERMS_VERSION`; test/appkit-client.test.ts checks they stay equal):
 * sessionStorage only, value = the terms version, so a new version asks again.
 */
export const TERMS_KEY = 'ghostbee.installer.accepted';
export const TERMS_VERSION = '2026-11-29';
