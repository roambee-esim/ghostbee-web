/**
 * Install visualizer controller (markup: Visualizer.astro, styles: visualizer.css). Bundled by
 * Astro into a same-origin module: no inline script, no eval, no network, no cookies. The only
 * storage is sessionStorage (checklist ticks + checklist mode), never sent anywhere.
 *
 * Modes:
 * - scroll (wide screens): every scene stays in the page, the figure is pinned (CSS sticky) while
 *   its text scrolls; the scene crossing the middle of the viewport becomes active;
 * - deck (narrow screens and fullscreen): one scene at a time; Prev / Next, the rail, swipe and
 *   the arrow keys move between scenes;
 * - checklist: the scenes become a list of checkboxes, to follow along next to the official
 *   installer in another tab.
 * Start: requestFullscreen on the visualizer root (a user gesture); when the API is missing or
 * refused, a fixed full-viewport layout instead. Esc or "Exit fullscreen" leaves both.
 */
import { Rain } from './rain';

const root = document.querySelector<HTMLElement>('[data-vz]');
if (root) init(root);

function init(root: HTMLElement) {
  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const $$ = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
  const scenes = $$('[data-vz-scene]');
  if (!scenes.length) return;
  const last = scenes.length - 1;
  const bar = $('[data-vz-bar]');
  const startWrap = $('[data-vz-start-wrap]');
  const startBtn = $<HTMLButtonElement>('[data-vz-start]');
  const prevBtn = $<HTMLButtonElement>('[data-vz-prev]');
  const nextBtn = $<HTMLButtonElement>('[data-vz-next]');
  const exitBtn = $<HTMLButtonElement>('[data-vz-exit]');
  const checkBtn = $<HTMLButtonElement>('[data-vz-check]');
  const resetBtn = $<HTMLButtonElement>('[data-vz-reset]');
  const rail = $$<HTMLButtonElement>('[data-vz-go]');
  const live = $('[data-vz-live]');
  const list = $('[data-vz-scenes]');
  const checklist = $('[data-vz-checklist]');
  const items = $$<HTMLInputElement>('[data-vz-item]');

  const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
  const narrow = window.matchMedia('(max-width: 959.98px)');
  const rtl = document.documentElement.dir === 'rtl';
  const labels = rail.map((b) => b.getAttribute('aria-label') ?? '');

  let active = -1;
  let full = false;
  let pseudo = false;
  let checking = false;
  let onScreen = true;
  /** While a programmatic scroll runs, the observer must not pick the scenes it passes. */
  let navigatingUntil = 0;
  let liveTimer = 0;

  root.classList.add('vz--js');
  if (bar) bar.hidden = false;
  if (startWrap) startWrap.hidden = false;

  /* ---- storage (sessionStorage only; may be unavailable) ------------------------------------ */
  const KEY_ITEMS = 'ghostbee.visualizer.checks';
  const KEY_MODE = 'ghostbee.visualizer.mode';
  const load = (k: string): string | null => {
    try {
      return window.sessionStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const save = (k: string, v: string | null) => {
    try {
      if (v === null) window.sessionStorage.removeItem(k);
      else window.sessionStorage.setItem(k, v);
    } catch {
      /* private mode / blocked storage: ticks just aren't kept */
    }
  };

  /* ---- code rain (scene 6) ------------------------------------------------------------------- */
  const rainCanvas = $<HTMLCanvasElement>('[data-vz-rain]');
  const rainScene = rainCanvas?.closest<HTMLElement>('[data-vz-scene]');
  const rainIndex = rainScene ? Number(rainScene.dataset.vzScene) : -1;
  const rainScreen = rainCanvas?.closest<HTMLElement>('[data-vz-screen]');
  let rain: Rain | null = null;
  let rainVisible = false;
  const syncRain = () => {
    const run =
      motion.matches &&
      !checking &&
      onScreen &&
      rainVisible &&
      active === rainIndex &&
      document.visibilityState === 'visible';
    if (run && rainCanvas && rainScreen) {
      rain ??= new Rain(rainCanvas, {
        screen: rainScreen,
        fill: rainScreen.querySelector('[data-vz-fill]'),
        pct: rainScreen.querySelector('[data-vz-pct]'),
        log: rainScreen.querySelector('[data-vz-log]'),
      });
      rain.start();
    } else rain?.stop();
  };
  if (rainCanvas && 'IntersectionObserver' in window) {
    new IntersectionObserver((es) => {
      rainVisible = es.some((e) => e.isIntersecting);
      syncRain();
    }).observe(rainCanvas);
  }

  /* ---- active scene -------------------------------------------------------------------------- */
  const announce = (i: number) => {
    window.clearTimeout(liveTimer);
    if (live) live.textContent = '';
    liveTimer = window.setTimeout(() => {
      if (live) live.textContent = labels[i] ?? '';
    }, 250);
  };

  function setActive(i: number, say = true) {
    const n = Math.max(0, Math.min(last, i));
    if (n === active) return;
    scenes[active]?.classList.remove('is-active');
    active = n;
    scenes[n]!.classList.add('is-active');
    rail.forEach((b, j) => {
      if (j === n) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    });
    if (prevBtn) prevBtn.disabled = n === 0;
    if (nextBtn) nextBtn.disabled = n === last;
    root.dataset.active = String(n);
    if (n === rainIndex) rain?.reset();
    if (say) announce(n);
    syncRain();
  }

  const isDeck = () => full || narrow.matches;

  function go(i: number, opts: { focus?: boolean } = {}) {
    const n = Math.max(0, Math.min(last, i));
    if (checking) setChecklist(false);
    setActive(n, false);
    announce(n);
    const scene = scenes[n]!;
    if (isDeck()) {
      // Keep the toolbar and the scene's top in view after switching.
      if (full) root.scrollTo({ top: 0 });
      else {
        const top = (list ?? scene).getBoundingClientRect().top;
        if (top < 0 || top > window.innerHeight * 0.6)
          (list ?? scene).scrollIntoView({ block: 'start' });
      }
    } else {
      navigatingUntil = performance.now() + 900;
      scene.scrollIntoView({ behavior: motion.matches ? 'smooth' : 'auto', block: 'start' });
    }
    if (opts.focus) scene.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    try {
      window.history.replaceState(null, '', `#scene-${n}`);
    } catch {
      /* ignore */
    }
  }

  /* Scroll mode: the scene crossing the band around 40 % of the viewport height is active. */
  let io: IntersectionObserver | null = null;
  function observe() {
    io?.disconnect();
    io = null;
    if (isDeck() || !('IntersectionObserver' in window)) return;
    io = new IntersectionObserver(
      (es) => {
        if (performance.now() < navigatingUntil) return;
        const hit = es.find((e) => e.isIntersecting);
        if (hit) setActive(Number((hit.target as HTMLElement).dataset.vzScene));
      },
      { rootMargin: '-40% 0px -55% 0px' },
    );
    for (const s of scenes) io.observe(s);
  }

  function layout() {
    const deck = isDeck();
    root.classList.toggle('vz--deck', deck);
    root.classList.toggle('vz--scroll', !deck);
    observe();
  }
  narrow.addEventListener('change', () => {
    layout();
    if (!isDeck()) scenes[active]?.scrollIntoView({ block: 'start' });
  });
  motion.addEventListener('change', syncRain);

  /* Pause every animation while the visualizer is off screen or the tab is hidden. */
  const pause = () => {
    root.classList.toggle('vz--paused', !onScreen || document.visibilityState !== 'visible');
    syncRain();
  };
  if ('IntersectionObserver' in window)
    new IntersectionObserver((es) => {
      onScreen = es.some((e) => e.isIntersecting);
      pause();
    }).observe(root);
  document.addEventListener('visibilitychange', pause);

  /* ---- controls ------------------------------------------------------------------------------ */
  prevBtn?.addEventListener('click', () => go(active - 1));
  nextBtn?.addEventListener('click', () => go(active + 1));
  rail.forEach((b, i) => {
    b.addEventListener('click', () => go(i, { focus: true }));
  });

  const typing = (el: EventTarget | null) =>
    el instanceof HTMLElement &&
    (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'Escape' && pseudo) {
      leaveFull();
      return;
    }
    if (checking || typing(e.target) || !(full || onScreen)) return;
    const fwd = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === fwd) go(active + 1);
    else if (e.key === back) go(active - 1);
    else if ((e.key === 'Home' || e.key === 'End') && rail.includes(e.target as HTMLButtonElement))
      go(e.key === 'Home' ? 0 : last, { focus: false });
    else return;
    e.preventDefault();
  });

  /* Swipe (deck mode): a clear horizontal flick moves one scene. */
  let sx = 0;
  let sy = 0;
  list?.addEventListener(
    'touchstart',
    (e) => {
      const p = e.changedTouches[0];
      if (p) [sx, sy] = [p.clientX, p.clientY];
    },
    { passive: true },
  );
  list?.addEventListener(
    'touchend',
    (e) => {
      const p = e.changedTouches[0];
      if (!p || !isDeck() || checking) return;
      const dx = p.clientX - sx;
      const dy = p.clientY - sy;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const forward = rtl ? dx > 0 : dx < 0;
      go(active + (forward ? 1 : -1));
    },
    { passive: true },
  );

  /* ---- fullscreen ---------------------------------------------------------------------------- */
  async function enterFull() {
    let ok = false;
    if (document.fullscreenEnabled && root.requestFullscreen) {
      try {
        await root.requestFullscreen({ navigationUI: 'hide' });
        ok = true;
      } catch {
        ok = false;
      }
    }
    pseudo = !ok;
    full = true;
    root.classList.add('vz--full');
    root.classList.toggle('vz--pseudo', pseudo);
    document.documentElement.classList.toggle('vz-lock', pseudo);
    if (exitBtn) exitBtn.hidden = false;
    layout();
    // Start always plays from the first scene.
    go(0, { focus: true });
  }
  function leaveFull() {
    if (!full) return;
    full = false;
    pseudo = false;
    root.classList.remove('vz--full', 'vz--pseudo');
    document.documentElement.classList.remove('vz-lock');
    if (exitBtn) exitBtn.hidden = true;
    layout();
    const scene = scenes[active];
    if (scene) {
      navigatingUntil = performance.now() + 600;
      (isDeck() ? root : scene).scrollIntoView({ block: 'start' });
    }
    startBtn?.focus({ preventScroll: true });
  }
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && full && !pseudo) leaveFull();
  });
  startBtn?.addEventListener('click', () => {
    void enterFull();
  });
  exitBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(leaveFull);
    else leaveFull();
  });

  /* ---- checklist ------------------------------------------------------------------------------- */
  const ticked = new Set<string>();
  try {
    for (const k of JSON.parse(load(KEY_ITEMS) ?? '[]') as unknown[])
      if (typeof k === 'string') ticked.add(k);
  } catch {
    /* ignore a broken value */
  }
  for (const box of items) {
    box.checked = ticked.has(box.dataset.vzItem ?? '');
    box.addEventListener('change', () => {
      const k = box.dataset.vzItem ?? '';
      if (box.checked) ticked.add(k);
      else ticked.delete(k);
      save(KEY_ITEMS, ticked.size ? JSON.stringify([...ticked]) : null);
    });
  }
  resetBtn?.addEventListener('click', () => {
    ticked.clear();
    for (const box of items) box.checked = false;
    save(KEY_ITEMS, null);
    items[0]?.focus();
  });

  function setChecklist(on: boolean, focus = false) {
    checking = on;
    root.classList.toggle('vz--check', on);
    checkBtn?.setAttribute('aria-pressed', String(on));
    if (list) list.hidden = on;
    if (checklist) checklist.hidden = !on;
    save(KEY_MODE, on ? 'checklist' : null);
    if (on && focus) checklist?.querySelector<HTMLElement>('h2')?.focus();
    if (!on && focus)
      scenes[active]?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    syncRain();
  }
  checkBtn?.addEventListener('click', () => setChecklist(!checking, true));

  /* ---- start ----------------------------------------------------------------------------------- */
  layout();
  const fromHash = /^#scene-(\d+)$/.exec(window.location.hash);
  setActive(fromHash ? Number(fromHash[1]) : 0, false);
  if (fromHash && isDeck()) list?.scrollIntoView({ block: 'start' });
  if (load(KEY_MODE) === 'checklist') setChecklist(true);
}
