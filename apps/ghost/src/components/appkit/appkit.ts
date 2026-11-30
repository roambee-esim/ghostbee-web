/**
 * Controller of the GhostBee setup wizard (AppKit.astro on /install and /apps), self-hosted, no
 * third-party request except the GrapheneOS release files, no cookies. Pure parts live next to
 * it and are unit-tested: search.ts, selection.ts, wizard.ts, obtainium.ts, installer.ts,
 * apk-verify.ts, terminal.ts, fullscreen.ts. Loaded only when needed: the GhostBee Pixel
 * installer (../installer/app.ts → packages/ghostbee-installer) when the GrapheneOS part opens,
 * the ADB stack (webadb.ts → ya-webadb) when the USB path starts.
 *
 * One session, one fullscreen element (the wizard root), one live log. Chrome's USB device
 * chooser drops fullscreen: every chooser call runs in `keeper.around()` (FullscreenKeeper).
 */
import { detectSupport } from '../../lib/browser-support';
import { styledQr } from '../donate/qr';
import type { InstallerApp } from '../installer/app';
import { initGate, sessionStore } from '../installer/gate';
import { showSupport } from '../support/support';
import { verifyApk } from './apk-verify';
import { setTextWithCommands } from './cmd';
import { enterFullscreen, exitFullscreen, FullscreenKeeper, type KeeperState } from './fullscreen';
import { type AdbBridge, connect, type DirectApp, installApps, shortFp } from './installer';
import {
  appLink,
  appsLink,
  importFileName,
  importJson,
  type ObtainiumSource,
  sha256Hex,
} from './obtainium';
import { matches, rank } from './search';
import {
  fromHash,
  GHOSTBEE_ID,
  type PresetId,
  recommended,
  Selection,
  toShortHash,
} from './selection';
import { TerminalLog } from './terminal';
import { mountTerminal } from './terminal-dom';
import { mountWallpaperStep } from './wallpaper-ui';
import {
  answer,
  backMove,
  blocker,
  canFinish,
  exitBlocked,
  exitNeedsConfirm,
  initialState,
  type Method,
  type Move,
  nextMove,
  PARTS,
  type Part,
  partOf,
  partStatus,
  partTarget,
  phoneBusy,
  type Step,
  TERMS_KEY,
  TERMS_VERSION,
  type WizardState,
  withMethod,
  withSelection,
} from './wizard';

interface ClientApp {
  id: string;
  slug: string;
  name: string;
  developer: string;
  category: string;
  certs: string[];
  apkPath: string | null;
  sourceHost: string;
  version: string | null;
  size: number | null;
  sizeExact: boolean;
  certVerified: boolean;
  accrescent: string | null;
  presets: string[];
  recommended: boolean;
  recommendOrder: number | null;
  obtainium: ObtainiumSource;
}

/** Test seam for the screenshot harness: a fake ADB bridge injected before load. Never set by the site. */
declare global {
  interface Window {
    __ghostbeeAppKitBridge?: AdbBridge;
  }
}

const root = document.querySelector<HTMLElement>('[data-ak]');
if (root) init(root);

function init(root: HTMLElement) {
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
  const locale = root.dataset.locale ?? 'en';
  const intl = root.dataset.intl ?? 'en';
  const rtl = document.documentElement.dir === 'rtl';
  const S = JSON.parse(root.dataset.strings ?? '{}') as Record<string, unknown>;
  const plural = new Intl.PluralRules(intl);
  const lookup = (key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>(
        (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
        S,
      );
  const t = (key: string, vars: Record<string, string | number> = {}): string => {
    let v = lookup(key);
    if (v === undefined && typeof vars.count === 'number') {
      v = lookup(`${key}_${plural.select(vars.count)}`) ?? lookup(`${key}_other`);
    }
    if (typeof v !== 'string') return key;
    return v.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(vars[k] ?? ''));
  };
  const mb = new Intl.NumberFormat(intl, {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  });
  const gb = new Intl.NumberFormat(intl, {
    style: 'unit',
    unit: 'gigabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  });
  const size = (bytes: number) =>
    `⁨${bytes >= 1024 ** 3 ? gb.format(bytes / 1024 ** 3) : mb.format(bytes / 1024 / 1024)}⁩`;
  /** Above this, the review and the USB confirmation warn about mobile data. */
  const BIG_BYTES = 1024 ** 3;
  const storage = {
    get(k: string) {
      try {
        return window.sessionStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set(k: string, v: string) {
      try {
        window.sessionStorage.setItem(k, v);
      } catch {
        // private mode: acceptance lasts for this page only
      }
    },
  };

  /* ---- data ------------------------------------------------------------------------------- */

  const apps: ClientApp[] = $$('[data-app]').map(
    (el) => JSON.parse(el.dataset.app ?? '{}') as ClientApp,
  );
  const byId = new Map(apps.map((a) => [a.id, a]));
  const selectable = apps.map((a) => ({
    id: a.id,
    slug: a.slug,
    presets: a.presets,
    recommended: a.recommended,
    ...(a.recommendOrder !== null ? { recommendOrder: a.recommendOrder } : {}),
  }));
  const fromLink = fromHash(selectable, location.hash);
  const sel = new Selection(selectable, fromLink ?? [GHOSTBEE_ID]);
  const log = new TerminalLog();
  const logEl = $('[data-ak-log]');
  const scroller = $('[data-ak-term-scroll]');
  if (logEl && scroller) {
    logEl.replaceChildren();
    mountTerminal(log, logEl, scroller);
  }
  const live = $('[data-ak-live]');
  const announce = (s: string) => {
    if (live) live.textContent = s;
  };

  let state: WizardState = initialState({
    selected: sel.size,
    usbSupported: typeof navigator !== 'undefined' && 'usb' in navigator && window.isSecureContext,
    termsAccepted: storage.get(TERMS_KEY) === TERMS_VERSION,
    // The installer gate (official installer first, Terms + Privacy) is shown once per page load
    // before the GrapheneOS part, even when the App Kit's USB terms box (same key) was ticked.
    osAccepted: false,
  });

  /* ---- fullscreen keeper: back to fullscreen after Chrome's USB chooser -------------------- */

  const fsBack = $<HTMLButtonElement>('[data-ak-fsback]');
  const fsNote = $('[data-ak-fsnote]');
  let fsWas: KeeperState = 'none';
  const keeper = new FullscreenKeeper(root, document, {
    onState: (st) => {
      if (fsBack) fsBack.hidden = st === 'none' || !state.started;
      if (fsNote) {
        fsNote.hidden = st === 'none' || !state.started;
        fsNote.textContent = st === 'chooser' ? t('wizard.fs.chooser') : t('wizard.fs.user');
      }
      if (state.started) {
        if (st === 'chooser') log.info(t('wizard.term.fsChooser'));
        else if (st === 'user') log.info(t('wizard.term.fsUser'));
        else if (fsWas !== 'none') log.info(t('wizard.term.fsBack'));
      }
      fsWas = st;
    },
  });
  fsBack?.addEventListener('click', () => void keeper.back());

  /* ---- selection + cards ------------------------------------------------------------------ */

  const picks = $$<HTMLInputElement>('[data-pick]');
  const ghostNote = $('[data-ak-ghostnote]');
  const selCount = $('[data-ak-selcount]');
  const selSize = $('[data-ak-selsize]');
  const recAll = $('[data-ak-recall]');
  const totals = () => {
    let bytes = 0;
    let unknown = 0;
    for (const id of sel.ids) {
      const s = byId.get(id)?.size;
      if (s) bytes += s;
      else unknown++;
    }
    return { bytes, unknown };
  };
  const syncSelection = () => {
    for (const p of picks) {
      p.checked = sel.has(p.dataset.pick ?? '');
      p.closest('.akc')?.classList.toggle('akc--on', p.checked);
    }
    if (ghostNote) ghostNote.hidden = !sel.ghostbeeOff;
    const n = sel.size;
    if (selCount) selCount.textContent = n ? t('bar.selected', { count: n }) : t('bar.none');
    const { bytes } = totals();
    if (selSize) selSize.textContent = bytes ? ` · ${t('bar.total', { size: size(bytes) })}` : '';
    const recIds = recommended(selectable).map((a) => a.id);
    if (recAll)
      recAll.toggleAttribute(
        'aria-disabled',
        recIds.every((id) => sel.has(id)),
      );
    state = withSelection(state, n);
    render();
  };
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    const id = el.dataset?.pick;
    if (!id) return;
    sel.set(id, el.checked);
    log.info(
      t(el.checked ? 'term.selected' : 'term.unselected', { name: byId.get(id)?.name ?? id }),
    );
    syncSelection();
  });
  recAll?.addEventListener('click', () => {
    const added = sel.selectRecommended();
    announce(
      added.length ? t('search.presetAdded', { count: added.length }) : t('rec.selectedAll'),
    );
    for (const id of added) log.info(t('term.selected', { name: byId.get(id)?.name ?? id }));
    syncSelection();
  });
  if (recAll) recAll.hidden = false;
  for (const b of $$('[data-ak-preset]'))
    b.addEventListener('click', () => {
      const added = sel.addPreset(b.dataset.akPreset as PresetId);
      announce(
        added.length ? t('search.presetAdded', { count: added.length }) : t('search.presetNone'),
      );
      for (const id of added) log.info(t('term.selected', { name: byId.get(id)?.name ?? id }));
      syncSelection();
    });

  /* ---- search ----------------------------------------------------------------------------- */

  const tools = $('[data-ak-tools]');
  if (tools) tools.hidden = false;
  const q = $<HTMLInputElement>('[data-ak-q]');
  const qClear = $('[data-ak-qclear]');
  const grid = $('[data-ak-grid]');
  const empty = $('[data-ak-empty]');
  const count = $('[data-ak-count]');
  const cards = $$('.akc--full');
  const original = [...cards];
  let cat = '';
  const filter = () => {
    const query = q?.value ?? '';
    const shown: { el: HTMLElement; r: number }[] = [];
    for (const el of cards) {
      const ok = (!cat || el.dataset.cat === cat) && matches(query, el.dataset.q ?? '');
      el.hidden = !ok;
      if (ok) shown.push({ el, r: rank(query, el.dataset.q ?? '', el.dataset.name ?? '') });
    }
    if (grid) {
      const order = query.trim()
        ? [...shown].sort((a, b) => a.r - b.r).map((x) => x.el)
        : original.filter((el) => !el.hidden);
      for (const el of order) grid.append(el);
    }
    if (count) count.textContent = t('search.count', { count: shown.length });
    if (empty) {
      empty.hidden = shown.length > 0;
      empty.textContent = t('search.none', { q: query });
    }
    if (qClear) qClear.hidden = !query;
  };
  q?.addEventListener('input', filter);
  qClear?.addEventListener('click', () => {
    if (q) {
      q.value = '';
      q.focus();
    }
    filter();
  });
  for (const b of $$('[data-ak-cat]'))
    b.addEventListener('click', () => {
      cat = b.dataset.akCat ?? '';
      for (const x of $$('[data-ak-cat]')) x.setAttribute('aria-pressed', String(x === b));
      filter();
    });

  /* ---- steps ------------------------------------------------------------------------------ */

  const nav = $('[data-ak-nav]');
  const nextBtn = $<HTMLButtonElement>('[data-ak-next]');
  const backBtn = $<HTMLButtonElement>('[data-ak-back]');
  const exitBtn = $('[data-ak-exit]');
  const term = $('[data-ak-term]');
  const termD = $<HTMLDetailsElement>('[data-ak-term-d]');
  const startWrap = $('[data-ak-start-wrap]');
  if (nav) nav.hidden = false;
  if (term) term.hidden = false;
  if (startWrap) startWrap.hidden = false;
  // Phones: the log starts collapsed.
  const narrow = window.matchMedia('(max-width: 899px)');
  if (termD && narrow.matches) termD.open = false;

  const APP_ORDER: Step[] = ['choose', 'review', 'method', 'install'];
  const osNav = () => (state.step === 'os' && installer ? installer.nav() : undefined);
  function render() {
    root.classList.toggle('ak--session', state.started);
    root.dataset.part = partOf(state.step);
    for (const sec of $$(':scope [data-step]')) {
      // only the wizard's own step sections (the installer's sub-steps have their own data-step)
      if (sec.closest('.ins') && !sec.classList.contains('ak-step')) continue;
      sec.hidden = sec.dataset.step !== state.step;
    }
    for (const b of $$<HTMLButtonElement>('[data-ak-part]')) {
      const p = b.dataset.akPart as Part;
      const st = partStatus(state, p);
      const to = partTarget(state, p);
      b.disabled = !state.started || (st !== 'current' && blocker(state, to) !== null);
      if (st === 'current') b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('is-done', st === 'done');
      b.classList.toggle('is-skipped', st === 'skipped');
      const sr = b.querySelector('[data-ak-part-st]');
      if (sr) sr.textContent = st === 'todo' ? '' : ` (${t(`wizard.status.${st}`)})`;
    }
    const sub = $('[data-ak-sub]');
    if (sub) sub.hidden = !state.started || partOf(state.step) !== 'apps';
    for (const b of $$<HTMLButtonElement>('[data-ak-go]')) {
      const s = b.dataset.akGo as Step;
      b.disabled = s !== state.step && blocker(state, s) !== null;
      if (s === state.step) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle(
        'is-done',
        APP_ORDER.indexOf(s) < APP_ORDER.indexOf(state.step) || partOf(state.step) !== 'apps',
      );
    }
    for (const b of $$<HTMLButtonElement>('[data-ak-answer]')) {
      const a = b.dataset.akAnswer;
      const on =
        (a === 'yes' && state.path === 'has-os') ||
        (a !== 'yes' && state.path === 'needs-os' && b.dataset.picked === '1');
      b.setAttribute('aria-pressed', String(on));
      if (a !== 'yes') b.disabled = !state.osSupported || phoneBusy(state);
    }
    const noOs = $('[data-ak-noos]');
    if (noOs) noOs.hidden = state.osSupported || !supportChecked;
    const os = osNav();
    if (nextBtn) {
      nextBtn.hidden = state.step === 'finish' || state.step === 'start';
      nextBtn.disabled = state.started ? !nextMove(state, os) : state.selected < 1;
    }
    if (backBtn) {
      backBtn.hidden = !state.started || state.step === 'start';
      backBtn.disabled = !backMove(state, os);
    }
    const selBar = $('.ak-nav__sel');
    if (selBar) selBar.hidden = state.started && partOf(state.step) !== 'apps';
    if (exitBtn) {
      exitBtn.hidden = !state.started;
      exitBtn.setAttribute('aria-disabled', String(exitBlocked(state)));
    }
    if (fsBack) fsBack.hidden = keeper.state === 'none' || !state.started;
    if (fsNote) fsNote.hidden = keeper.state === 'none' || !state.started;
    const notLocked = $('[data-ak-notlocked]');
    if (notLocked) notLocked.hidden = !installer || installer.lockTriggered;
    const ready = $<HTMLInputElement>('[data-ak-phoneready]');
    if (ready) ready.checked = state.phoneReady;
    const done = $<HTMLButtonElement>('[data-ak-done]');
    if (done) done.disabled = !canFinish(state);
    const off = $('[data-ak-off]');
    if (off) off.hidden = !(state.method === 'usb' && state.install === 'done');
    const terms = $('[data-ak-terms]');
    if (terms) terms.hidden = state.method !== 'usb';
    const termsBox = $<HTMLInputElement>('[data-ak-terms-box]');
    if (termsBox) termsBox.checked = state.termsAccepted;
    const need = $('[data-ak-terms-need]');
    if (need) need.hidden = !(state.method === 'usb' && !state.termsAccepted);
    for (const p of $$('[data-ak-panel]')) p.hidden = p.dataset.akPanel !== state.method;
  }

  const stepTitle = (s: Step) =>
    s === 'start'
      ? t('wizard.start.h')
      : s === 'os'
        ? t('wizard.parts.os')
        : s === 'setup'
          ? t('wizard.setup.h')
          : t(`steps.${s}`);
  function goTo(to: Step, focus = true) {
    if (to !== state.step && blocker(state, to) !== null) return;
    const from = state.step;
    state = { ...state, step: to };
    // USB hand-off: the fastboot connection must be gone before WebADB claims the phone.
    if (from === 'os' && to !== 'os') void installer?.release();
    if (to === 'review') renderReview();
    if (to === 'install' && from !== 'install') enterInstall();
    if (to === 'wallpaper') wallpapers.enter();
    render();
    const part = partOf(to);
    announce(
      t('wizard.live', {
        part: `${PARTS.indexOf(part) + 1}/${PARTS.length} ${t(`wizard.parts.${part}`)}`,
        title: stepTitle(to),
      }),
    );
    if (to === 'os') {
      void loadInstaller().then((i) => i?.enter(focus));
      return;
    }
    if (focus) {
      const h = $<HTMLElement>(
        `[data-step="${to}"] h2[tabindex], [data-step="${to}"] [data-ak-panel]:not([hidden]) h2`,
      );
      (h ?? $('[data-ak-main]'))?.focus({ preventScroll: false });
      $('[data-ak-main]')?.scrollTo?.({ top: 0 });
    }
  }
  for (const b of $$<HTMLButtonElement>('[data-ak-go]'))
    b.addEventListener('click', () => goTo(b.dataset.akGo as Step));
  for (const b of $$<HTMLButtonElement>('[data-ak-part]'))
    b.addEventListener('click', () => {
      const p = b.dataset.akPart as Part;
      if (partStatus(state, p) === 'current' && p !== 'apps') return;
      goTo(partTarget(state, p));
    });
  const doMove = (m: Move) => {
    if (!m) return false;
    if (m.kind === 'sub') installer?.move(m.dir);
    else goTo(m.to);
    return true;
  };
  nextBtn?.addEventListener('click', () => {
    if (!state.started) {
      openEntry();
      return;
    }
    doMove(nextMove(state, osNav()));
  });
  backBtn?.addEventListener('click', () => {
    doMove(backMove(state, osNav()));
  });

  /* ---- the question, the installer gate, the GrapheneOS part -------------------------------- */

  let installer: InstallerApp | null = null;
  let installerLoading: Promise<InstallerApp | null> | null = null;
  const insRoot = $<HTMLElement>('#ins-app');
  const syncOs = () => {
    if (!installer) return;
    const os = installer.busy ? 'busy' : installer.flashed ? 'flashed' : 'idle';
    if (os !== state.os) state = { ...state, os };
    render();
  };
  function loadInstaller(): Promise<InstallerApp | null> {
    if (installer) return Promise.resolve(installer);
    if (!insRoot) return Promise.resolve(null);
    installerLoading ??= import('../installer/app').then(({ initInstaller }) => {
      installer = initInstaller(insRoot, {
        log: (tag, text) => log.push(tag, text),
        aroundChooser: (fn) => keeper.around(fn),
        onChange: syncOs,
      });
      return installer;
    });
    return installerLoading;
  }
  const gateDlg = root.querySelector<HTMLDialogElement>('#ins-gate');
  const gate = gateDlg
    ? initGate(gateDlg, {
        store: sessionStore(),
        onAccept: () => {
          state = { ...state, osAccepted: true, termsAccepted: true };
          goTo('os');
        },
        onCancel: () => $<HTMLElement>('[data-ak-answer][data-picked="1"]')?.focus(),
      })
    : null;
  for (const b of $$<HTMLButtonElement>('[data-ak-answer]'))
    b.addEventListener('click', () => {
      const a = b.dataset.akAnswer as 'yes' | 'no' | 'unsure';
      for (const x of $$('[data-ak-answer]')) delete x.dataset.picked;
      b.dataset.picked = '1';
      state = answer(state, a);
      log.info(t(`wizard.term.answer.${a}`));
      render();
      if (a === 'yes') {
        goTo('choose');
        return;
      }
      if (!state.osSupported) return;
      if (state.osAccepted) goTo('os');
      else gate?.open();
    });
  $<HTMLInputElement>('[data-ak-phoneready]')?.addEventListener('change', (e) => {
    state = { ...state, phoneReady: (e.target as HTMLInputElement).checked };
    if (state.phoneReady) log.ok(t('wizard.term.phoneReady'));
    render();
  });

  /* ---- session: entry dialog, fullscreen, exit -------------------------------------------- */

  const entry = $<HTMLDialogElement>('[data-ak-entry]');
  const exitDlg = $<HTMLDialogElement>('[data-ak-exitdlg]');
  const confirmDlg = $<HTMLDialogElement>('[data-ak-confirm]');
  const showModal = (d: HTMLDialogElement | null) => {
    if (!d) return;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  };
  const openEntry = () => showModal(entry);
  $('[data-ak-start]')?.addEventListener('click', openEntry);
  entry?.addEventListener('close', async () => {
    if (entry.returnValue !== 'start') return;
    await startSession('apps');
  });
  $('[data-ak-entry-start]')?.addEventListener('click', () => {
    void enterFs();
  });
  let fsMode: 'native' | 'fallback' | null = null;
  // The Start button submits the dialog; fullscreen must be requested inside the click (gesture).
  const enterFs = () =>
    enterFullscreen(root, document).then((mode) => {
      fsMode = mode;
      log.info(t(mode === 'native' ? 'term.fullscreen' : 'term.fullscreenFallback'));
      return mode;
    });
  /** `start`: the question (/install); `apps`: the apps part (/apps deep link). */
  async function startSession(entry: 'start' | 'apps') {
    state = { ...state, started: true };
    if (entry === 'apps' && state.path === 'unknown') state = { ...state, path: 'has-os' };
    if (!root.classList.contains('ak-fs')) await enterFs();
    keeper.start(fsMode === 'native');
    if (termD && !narrow.matches) termD.open = true;
    if (entry === 'start') {
      goTo('start');
      return;
    }
    log.info(t('term.selection', { count: sel.size }));
    goTo(sel.size ? 'review' : 'choose');
  }
  async function endSession() {
    keeper.stop();
    await installer?.release();
    state = { ...state, started: false, step: 'choose' };
    fsMode = null;
    await exitFullscreen(root, document);
    render();
    (
      document.querySelector<HTMLElement>('[data-ak-begin]') ?? $<HTMLElement>('[data-ak-start]')
    )?.focus();
  }
  const requestExit = () => {
    if (exitBlocked(state)) installer?.busyNote();
    else if (exitNeedsConfirm(state)) showModal(exitDlg);
    else void endSession();
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-ak-begin]')) {
    b.disabled = false;
    b.addEventListener('click', () => {
      void enterFs().then(() => startSession('start'));
    });
  }
  exitBtn?.addEventListener('click', requestExit);
  exitDlg?.addEventListener('close', () => {
    if (exitDlg.returnValue === 'leave') {
      void bridge?.close();
      state = { ...state, install: 'idle' };
      void endSession();
    }
  });
  // Leaving native fullscreen (Esc, or the browser's USB chooser) never ends the session: the
  // window-filling layout stays, FullscreenKeeper restores fullscreen after a chooser and offers
  // "Back to fullscreen" otherwise. Esc in the window-filling layout asks to leave.
  document.addEventListener('keydown', (e) => {
    if (!state.started || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    const tgt = e.target as HTMLElement;
    const typing = tgt.closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape' && !document.fullscreenElement) {
      e.preventDefault();
      requestExit();
      return;
    }
    if (typing || e.altKey || e.ctrlKey || e.metaKey) return;
    const fwd = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (tgt.closest('[data-ak-answer], [role="radiogroup"], fieldset')) return;
    if (e.key === fwd) {
      if (doMove(nextMove(state, osNav()))) e.preventDefault();
    } else if (e.key === back) {
      if (doMove(backMove(state, osNav()))) e.preventDefault();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    // (the installer guards its own busy steps: packages/ghostbee-installer guardUnload)
    if (state.install !== 'running') return;
    e.preventDefault();
    // Older Chromium needs returnValue set (the text itself is not shown by browsers).
    (e as unknown as { returnValue: string }).returnValue = t('modal.unload');
  });

  /* ---- review ----------------------------------------------------------------------------- */

  function renderReview() {
    const list = $('[data-ak-review]');
    if (!list) return;
    list.replaceChildren();
    if (!sel.size) {
      const li = document.createElement('li');
      li.textContent = t('review.empty');
      list.append(li);
    }
    for (const id of sel.ids) {
      const a = byId.get(id);
      if (!a) continue;
      const li = document.createElement('li');
      li.className = 'ak-rv';
      const img = document.querySelector<HTMLImageElement>(`[data-card="${CSS.escape(id)}"] img`);
      if (img) {
        const i = img.cloneNode() as HTMLImageElement;
        i.width = 32;
        i.height = 32;
        i.loading = 'eager';
        li.append(i);
      }
      const body = document.createElement('div');
      body.className = 'ak-rv__b';
      const h = document.createElement('p');
      h.className = 'ak-rv__h';
      h.textContent = a.version ? `${a.name} ${a.version}` : a.name;
      const m = document.createElement('p');
      m.className = 'ak-rv__m';
      m.textContent = [
        t('review.source', { host: a.sourceHost }),
        a.size ? size(a.size) : t('card.sizeUnknown'),
      ].join(' · ');
      body.append(h, m);
      for (const c of a.certs) {
        const code = document.createElement('code');
        code.dir = 'ltr';
        code.translate = false;
        code.textContent = c;
        body.append(code);
      }
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'ak-rv__x';
      rm.textContent = '✕';
      rm.setAttribute('aria-label', t('review.remove', { name: a.name }));
      rm.addEventListener('click', () => {
        sel.set(id, false);
        log.info(t('term.unselected', { name: a.name }));
        syncSelection();
        renderReview();
      });
      li.append(body, rm);
      list.append(li);
    }
    const tot = $('[data-ak-total]');
    const { bytes, unknown } = totals();
    const big = $('[data-ak-big]');
    if (big) {
      big.hidden = bytes < BIG_BYTES;
      big.textContent = t('review.big', { size: size(bytes) });
    }
    if (tot)
      tot.textContent = [
        bytes ? t('review.total', { size: size(bytes) }) : '',
        unknown ? t('review.unknown', { count: unknown }) : '',
      ]
        .filter(Boolean)
        .join(' ');
  }

  /* ---- method ----------------------------------------------------------------------------- */

  // USB needs WebUSB (not blocked) in a secure context: checked by capability. An unsupported
  // browser keeps Obtainium (any browser) and gets the "not supported" panel for USB.
  const usbRadio = $<HTMLInputElement>('[data-ak-usb-radio]');
  const usbOff = () => {
    state = { ...state, usbSupported: false };
    if (state.method === 'usb') state = withMethod(state, 'obtainium');
    if (usbRadio) {
      usbRadio.checked = false;
      usbRadio.disabled = true;
    }
    const ob = $<HTMLInputElement>('[data-ak-method][value="obtainium"]');
    if (ob && !ob.checked) ob.checked = true;
    const u = $('[data-ak-usb-unsupported]');
    if (u) u.hidden = false;
  };
  if (!state.usbSupported) usbOff();
  // One browser check for both parts: the installer also needs Ed25519; the App Kit's USB method
  // does not (its panel ignores that reason).
  let supportChecked = false;
  void import('@ghostbee/ghostbee-installer')
    .then((m) => detectSupport({ ed25519: m.hasEd25519 }))
    .catch(() => detectSupport())
    .then((sup) => {
      supportChecked = true;
      showSupport('installer', sup);
      state = { ...state, osSupported: sup.ok };
      const hard = sup.hard.filter((r) => r !== 'no-ed25519');
      const app = { ...sup, hard, ok: hard.length === 0 };
      showSupport('appkit', app);
      if (!app.ok) usbOff();
      render();
    });
  for (const r of $$<HTMLInputElement>('[data-ak-method]'))
    r.addEventListener('change', () => {
      if (!r.checked) return;
      state = withMethod(state, r.value as Method);
      log.info(
        t('term.method', {
          method: r.value === 'usb' ? t('method.usb.h') : t('method.obtainium.h'),
        }),
      );
      render();
    });
  $<HTMLInputElement>('[data-ak-terms-box]')?.addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked;
    state = { ...state, termsAccepted: on };
    if (on) storage.set(TERMS_KEY, TERMS_VERSION);
    render();
  });

  /* ---- install: Obtainium ----------------------------------------------------------------- */

  let fileText = '';
  let fileName = importFileName();
  function enterInstall() {
    if (state.method === 'obtainium') void prepareObtainium();
    else prepareUsb();
  }
  async function prepareObtainium() {
    const all = sel.ids.map((id) => byId.get(id)).filter((a): a is ClientApp => !!a);
    // Apps on Accrescent are installed (and updated) by Accrescent: one updater per app.
    const viaAcc = all.filter((a) => a.accrescent);
    const chosen = all.filter((a) => !a.accrescent);
    fileName = importFileName();
    fileText = importJson(chosen);
    const acc = $('[data-ak-acc]');
    const accLinks = $('[data-ak-acclinks]');
    if (acc) acc.hidden = viaAcc.length === 0;
    if (accLinks) {
      accLinks.replaceChildren();
      // Accrescent itself comes from the GrapheneOS App Store (the text says so): no self-link.
      for (const a of viaAcc.filter((x) => x.id !== 'app.accrescent.client')) {
        const li = document.createElement('li');
        const x = document.createElement('a');
        x.href = a.accrescent ?? '#';
        x.rel = 'noopener noreferrer';
        x.target = '_blank';
        x.className = 'ak-olink';
        x.textContent = t('accrescent.open', { name: a.name });
        li.append(x);
        accLinks.append(li);
      }
    }
    if (viaAcc.length) log.info(t('term.accrescent', { count: viaAcc.length }));
    for (const a of chosen)
      for (const c of a.certs) log.ok(t('term.pin', { name: a.name, fp: shortFp(c) }));
    log.ok(
      t('term.file', {
        name: fileName,
        size: `${new Intl.NumberFormat(intl).format(new Blob([fileText]).size)} B`,
        count: chosen.length,
      }),
    );
    log.ok(t('term.fileSha', { hash: await sha256Hex(fileText) }));
    const url = `${root.dataset.share ?? ''}${toShortHash(selectable, sel.ids)}`;
    drawQr(url);
    log.ok(t('term.qr', { chars: url.length }));
    log.info(t('term.phoneChecks'));
    const links = $('[data-ak-olinks]');
    if (links) {
      links.replaceChildren();
      const all = document.createElement('li');
      const aa = document.createElement('a');
      aa.href = appsLink(chosen);
      aa.textContent = t('obtainium.s2.addAll');
      aa.className = 'ak-olink ak-olink--all';
      all.append(aa);
      links.append(all);
      for (const a of chosen) {
        const li = document.createElement('li');
        const x = document.createElement('a');
        x.href = appLink(a);
        x.className = 'ak-olink';
        x.textContent = t('obtainium.s2.add', { name: a.name });
        li.append(x);
        links.append(li);
      }
    }
    for (const c of $$('[data-ak-s3] code'))
      if (/\.json$/.test(c.textContent ?? '')) c.textContent = fileName;
    state = { ...state, install: 'done' };
    render();
  }
  function drawQr(text: string) {
    const svg = $<SVGSVGElement>('[data-ak-qr]');
    if (!svg) return;
    // The styled GhostBee QR (../donate/qr.ts): level H, full quiet zone, bee mark in the centre.
    const out = new DOMParser().parseFromString(
      styledQr(text, { logo: '/brand/ghost-mark-512.png' }).svg,
      'image/svg+xml',
    ).documentElement;
    svg.setAttribute('viewBox', out.getAttribute('viewBox') ?? '0 0 10 10');
    svg.replaceChildren(...Array.from(out.childNodes, (n) => document.importNode(n, true)));
  }
  $('[data-ak-dl]')?.addEventListener('click', () => {
    if (!fileText) return;
    const blob = new Blob([fileText], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    log.ok(t('term.download', { name: fileName }));
  });

  /* ---- install: USB ----------------------------------------------------------------------- */

  let bridge: AdbBridge | null = null;
  const ready = $<HTMLInputElement>('[data-ak-ready]');
  const usbGo = $<HTMLButtonElement>('[data-ak-usbgo]');
  const usbErr = $('[data-ak-usberr]');
  const prog = $('[data-ak-prog]');
  ready?.addEventListener('change', () => {
    if (usbGo) usbGo.disabled = !ready.checked;
  });
  function chosenDirect(): DirectApp[] {
    return sel.ids
      .map((id) => byId.get(id))
      .filter((a): a is ClientApp => !!a)
      .map((a) => ({
        id: a.id,
        name: a.name,
        version: a.version,
        apkPath: a.apkPath,
        sourceHost: a.sourceHost,
        certs: a.certs,
        size: a.size,
        sizeExact: a.sizeExact,
        certVerified: a.certVerified,
      }));
  }
  function prepareUsb() {
    if (!prog) return;
    prog.replaceChildren();
    for (const a of chosenDirect()) {
      const li = document.createElement('li');
      li.className = 'ak-pr';
      li.dataset.prog = a.id;
      const n = document.createElement('span');
      n.className = 'ak-pr__n';
      n.textContent = a.name;
      const s = document.createElement('span');
      s.className = 'ak-pr__s';
      s.textContent =
        a.apkPath && a.certVerified !== false ? t('usb.status.wait') : t('usb.status.skip');
      li.append(n, s);
      prog.append(li);
    }
  }
  const setProg = (id: string, key: string, cls: string, vars: Record<string, string> = {}) => {
    const li = prog?.querySelector<HTMLElement>(`[data-prog="${CSS.escape(id)}"]`);
    if (!li) return;
    li.className = `ak-pr ak-pr--${cls}`;
    const s = li.querySelector('.ak-pr__s');
    if (s) s.textContent = t(`usb.status.${key}`, vars);
  };
  usbGo?.addEventListener('click', () => {
    const list = chosenDirect().filter((a) => a.apkPath && a.certVerified !== false);
    let bytes = 0;
    for (const a of list) bytes += byId.get(a.id)?.size ?? 0;
    const p = $('[data-ak-confirm-text]');
    if (p)
      p.textContent = [
        t('modal.usb', { count: list.length, size: size(bytes) }),
        bytes >= BIG_BYTES ? t('review.big', { size: size(bytes) }) : '',
      ]
        .filter(Boolean)
        .join(' ');
    showModal(confirmDlg);
  });
  confirmDlg?.addEventListener('close', () => {
    if (confirmDlg.returnValue === 'ok') void runUsb();
  });
  async function runUsb() {
    if (usbErr) usbErr.hidden = true;
    state = { ...state, install: 'running' };
    render();
    let wake: { release(): Promise<void> } | null = null;
    try {
      wake =
        (await (
          navigator as Navigator & {
            wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> };
          }
        ).wakeLock?.request('screen')) ?? null;
      if (wake) log.info(t('term.wakeLock'));
    } catch {
      // not allowed (battery saver, policy): fine
    }
    try {
      // USB hand-off: a fastboot connection from the GrapheneOS part must be closed first.
      await installer?.release();
      bridge =
        window.__ghostbeeAppKitBridge ??
        (await import('./webadb')).createWebAdbBridge({
          aroundChooser: (fn) => keeper.around(fn),
        });
      try {
        await connect({ bridge, log, t });
      } catch (e) {
        const code = (e as { code?: string }).code ?? 'other';
        const msg = [t(`usb.err.${code}`), code === 'busy' ? t('usb.err.busyHint') : '']
          .filter(Boolean)
          .join(' ');
        log.fail(t('term.connectFail', { reason: msg }));
        if (usbErr) {
          setTextWithCommands(usbErr, msg);
          usbErr.hidden = false;
        }
        state = { ...state, install: 'idle' };
        return;
      }
      const result = await installApps(chosenDirect(), {
        fetch: (path) => fetch(path, { credentials: 'omit', cache: 'no-store' }),
        verify: verifyApk,
        bridge,
        log,
        t,
        size,
        onProgress: (id, phase, received, total) => {
          if (phase === 'download')
            setProg(id, 'download', 'run', {
              pct: total ? `${Math.floor(((received ?? 0) / total) * 100)} %` : size(received ?? 0),
            });
          else setProg(id, phase, 'run');
        },
      });
      for (const id of result.installed) setProg(id, 'ok', 'ok');
      for (const id of result.failed) setProg(id, 'fail', 'fail');
      for (const id of result.skipped) setProg(id, 'skip', 'skip');
      state = { ...state, install: 'done' };
      const done = $('[data-ak-usbdone]');
      if (done) done.hidden = false;
    } finally {
      if (state.install === 'running') state = { ...state, install: 'idle' };
      await wake?.release().catch(() => {});
      render();
    }
  }

  /* ---- wallpapers (optional step, wallpaper-ui.ts) ----------------------------------------- */

  const wallpapers = mountWallpaperStep({
    root,
    log,
    t,
    intl,
    size,
    bridge: () => bridge,
    usb: () => state.method === 'usb' && state.install === 'done' && bridge !== null,
    setRunning: (on) => {
      state = { ...state, wallpaper: on ? 'running' : 'idle' };
      render();
    },
    finish: () => goTo('finish'),
  });

  /* ---- finish ----------------------------------------------------------------------------- */

  $<HTMLInputElement>('[data-ak-offok]')?.addEventListener('change', (e) => {
    state = { ...state, usbOffConfirmed: (e.target as HTMLInputElement).checked };
    render();
  });
  $('[data-ak-done]')?.addEventListener('click', async () => {
    if (!canFinish(state)) return;
    if (bridge) {
      await bridge.close();
      bridge = null;
      log.info(t('term.closed'));
    }
    state = { ...state, install: 'idle', usbOffConfirmed: false };
    await endSession();
  });
  $('[data-ak-again]')?.addEventListener('click', () => {
    state = { ...state, install: 'idle' };
    goTo('choose');
  });

  /* ---- copy log --------------------------------------------------------------------------- */

  const copy = $('[data-ak-copy]');
  copy?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(log.text());
      copy.textContent = t('term.copied');
      setTimeout(() => {
        copy.textContent = t('term.copy');
      }, 1500);
    } catch {
      // clipboard blocked
    }
  });

  /* ---- go --------------------------------------------------------------------------------- */

  log.info(t('term.ready', { count: apps.length, date: root.dataset.checked ?? '' }));
  syncSelection();
  filter();
  void locale;
}
