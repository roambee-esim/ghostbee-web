/**
 * Client controller of the GhostBee Pixel installer part of the setup wizard (Installer.astro
 * markup, the wizard's `os` step). It renders the engine's facts and REAL log events into the
 * wizard's one live log; it never invents progress. Destructive steps (unlock, install, lock)
 * need the confirm dialog with its tick box; the engine refuses them otherwise.
 *
 * The wizard (src/components/appkit/appkit.ts) owns fullscreen, Back / Next and Exit and asks
 * this controller where its sub-steps are (`nav`). While the phone is busy: Screen Wake Lock, a
 * beforeunload warning, the "don't unplug" banner, navigation and Exit disabled.
 * USB: the connect / reconnect calls run inside `hooks.aroundChooser` (fullscreen comes back
 * after Chrome's device chooser), and `release()` hands the phone over to WebADB.
 */
import {
  canLock,
  DEVICE_NAMES,
  evaluateStatus,
  type Facts,
  Installer,
  type InstallerError,
  isSupported,
  type LogEvent,
  STATUS_PATH,
  toInstallerError,
} from '@ghostbee/ghostbee-installer';
import {
  browserNet,
  checkEnvironment,
  guardUnload,
  WakeLock,
} from '@ghostbee/ghostbee-installer/browser';
import { loadFastboot } from '@ghostbee/ghostbee-installer/fastboot';
import { setTextWithCommands } from '../appkit/cmd';
import { STEPS, type StepId } from './links';

const WORKER_URL = '/installer/vendor/ffe7e270/z-worker-pako.js';

interface Data {
  s: Record<string, string>;
  dir: 'ltr' | 'rtl';
  intl: string;
}

export function fill(tpl: string, params: Record<string, string | number> = {}): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in params ? String(params[k]) : ''));
}

export interface InstallerHooks {
  /** One line in the wizard's live log. */
  log: (tag: LogEvent['tag'], text: string) => void;
  /** Wraps a call that may open the browser's USB device chooser. */
  aroundChooser: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Facts, busy state or the sub-step changed: the wizard re-renders its rail and nav. */
  onChange: () => void;
}

export interface InstallerApp {
  /** Shows the current sub-step and runs the browser + kill-switch checks (once). */
  enter(focus?: boolean): void;
  /** Sub-step position for the wizard's Back / Next. */
  nav(): { index: number; count: number; canNext: boolean };
  /** Moves one sub-step (the wizard's Back / Next and arrow keys). */
  move(dir: 1 | -1): void;
  readonly busy: boolean;
  /** The install finished without errors in this session. */
  readonly flashed: boolean;
  /** Locking was started on the phone. */
  readonly lockTriggered: boolean;
  /** Shows "please wait, the phone is busy" (Exit pressed while busy). */
  busyNote(): void;
  /** Lets go of the fastboot USB connection, so WebADB can claim the phone (no-op if none). */
  release(): Promise<void>;
}

export function initInstaller(root: HTMLElement, hooks: InstallerHooks): InstallerApp {
  const data = JSON.parse(root.dataset.i18n ?? '{}') as Data;
  const S = data.s ?? {};
  const tt = (k: string, p?: Record<string, string | number>) => fill(S[k] ?? k, p);
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => [
    ...root.querySelectorAll<T>(sel),
  ];

  const steps = $$<HTMLElement>('.ins-step');
  const rail = $$<HTMLButtonElement>('[data-goto]');
  const warn = $('[data-ins="warn"]') as HTMLElement;
  const note = $('[data-ins="note"]') as HTMLElement;
  const confirmDlg = root.querySelector<HTMLDialogElement>('#ins-confirm') as HTMLDialogElement;

  let cur = 0;
  let statusOk = false;
  let envOk = false;
  let checked = false;
  let engine: Installer | null = null;
  let facts: Readonly<Facts> | null = null;
  const wake = new WakeLock();
  guardUnload(() => engine?.safeToLeave ?? true);

  // ---- log (real events only, into the wizard's one log) ----
  const line = (tag: LogEvent['tag'], text: string) => hooks.log(tag, text);
  function onLog(e: LogEvent) {
    const p = { ...e.params };
    if (e.code === 'flash.step') {
      p.action = tt(`log.action.${p.action}`) || String(p.action);
    }
    if (e.code.startsWith('err.')) {
      line(e.tag, `${e.code.slice(4)}: ${String(p.message ?? '')}`);
      return;
    }
    line(e.tag, tt(`log.${e.code}`, p));
  }

  // ---- busy / leave protection ----
  function setBusy(on: boolean, phone = false) {
    warn.hidden = !(on && phone);
    root.classList.toggle('is-busy', on);
    if (on && phone) void wake.acquire();
    if (!on) void wake.release();
    render();
  }

  // ---- step navigation ----
  const isDone = (id: StepId): boolean => {
    const f = facts;
    switch (id) {
      case 'check':
        return checked && statusOk && envOk;
      case 'connect':
        return !!f?.product;
      case 'unlock':
        return f?.unlocked === true;
      case 'download':
        return !!f?.verified;
      case 'install':
        return f?.flash === 'ok';
      case 'lock':
        return f?.flash === 'ok';
      default:
        return false;
    }
  };
  const reachable = (i: number) => STEPS.slice(0, i).every((id) => isDone(id));
  const busy = () => !(engine?.safeToLeave ?? true) || root.classList.contains('is-busy');

  function go(i: number, focus = true) {
    if (i < 0 || i >= STEPS.length || !reachable(i) || busy()) return;
    cur = i;
    steps.forEach((s, j) => {
      s.hidden = j !== i;
    });
    render();
    if (focus) steps[i]?.querySelector<HTMLElement>('h2')?.focus();
    root.closest<HTMLElement>('[data-ak-main]')?.scrollTo?.({ top: 0 });
  }

  function render() {
    const b = busy();
    rail.forEach((r, j) => {
      r.disabled = b || !reachable(j);
      if (j === cur) r.setAttribute('aria-current', 'step');
      else r.removeAttribute('aria-current');
      r.classList.toggle('is-done', isDone(STEPS[j] as StepId));
    });
    const f = facts;
    const act = (n: string) => $<HTMLButtonElement>(`[data-act="${n}"]`);
    const set = (n: string, enabled: boolean) => {
      const el = act(n);
      if (el) el.disabled = b || !enabled;
    };
    set('connect', statusOk && envOk);
    set('unlock', !!f?.product && f.unlocked === false);
    set('refresh', !!f?.product);
    set('download', !!f?.product && f.unlocked === true && !f.verified);
    set('flash', !!f?.verified && f.unlocked === true && f.flash !== 'ok');
    const lockOk =
      !!f && canLock({ ...f, busy: null }, { product: f.product, unlocked: f.unlocked });
    set('lock', lockOk);
    const nr = $('[data-ins="lock-not-ready"]');
    if (nr) nr.hidden = lockOk || !!f?.lockTriggered;
    hooks.onChange();
  }

  for (const r of rail) r.addEventListener('click', () => go(Number(r.dataset.goto)));

  // ---- output helpers ----
  function out(step: string, text: string) {
    const el = $(`[data-out="${step}"]`);
    if (!el) return;
    el.textContent = text;
    el.hidden = !text;
  }
  function clearErr(step: string) {
    const el = $(`[data-err="${step}"]`);
    if (el) el.hidden = true;
  }
  function showErr(step: string, e: unknown) {
    const err: InstallerError = toInstallerError(e);
    const el = $(`[data-err="${step}"]`);
    const msgEl = el?.querySelector('[data-err-msg]');
    if (!el || !msgEl) return;
    const key = `err.${err.code}`;
    const msg = S[key] ? tt(key, { ...err.params, message: err.message }) : err.message;
    setTextWithCommands(msgEl as HTMLElement, tt('app.error', { message: msg }));
    el.hidden = false;
  }
  function prog(name: string, frac: number | null) {
    const box = $(`[data-prog="${name}"]`);
    const bar = box?.querySelector('progress');
    if (!box || !bar) return;
    box.hidden = frac === null;
    if (frac !== null) bar.value = frac;
  }

  // ---- confirm dialog (explicit confirmation for destructive steps) ----
  function confirmStep(kind: 'unlock' | 'install' | 'lock'): Promise<boolean> {
    const q = (n: string) =>
      confirmDlg.querySelector<HTMLElement>(`[data-c="${n}"]`) as HTMLElement;
    q('title').textContent = tt(`steps.${kind}.confirmTitle`);
    q('body').textContent = tt(`steps.${kind}.confirmBody`);
    q('tickLabel').textContent = tt(`steps.${kind}.confirmTick`);
    const tick = q('tick') as HTMLInputElement;
    const yes = q('yes') as HTMLButtonElement;
    const no = q('no') as HTMLButtonElement;
    yes.textContent = tt(`steps.${kind}.confirmYes`);
    tick.checked = false;
    yes.disabled = true;
    return new Promise((resolve) => {
      const done = (v: boolean) => {
        tick.removeEventListener('change', onTick);
        yes.removeEventListener('click', onYes);
        no.removeEventListener('click', onNo);
        confirmDlg.removeEventListener('cancel', onNo);
        if (confirmDlg.open) confirmDlg.close();
        resolve(v);
      };
      const onTick = () => {
        yes.disabled = !tick.checked;
      };
      const onYes = () => done(tick.checked);
      const onNo = (e?: Event) => {
        e?.preventDefault();
        done(false);
      };
      tick.addEventListener('change', onTick);
      yes.addEventListener('click', onYes);
      no.addEventListener('click', onNo);
      confirmDlg.addEventListener('cancel', onNo);
      confirmDlg.showModal();
      tick.focus();
    });
  }

  // ---- step 1: environment + kill switch ----
  function mark(c: string, ok: boolean) {
    const li = $(`[data-check="${c}"]`);
    if (!li) return;
    li.dataset.state = ok ? 'ok' : 'fail';
    const sr = li.querySelector('[data-check-state]');
    if (sr) sr.textContent = ok ? '✓' : '✗';
  }
  let minVersion: Record<string, string> = {};
  async function runChecks() {
    if (checked) return;
    const env = await checkEnvironment();
    mark('webusb', env.webUsb);
    mark('secure', env.secure);
    mark('ed25519', env.ed25519);
    envOk = env.webUsb && env.secure && env.ed25519;
    line(envOk ? 'OK' : 'FAIL', tt(envOk ? 'log.env.ok' : 'log.env.bad'));
    let json: unknown = null;
    try {
      const r = await fetch(STATUS_PATH, { cache: 'no-store', credentials: 'omit' });
      json = r.ok ? await r.json() : null;
    } catch {
      json = null;
    }
    const v = evaluateStatus(json, new Date());
    statusOk = v.available;
    mark('status', v.available);
    if (v.available) {
      minVersion = v.minVersion;
      const date = new Intl.DateTimeFormat(data.intl, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(v.checkedAt));
      line('OK', tt('log.status.ok', { date }));
    } else {
      line(
        'FAIL',
        tt('log.status.off', { reason: v.reasons.map((r) => tt(`off.${r}`)).join(', ') }),
      );
    }
    const msgs: string[] = [];
    if (!env.webUsb) msgs.push(tt('steps.check.noWebusb'));
    if (env.webUsb && !env.ed25519) msgs.push(tt('steps.check.noEd25519'));
    if (!v.available) msgs.push(tt('steps.check.off'));
    if (env.lowQuota) msgs.push(tt('steps.check.quota'));
    if (envOk && statusOk && !env.lowQuota) msgs.push(tt('steps.check.ok'));
    out('check', msgs.join(' '));
    root.classList.toggle('is-off', !v.available);
    checked = true;
    render();
  }

  // ---- engine ----
  async function ensureEngine(): Promise<Installer> {
    if (engine) return engine;
    const fb = await loadFastboot({ inflateWorkerUrl: WORKER_URL });
    engine = new Installer({
      device: fb.createDevice(),
      isFastbootFail: fb.isFastbootFail,
      net: browserNet,
      subtle: crypto.subtle,
      minVersion,
      onLog,
      onChange: (f) => {
        facts = { ...f };
        render();
      },
      onProgress: (p) => {
        if (p.task === 'download') prog('download', p.fraction);
        if (p.task === 'hash')
          prog(cur === STEPS.indexOf('install') ? 'hash2' : 'hash', p.fraction);
        if (p.task === 'flash') prog('flash', p.fraction);
      },
      onReconnectNeeded: () => {
        const b = $<HTMLButtonElement>('[data-act="reconnect"]');
        if (b) {
          b.hidden = false;
          b.disabled = false;
        }
        out('install', tt('steps.install.reconnect'));
      },
    });
    return engine;
  }

  async function action(step: string, fn: (e: Installer) => Promise<void>, phone = false) {
    clearErr(step);
    try {
      const e = await ensureEngine();
      setBusy(true, phone);
      await fn(e);
    } catch (err) {
      showErr(step, err);
    } finally {
      setBusy(false);
    }
  }

  $('[data-act="connect"]')?.addEventListener('click', () =>
    action('connect', async (e) => {
      const r = await hooks.aroundChooser(() => e.connect());
      const name = isSupported(r.product) ? DEVICE_NAMES[r.product] : r.product;
      out(
        'connect',
        `${tt('steps.connect.found', { name, product: r.product })} · ${tt(r.unlocked ? 'steps.connect.unlockedState' : 'steps.connect.lockedState')}`,
      );
      if (r.unlocked) out('unlock', tt('steps.unlock.already'));
    }),
  );
  $('[data-act="unlock"]')?.addEventListener('click', async () => {
    if (!(await confirmStep('unlock'))) return;
    await action(
      'unlock',
      async (e) => {
        const r = await e.unlock({ confirmed: true });
        if (r === 'already') out('unlock', tt('steps.unlock.already'));
        else {
          out('unlock', tt('steps.unlock.onPhone'));
          const b = $('[data-act="refresh"]');
          if (b) b.hidden = false;
        }
      },
      true,
    );
  });
  $('[data-act="refresh"]')?.addEventListener('click', () =>
    action('unlock', async (e) => {
      const r = await e.refresh();
      if (r.unlocked) out('unlock', tt('steps.unlock.already'));
    }),
  );
  $('[data-act="download"]')?.addEventListener('click', () =>
    action(
      'download',
      async (e) => {
        const info = await e.selectRelease();
        const p = e.facts.product;
        out(
          'download',
          tt('steps.download.release', {
            version: info.version,
            name: p && isSupported(p) ? DEVICE_NAMES[p] : '',
          }),
        );
        await e.download();
        out('download', tt('steps.download.verified'));
      },
      true,
    ),
  );
  $('[data-act="flash"]')?.addEventListener('click', async () => {
    if (!(await confirmStep('install'))) return;
    await action(
      'install',
      async (e) => {
        await e.flash({ confirmed: true });
        out('install', tt('steps.install.done'));
      },
      true,
    );
  });
  $('[data-act="reconnect"]')?.addEventListener('click', async () => {
    const b = $<HTMLButtonElement>('[data-act="reconnect"]');
    try {
      await hooks.aroundChooser(async () => engine?.reconnect());
      if (b) b.hidden = true;
      out('install', '');
    } catch (err) {
      showErr('install', err);
    }
  });
  $('[data-act="lock"]')?.addEventListener('click', async () => {
    if (!(await confirmStep('lock'))) return;
    await action(
      'lock',
      async (e) => {
        await e.lock({ confirmed: true });
        out('lock', `${tt('steps.lock.done')} ${tt('steps.lock.onPhone')}`);
      },
      true,
    );
  });

  // ---- the wizard's handle ----
  let entered = false;
  return {
    enter(focus = true) {
      go(cur, focus);
      if (!entered) {
        entered = true;
        void runChecks();
      }
    },
    nav: () => ({
      index: cur,
      count: STEPS.length,
      canNext: !busy() && cur < STEPS.length - 1 && isDone(STEPS[cur] as StepId),
    }),
    move(dir) {
      go(cur + dir);
    },
    get busy() {
      return busy();
    },
    get flashed() {
      return facts?.flash === 'ok';
    },
    get lockTriggered() {
      return !!facts?.lockTriggered;
    },
    busyNote() {
      note.textContent = tt('app.exitBusy');
      note.hidden = false;
      setTimeout(() => {
        note.hidden = true;
      }, 6000);
    },
    async release() {
      if (!engine || busy()) return;
      try {
        await engine.release();
      } catch {
        // busy or already gone: WebADB reports a real conflict itself
      }
    },
  };
}
