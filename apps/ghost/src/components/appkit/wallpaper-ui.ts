/**
 * App Kit step 5 "Wallpapers": the DOM side (markup: WallpaperStep.astro, logic: wallpaper.ts).
 * Mounted by appkit.ts, which hands over its log, translator, the open ADB bridge and the
 * navigation. Real log lines only; the phone-side steps count as done only after "I set it".
 */
import { encode } from 'uqr';
import type { AdbBridge } from './installer';
import type { TerminalLog } from './terminal';
import {
  LIVE_PREVIEW,
  LIVE_STYLES,
  type LiveStyle,
  liveCapable,
  MAX_PICK,
  openLive,
  openSetWallpaper,
  type PushResult,
  pushWallpapers,
  stepStates,
  type WpBridge,
  type WpPath,
  type WpPhase,
} from './wallpaper';

export interface WpContext {
  root: HTMLElement;
  log: TerminalLog;
  /** The App Kit translator (client strings); wallpaper keys live under `wallpaper.*`. */
  t: (key: string, vars?: Record<string, string | number>) => string;
  intl: string;
  size: (bytes: number) => string;
  bridge: () => AdbBridge | null;
  /** True when the USB install ran in this session (the adb session is open). */
  usb: () => boolean;
  setRunning: (running: boolean) => void;
  finish: () => void;
}

const wpBridge = (b: AdbBridge | null): WpBridge | null =>
  b?.shell && b.push ? { shell: b.shell.bind(b), push: b.push.bind(b) } : null;

export function mountWallpaperStep(ctx: WpContext): { enter(): void } {
  const step = ctx.root.querySelector<HTMLElement>('[data-akw]');
  if (!step) return { enter() {} };
  const $ = <T extends Element = HTMLElement>(s: string) => step.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string) => [...step.querySelectorAll<T>(s)];
  const t = (k: string, v?: Record<string, string | number>) => ctx.t(`wallpaper.${k}`, v);
  const nf = new Intl.NumberFormat(ctx.intl);
  const kb = new Intl.NumberFormat(ctx.intl, {
    style: 'unit',
    unit: 'kilobyte',
    unitDisplay: 'short',
    maximumFractionDigits: 0,
  });
  /** `512 KB` (wallpapers are well under 1 MB), LTR-isolated like the App Kit sizes. */
  const fileKb = (b: number) => `\u2068${kb.format(b / 1024)}\u2069`;
  const show = (el: Element | null, on: boolean) => {
    if (el) (el as HTMLElement).hidden = !on;
  };
  const text = (el: Element | null, s: string) => {
    if (el) el.textContent = s;
  };

  /* ---- pick ------------------------------------------------------------------------------ */

  const picked: string[] = [];
  let main = '';
  const picks = $$<HTMLInputElement>('[data-akw-pick]');
  const img = $<HTMLImageElement>('[data-akw-img]');
  const illu = $<SVGImageElement>('[data-akw-illu-img]');
  const preview = (id: string) => {
    if (!id) return;
    if (img) {
      img.src = `/wallpapers/phone/${id}.webp`;
      img.alt = '';
    }
    illu?.setAttribute('href', `/wallpapers/thumb/${id}.avif`);
  };
  const renderPicks = () => {
    for (const p of picks) {
      p.checked = picked.includes(p.dataset.akwPick ?? '');
      p.closest('.akw-tile')?.classList.toggle('akw-tile--on', p.checked);
    }
    if (!picked.includes(main)) main = picked[0] ?? '';
    text(
      $('[data-akw-count]'),
      t('count', { n: nf.format(picked.length), max: nf.format(MAX_PICK) }),
    );
    show($('[data-akw-mainset]'), picked.length > 0);
    show($('[data-akw-none]'), picked.length === 0);
    const list = $('[data-akw-mainlist]');
    if (list) {
      list.replaceChildren(
        ...picked.map((id) => {
          const l = document.createElement('label');
          l.className = 'akw-mainopt';
          const r = document.createElement('input');
          r.type = 'radio';
          r.name = 'akw-main';
          r.value = id;
          r.checked = id === main;
          r.addEventListener('change', () => {
            main = id;
            preview(id);
            renderManual();
          });
          const s = document.createElement('span');
          s.dir = 'ltr';
          s.textContent = id;
          l.append(r, s);
          return l;
        }),
      );
    }
    const go = $<HTMLButtonElement>('[data-akw-go]');
    if (go) go.disabled = picked.length === 0 || phase === 'pushing' || phase === 'opening';
    renderDownloads();
    renderManual();
    if (step.querySelector('[data-akw-panel="usb"]:not([hidden])')) renderSteps('usb', phase);
  };
  step.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    const id = el.dataset?.akwPick;
    if (!id) return;
    const i = picked.indexOf(id);
    if (el.checked && i < 0) {
      if (picked.length >= MAX_PICK) {
        el.checked = false;
        text($('[data-akw-count]'), t('max', { max: nf.format(MAX_PICK) }));
        return;
      }
      picked.push(id);
      main = main || id;
      preview(id);
    } else if (!el.checked && i >= 0) picked.splice(i, 1);
    renderPicks();
    if (!el.checked && main) preview(main);
  });
  for (const b of $$<HTMLButtonElement>('[data-akw-f]'))
    b.addEventListener('click', () => {
      const f = b.dataset.akwF ?? '';
      for (const x of $$('[data-akw-f]')) x.setAttribute('aria-pressed', String(x === b));
      for (const li of $$('[data-akw-fam]')) li.hidden = !!f && li.dataset.akwFam !== f;
    });

  /* ---- clock overlay ----------------------------------------------------------------------- */

  const tick = () => {
    const now = new Date();
    text(
      $('[data-akw-time]'),
      new Intl.DateTimeFormat(ctx.intl, { hour: 'numeric', minute: '2-digit' }).format(now),
    );
    text(
      $('[data-akw-date]'),
      new Intl.DateTimeFormat(ctx.intl, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(now),
    );
  };
  const clock = $<HTMLInputElement>('[data-akw-clock]');
  clock?.addEventListener('change', () =>
    $('[data-akw-phone]')?.classList.toggle('wp-phone--bare', !clock.checked),
  );

  /* ---- instructions ------------------------------------------------------------------------ */

  let phase: WpPhase = 'idle';
  let livePhase: WpPhase = 'idle';
  let progress = { n: 0, total: 0 };
  const renderSteps = (path: WpPath, ph: WpPhase) => {
    const states = stepStates(path, ph);
    for (const li of $$(`[data-akw-steps="${path}"] li`)) {
      const i = Number(li.dataset.akwI);
      li.dataset.state = states[i] ?? 'todo';
      if (states[i] === 'now') li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
      const span = li.querySelector('span');
      if (path === 'usb' && i === 1 && span)
        span.textContent = t('usb.steps.1', {
          dir: 'Pictures/GhostBee',
          n: nf.format(progress.n),
          total: nf.format(progress.total || picked.length),
        });
      if (path === 'live' && span)
        span.textContent = t(`live.steps.${i}`, { style: styleLabel(currentStyle()) });
    }
  };
  const renderManual = () => {
    const ol = $('[data-akw-manual="usb"] ol');
    if (!ol) return;
    const items: string[] = [];
    for (let i = 0; i < 6; i++) {
      const s = t(`usb.manual.${i}`, { file: main ? `${main}.webp` : 'gb-….webp' });
      if (s === `wallpaper.usb.manual.${i}`) break;
      items.push(s);
    }
    ol.replaceChildren(
      ...items.map((s) => {
        const li = document.createElement('li');
        li.textContent = s;
        return li;
      }),
    );
  };
  const renderDownloads = () => {
    const ul = $('[data-akw-dl]');
    show($('[data-akw-here]'), picked.length > 0);
    if (!ul) return;
    ul.replaceChildren(
      ...picked.map((id) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = `/wallpapers/phone/${id}.webp`;
        a.download = `${id}.webp`;
        a.dir = 'ltr';
        a.textContent = `${id}.webp`;
        li.append(a);
        return li;
      }),
    );
  };
  const status = (path: 'usb' | 'live', s: string) => {
    const el = $(`[data-akw-status="${path}"]`);
    if (!el) return;
    el.textContent = s;
    el.hidden = !s;
  };

  /* ---- USB: push + open ---------------------------------------------------------------------- */

  let result: PushResult | null = null;
  const deps = () => {
    const bridge = wpBridge(ctx.bridge());
    if (!bridge) return null;
    return {
      bridge,
      fetch: (p: string) => fetch(p, { credentials: 'omit' }),
      log: ctx.log,
      t,
      size: fileKb,
      onProgress: (n: number, total: number) => {
        progress = { n, total };
        renderSteps('usb', phase);
      },
    };
  };
  const setPhase = (p: WpPhase) => {
    phase = p;
    renderSteps('usb', p);
    show($('[data-akw-ok]'), p === 'waiting' || p === 'failed');
    show($('[data-akw-again]'), p === 'waiting' || p === 'failed');
    show($('[data-akw-go]'), p === 'idle' || p === 'confirmed');
    const go = $<HTMLButtonElement>('[data-akw-go]');
    if (go) go.disabled = picked.length === 0 || p === 'pushing' || p === 'opening';
  };
  const open = async () => {
    const d = deps();
    if (!d || !main) return;
    setPhase('opening');
    const how = await openSetWallpaper(main, result?.uris[main] ?? null, d);
    if (how === 'failed') {
      setPhase('failed');
      status('usb', t('usb.failedNote'));
      const det = $<HTMLDetailsElement>('[data-akw-manual="usb"]');
      if (det) det.open = true;
      return;
    }
    setPhase('waiting');
    status(
      'usb',
      [t('usb.waiting'), how === 'picker' ? t('usb.pickerNote', { file: `${main}.webp` }) : '']
        .filter(Boolean)
        .join(' '),
    );
  };
  $('[data-akw-go]')?.addEventListener('click', async () => {
    const d = deps();
    if (!d || !picked.length) return;
    status('usb', '');
    ctx.setRunning(true);
    progress = { n: 0, total: picked.length };
    setPhase('pushing');
    try {
      ctx.log.info(t('term.start', { n: picked.length, main: `${main}.webp` }), 'wallpapers');
      result = await pushWallpapers([main, ...picked.filter((x) => x !== main)], d);
      if (!result.pushed.includes(main)) {
        setPhase('failed');
        status('usb', t('usb.failedNote'));
        return;
      }
      await open();
    } catch (e) {
      ctx.log.fail(
        t('term.pushFail', {
          file: 'Pictures/GhostBee',
          reason: e instanceof Error ? e.message : String(e),
        }),
        'wallpapers',
      );
      setPhase('failed');
      status('usb', t('usb.failedNote'));
    } finally {
      ctx.setRunning(false);
    }
  });
  $('[data-akw-again]')?.addEventListener('click', () => void open());
  $('[data-akw-ok]')?.addEventListener('click', () => {
    ctx.log.ok(t('term.confirmed'), 'wallpapers');
    setPhase('confirmed');
    status('usb', t('usb.confirmed'));
  });

  /* ---- live wallpaper ------------------------------------------------------------------------ */

  const styleLabel = (s: LiveStyle | undefined) => (s ? t(`live.styles.${s.id}`) : '');
  const currentStyle = () => {
    const v = $<HTMLInputElement>('[data-akw-style]:checked')?.value;
    return LIVE_STYLES.find((s) => s.id === v) ?? LIVE_STYLES[0];
  };
  const renderLive = () => {
    const s = currentStyle();
    text($('[data-akw-livego]'), t('live.go', { style: styleLabel(s) }));
    text($('[data-akw-live-manual]'), t('live.manual', { style: styleLabel(s) }));
    renderSteps('live', livePhase);
    show($('[data-akw-liveok]'), livePhase === 'waiting');
  };
  for (const r of $$<HTMLInputElement>('[data-akw-style]'))
    r.addEventListener('change', () => {
      const s = currentStyle();
      if (s && LIVE_PREVIEW[s.id]) preview(LIVE_PREVIEW[s.id]!);
      livePhase = 'idle';
      status('live', '');
      renderLive();
    });
  $('[data-akw-livego]')?.addEventListener('click', async () => {
    const d = deps();
    const s = currentStyle();
    if (!d || !s) return;
    livePhase = 'opening';
    renderLive();
    const ok = await openLive(s, d);
    livePhase = ok ? 'waiting' : 'failed';
    status('live', ok ? t('live.waiting') : t('usb.failedNote'));
    renderLive();
  });
  $('[data-akw-liveok]')?.addEventListener('click', () => {
    ctx.log.ok(t('term.liveConfirmed', { style: styleLabel(currentStyle()) }), 'wallpapers');
    livePhase = 'confirmed';
    status('live', t('live.confirmed', { style: styleLabel(currentStyle()) }));
    renderLive();
  });

  /* ---- QR ---------------------------------------------------------------------------------- */

  const drawQr = () => {
    const svg = $<SVGSVGElement>('[data-akw-qr]');
    const url = step.dataset.akwUrl ?? '';
    if (!svg || !url || svg.childNodes.length) return;
    const qr = encode(url, { ecc: 'M', border: 2 });
    let d = '';
    qr.data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) d += `M${x} ${y}h1v1h-1z`;
      });
    });
    svg.setAttribute('viewBox', `0 0 ${qr.size} ${qr.size}`);
    const ns = 'http://www.w3.org/2000/svg';
    const bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(qr.size));
    bg.setAttribute('height', String(qr.size));
    bg.setAttribute('class', 'ak-qr__bg');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'ak-qr__fg');
    svg.replaceChildren(bg, path);
  };

  /* ---- skip / enter -------------------------------------------------------------------------- */

  $('[data-akw-skip]')?.addEventListener('click', () => {
    if (phase !== 'confirmed' && livePhase !== 'confirmed')
      ctx.log.info(t('term.skipped'), 'wallpapers');
    ctx.finish();
  });

  let liveChecked = false;
  return {
    enter() {
      tick();
      const usb = ctx.usb() && wpBridge(ctx.bridge()) !== null;
      show($('[data-akw-panel="usb"]'), usb);
      show($('[data-akw-panel="qr"]'), !usb);
      show($('[data-akw-nosession]'), !usb && ctx.usb());
      if (!usb) {
        drawQr();
        renderSteps('qr', 'idle');
      } else {
        renderSteps('usb', phase);
        const d = deps();
        if (d && !liveChecked) {
          liveChecked = true;
          void liveCapable(d).then((v) => {
            if (!v) return;
            // Only the styles this app version has (the 0.3.0 ones need versionCode 3).
            for (const l of $$<HTMLElement>('[data-akw-since]'))
              l.hidden = v.code < Number(l.dataset.akwSince);
            text($('[data-akw-live-lede]'), t('live.lede', { version: v.name }));
            show($('[data-akw-panel="live"]'), true);
            renderLive();
          });
        }
      }
      renderPicks();
    },
  };
}
