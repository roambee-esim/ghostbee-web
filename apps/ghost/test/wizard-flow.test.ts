/**
 * The GhostBee setup wizard (src/components/appkit/wizard.ts): one flow, two parts.
 * Paths yes / no / not sure, the installer gate, the "Set up the phone" bridge step, the /apps
 * deep link, Back / Next through the installer's sub-steps, the rail parts. Then fullscreen
 * re-entry after Chrome's USB chooser (FullscreenKeeper) with fake document / element APIs.
 */
import { describe, expect, it, type Mock, vi } from 'vitest';
import { FullscreenKeeper, type KeeperState } from '../src/components/appkit/fullscreen';
import {
  answer,
  backMove,
  blocker,
  exitBlocked,
  initialState,
  nextMove,
  type OsNav,
  partOf,
  partStatus,
  partTarget,
  type WizardState,
} from '../src/components/appkit/wizard';

/** /install: the session just started on the question. */
const fresh = (o: Partial<WizardState> = {}) =>
  initialState({ started: true, step: 'start', osSupported: true, usbSupported: true, ...o });
const os = (index: number, canNext = true): OsNav => ({ index, count: 6, canNext });

describe('the question: is GrapheneOS already on the phone?', () => {
  it('nothing after the question is reachable before it is answered', () => {
    const s = fresh();
    for (const to of ['os', 'setup', 'choose', 'review', 'finish'] as const)
      expect(blocker(s, to), to).not.toBeNull();
    expect(nextMove(s)).toBeNull();
    expect(backMove(s)).toBeNull();
  });
  it('yes: straight to the apps part, the GrapheneOS part is skipped', () => {
    const s = answer(fresh(), 'yes');
    expect(s.path).toBe('has-os');
    expect(blocker(s, 'choose')).toBeNull();
    expect(blocker(s, 'os')).toBe('path');
    expect(blocker(s, 'setup')).toBe('path');
    expect(nextMove(s)).toEqual({ kind: 'step', to: 'choose' });
    const apps = { ...s, step: 'choose' as const };
    expect(partStatus(apps, 'os')).toBe('skipped');
    expect(partStatus(apps, 'setup')).toBe('skipped');
    expect(partStatus(apps, 'apps')).toBe('current');
    // Back from the first apps step returns to the question (the answer can change)
    expect(backMove(apps)).toEqual({ kind: 'step', to: 'start' });
  });
  it.each(['no', 'unsure'] as const)('%s: the installer first, behind its gate', (a) => {
    const s = answer(fresh(), a);
    expect(s.path).toBe('needs-os');
    expect(blocker(s, 'os')).toBe('os-terms');
    expect(blocker(s, 'choose')).toBe('os-not-installed');
    const accepted = { ...s, osAccepted: true };
    expect(blocker(accepted, 'os')).toBeNull();
    expect(nextMove(accepted)).toEqual({ kind: 'step', to: 'os' });
  });
  it('a browser that cannot run the installer keeps only the apps path', () => {
    const s = answer(fresh({ osSupported: false, osAccepted: true }), 'no');
    expect(blocker(s, 'os')).toBe('os-unsupported');
    expect(blocker(answer(s, 'yes'), 'choose')).toBeNull();
  });
  it('the answer cannot change while the phone is busy', () => {
    const s = {
      ...answer(fresh({ osAccepted: true }), 'no'),
      step: 'os' as const,
      os: 'busy' as const,
    };
    expect(answer(s, 'yes')).toBe(s);
  });
});

describe('the GrapheneOS part: Back / Next walk the installer sub-steps', () => {
  const inOs = { ...answer(fresh({ osAccepted: true }), 'no'), step: 'os' as const };
  it('Next moves inside the installer only when its current sub-step is done', () => {
    expect(nextMove(inOs, os(0, true))).toEqual({ kind: 'sub', dir: 1 });
    expect(nextMove(inOs, os(2, false))).toBeNull();
  });
  it('after the last sub-step Next goes to the bridge step, only after a flash without errors', () => {
    expect(nextMove(inOs, os(5))).toBeNull();
    expect(blocker(inOs, 'setup')).toBe('os-not-installed');
    const flashed = { ...inOs, os: 'flashed' as const };
    expect(nextMove(flashed, os(5))).toEqual({ kind: 'step', to: 'setup' });
    // locking is optional: the bridge step is reachable from the install sub-step too
    expect(blocker(flashed, 'setup')).toBeNull();
  });
  it('Back walks the sub-steps back, then to the question', () => {
    expect(backMove(inOs, os(3))).toEqual({ kind: 'sub', dir: -1 });
    expect(backMove(inOs, os(0))).toEqual({ kind: 'step', to: 'start' });
  });
  it('nothing moves and the session cannot close while the installer talks to the phone', () => {
    const busy = { ...inOs, os: 'busy' as const };
    expect(nextMove(busy, os(1))).toBeNull();
    expect(backMove(busy, os(1))).toBeNull();
    for (const to of ['start', 'setup', 'choose'] as const)
      expect(blocker(busy, to)).toBe('running');
    expect(exitBlocked(busy)).toBe(true);
    expect(exitBlocked(inOs)).toBe(false);
  });
  it('the rail: GrapheneOS is done after the flash, its button reopens the installer', () => {
    const flashed = { ...inOs, os: 'flashed' as const, step: 'setup' as const };
    expect(partStatus(flashed, 'os')).toBe('done');
    expect(partStatus(flashed, 'setup')).toBe('current');
    expect(partTarget(flashed, 'os')).toBe('os');
    expect(partTarget(fresh(), 'os')).toBe('start');
  });
});

describe('the bridge step: "Set up the phone"', () => {
  const setup = {
    ...answer(fresh({ osAccepted: true }), 'no'),
    step: 'setup' as const,
    os: 'flashed' as const,
  };
  it('the apps part opens only once the checkbox confirms the phone is set up', () => {
    expect(partOf('setup')).toBe('setup');
    expect(blocker(setup, 'choose')).toBe('phone-not-ready');
    expect(nextMove(setup)).toBeNull();
    const ready = { ...setup, phoneReady: true };
    expect(nextMove(ready)).toEqual({ kind: 'step', to: 'choose' });
    expect(backMove(ready)).toEqual({ kind: 'step', to: 'os' });
  });
  it('then the App Kit part as before, and Back from it returns to the bridge step', () => {
    const choose = { ...setup, phoneReady: true, step: 'choose' as const };
    expect(blocker(choose, 'review')).toBeNull();
    expect(backMove(choose)).toEqual({ kind: 'step', to: 'setup' });
    expect(partStatus(choose, 'setup')).toBe('done');
    expect(partStatus(choose, 'os')).toBe('done');
  });
  it('the whole needs-os path ends at finish', () => {
    let s: WizardState = { ...setup, phoneReady: true, step: 'choose' };
    const seen: string[] = [s.step];
    for (let i = 0; i < 10; i++) {
      if (s.step === 'install') s = { ...s, install: 'done' };
      const m = nextMove(s);
      if (m?.kind !== 'step') break;
      s = { ...s, step: m.to };
      seen.push(s.step);
    }
    expect(seen).toEqual(['choose', 'review', 'method', 'install', 'wallpaper', 'finish']);
  });
});

describe('/apps deep link', () => {
  it('before the session only the catalog (choose) is usable, as before', () => {
    const page = initialState({ usbSupported: true });
    expect(page.step).toBe('choose');
    expect(blocker(page, 'choose')).toBeNull();
    expect(blocker(page, 'start')).toBe('not-started');
    expect(blocker(page, 'review')).toBe('not-started');
  });
  it('the session enters at the apps part (GrapheneOS already there); the rail still offers the question', () => {
    const s = initialState({ started: true, path: 'has-os', step: 'review', usbSupported: true });
    expect(partOf(s.step)).toBe('apps');
    expect(blocker(s, 'review')).toBeNull();
    expect(partStatus(s, 'os')).toBe('skipped');
    expect(partTarget(s, 'os')).toBe('start');
    expect(blocker(s, 'start')).toBeNull();
    // choosing "No" there switches to the installer path
    const no = answer({ ...s, step: 'start' }, 'no');
    expect(blocker(no, 'choose')).toBe('os-not-installed');
  });
});

/* ---- fullscreen re-entry ------------------------------------------------------------------- */

type Fn = (e: Event) => void;
class FakeTarget {
  ls = new Map<string, Set<Fn>>();
  addEventListener(t: string, f: Fn) {
    if (!this.ls.has(t)) this.ls.set(t, new Set());
    this.ls.get(t)?.add(f);
  }
  removeEventListener(t: string, f: Fn) {
    this.ls.get(t)?.delete(f);
  }
  fire(t: string, e: Partial<Event> & { key?: string } = {}) {
    for (const f of [...(this.ls.get(t) ?? [])]) f({ type: t, ...e } as Event);
  }
  count(t: string) {
    return this.ls.get(t)?.size ?? 0;
  }
}

/** A fake browser: `active` = user activation, the chooser drops fullscreen like Chrome. */
function world(opts: { now?: () => number } = {}) {
  const doc = new FakeTarget() as FakeTarget & { fullscreenElement: Element | null };
  doc.fullscreenElement = null;
  const el = new FakeTarget() as FakeTarget & {
    requestFullscreen: Mock<(o?: FullscreenOptions) => Promise<void>>;
  };
  let active = true;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  el.requestFullscreen = vi.fn(async (_o?: FullscreenOptions) => {
    if (!active) throw new TypeError('Permissions check failed');
    doc.fullscreenElement = el as unknown as Element;
    doc.fire('fullscreenchange');
  });
  const leave = () => {
    doc.fullscreenElement = null;
    doc.fire('fullscreenchange');
  };
  const states: KeeperState[] = [];
  const keeper = new FullscreenKeeper(el, doc, {
    onState: (s) => states.push(s),
    ...(opts.now ? { now: opts.now } : {}),
  });
  const chooser = (drop = true) =>
    keeper.around(async () => {
      if (drop) leave();
      await tick();
      return 'device';
    });
  return {
    doc,
    el,
    keeper,
    states,
    leave,
    chooser,
    setActive: (v: boolean) => {
      active = v;
    },
  };
}

describe('fullscreen comes back after the USB chooser', () => {
  it('re-enters at once when the browser allows it', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    expect(await w.chooser()).toBe('device');
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(2);
    expect(w.keeper.fullscreen).toBe(true);
    expect(w.keeper.state).toBe('none');
    expect(w.states).toEqual(['chooser', 'none']);
  });
  it('refused (no user activation): waits for the next tap or key, shows the control meanwhile', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    w.setActive(false);
    await w.chooser();
    expect(w.keeper.fullscreen).toBe(false);
    expect(w.keeper.state).toBe('chooser');
    expect(w.keeper.armed).toBe(true);
    expect(w.el.count('pointerdown')).toBe(1);
    expect(w.el.count('keydown')).toBe(1);
    // the tap gives activation: back to fullscreen, listeners gone (one-shot)
    w.setActive(true);
    w.el.fire('pointerdown');
    await new Promise((r) => setTimeout(r, 0));
    expect(w.keeper.fullscreen).toBe(true);
    expect(w.keeper.state).toBe('none');
    expect(w.keeper.armed).toBe(false);
    expect(w.el.count('pointerdown') + w.el.count('pointerup') + w.el.count('keydown')).toBe(0);
  });
  it('a touch: pointerdown gives no activation yet, pointerup does', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    w.setActive(false);
    await w.chooser();
    w.el.fire('pointerdown');
    await new Promise((r) => setTimeout(r, 0));
    expect(w.keeper.fullscreen).toBe(false);
    expect(w.keeper.armed).toBe(true);
    w.setActive(true);
    w.el.fire('pointerup');
    await new Promise((r) => setTimeout(r, 0));
    expect(w.keeper.fullscreen).toBe(true);
  });
  it('Esc while it waits: no fullscreen forced, only the control', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    w.setActive(false);
    await w.chooser();
    w.setActive(true);
    w.el.fire('keydown', { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 0));
    expect(w.keeper.fullscreen).toBe(false);
    expect(w.keeper.state).toBe('user');
    expect(w.keeper.armed).toBe(false);
    w.el.fire('pointerdown');
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(2); // the first enter + one refused try
  });
  it('a drop just after the chooser closed (grace window) still counts as the chooser', async () => {
    let t = 1000;
    const w = world({ now: () => t });
    await w.el.requestFullscreen();
    w.keeper.start(true);
    await w.chooser(false); // fullscreen still on when the chooser resolves
    t += 300;
    w.leave();
    await new Promise((r) => setTimeout(r, 0));
    expect(w.keeper.fullscreen).toBe(true);
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(2);
  });
  it('no chooser involved: wrapping a call never touches fullscreen', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    await w.chooser(false);
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(w.states).toEqual([]);
  });
  it('a rejected chooser (nothing picked) restores fullscreen too and passes the error on', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    await expect(
      w.keeper.around(async () => {
        w.leave();
        throw new DOMException('No device selected.', 'NotFoundError');
      }),
    ).rejects.toThrow('No device selected');
    expect(w.keeper.fullscreen).toBe(true);
  });
});

describe('never trap the user', () => {
  it('Esc / F11 (a drop no chooser caused): no re-entry, not even on the next tap', async () => {
    let t = 0;
    const w = world({ now: () => t });
    await w.el.requestFullscreen();
    w.keeper.start(true);
    t = 10_000;
    w.leave();
    expect(w.keeper.state).toBe('user');
    expect(w.keeper.armed).toBe(false);
    w.el.fire('pointerdown');
    w.el.fire('keydown', { key: 'a' });
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(1);
    // a later chooser does not pull them back either
    await w.chooser(false);
    expect(w.el.requestFullscreen).toHaveBeenCalledTimes(1);
  });
  it('"Back to fullscreen" (a click) brings it back', async () => {
    let t = 0;
    const w = world({ now: () => t });
    await w.el.requestFullscreen();
    w.keeper.start(true);
    t = 10_000;
    w.leave();
    expect(await w.keeper.back()).toBe(true);
    expect(w.keeper.state).toBe('none');
    // and the chooser logic works again afterwards
    await w.chooser();
    expect(w.keeper.fullscreen).toBe(true);
  });
  it('a session that never reached fullscreen (fallback) never asks for it', async () => {
    const w = world();
    w.keeper.start(false);
    await w.chooser();
    expect(w.el.requestFullscreen).not.toHaveBeenCalled();
    expect(w.keeper.state).toBe('none');
  });
  it('stop() removes every listener', async () => {
    const w = world();
    await w.el.requestFullscreen();
    w.keeper.start(true);
    w.setActive(false);
    await w.chooser();
    w.keeper.stop();
    expect(w.doc.count('fullscreenchange')).toBe(0);
    expect(w.el.count('pointerdown') + w.el.count('keydown')).toBe(0);
    expect(w.keeper.state).toBe('none');
  });
});
