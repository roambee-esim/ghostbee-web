/**
 * Progressive effects for ghostbee.io (styles in src/styles/effects.css). Bundled by Astro into a
 * same-origin module (no inline script, CSP `script-src 'self'`). Without JS the page is complete:
 * every heading, code and line is real text in the HTML. With `prefers-reduced-motion: reduce`
 * only the footer layout sync runs.
 *
 *  (a) decrypt: section headings scramble from glyphs to their text once, on first view (an
 *      aria-hidden canvas draws the copy at the real glyph positions; the heading's own text
 *      never changes, so screen readers read it and nothing shifts);
 *  (b) reticle: a HUD crosshair follows a fine pointer (mouse) only; hidden over text inputs;
 *  (c) typing: terminal code lines type themselves on first view;
 *  (d) parallax: the hero image drifts a little with scroll and pointer (one CSS variable);
 *  plus: footer columns open on wide screens (accordions on phones).
 *
 * Work per frame is a few property writes in requestAnimationFrame; listeners are passive.
 * Scope (fx-scope.ts): never inside the App Kit wizard, the Pixel installer, the visualizer
 * player, dialogs, live regions or `data-fx="off"`; never on a heading a script rewrites.
 */
import { decryptTargets, textOf, typingTargets } from './fx-scope';

const motionOK = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
const finePointer = window.matchMedia('(pointer: fine) and (hover: hover)').matches;

/* Footer: every column open on wide screens, accordions on phones. */
const wide = window.matchMedia('(min-width: 960px)');
const syncFooter = () => {
  for (const d of document.querySelectorAll<HTMLDetailsElement>('details.fcol'))
    d.open = wide.matches;
};
if (wide.matches) syncFooter();
wide.addEventListener('change', syncFooter);

if (motionOK && 'IntersectionObserver' in window) {
  decrypt();
  typing();
  parallax();
  if (finePointer) reticle();
}

/* (a) ------------------------------------------------------------------------------------------ */
function decrypt() {
  const DURATION = 560;
  const FRAME = 42;
  const lang = document.documentElement.lang || 'en';
  // Latin / Cyrillic pages scramble through terminal glyphs; other scripts through block glyphs
  // (Latin letters inside Arabic, Devanagari or Han text would look like a bug, not an effect).
  const latin = /^(en|es|fr|pt|de|ru)\b/.test(lang);
  const glyphs = latin ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+/<>=?$' : '░▒▓▚▞▖▗▘▝';
  // Arabic joins and Indic scripts build conjuncts: those reveal word by word (each word drawn
  // whole, so it is shaped); the rest grapheme by grapheme.
  const byWord = /^(ar|hi|bn|fa|ur|he)\b/.test(lang);
  const rtl = document.documentElement.dir === 'rtl';
  const Seg = 'Segmenter' in Intl ? Intl.Segmenter : null;
  const graphemes = Seg ? new Seg(lang, { granularity: 'grapheme' }) : null;
  const words = Seg ? new Seg(lang, { granularity: 'word' }) : null;
  const pick = () => glyphs[Math.floor(Math.random() * glyphs.length)] ?? '#';
  const red =
    getComputedStyle(document.documentElement).getPropertyValue('--gh-red').trim() || '#ff4438';

  type Cell = {
    /** Text drawn once revealed (a grapheme or a whole word). */
    text: string;
    /** One box per grapheme (for the scrambled glyphs), relative to the heading. */
    boxes: { x: number; y: number; w: number; h: number }[];
    /** The whole cell's box (revealed text). */
    box: { x: number; y: number; w: number; h: number };
    font: string;
    color: string;
    at: number;
  };

  // Everything below runs on the real text, which never changes: the copy is drawn on a canvas
  // at the measured positions of each grapheme, so nothing moves (no layout shift) and the
  // heading stays plain text for screen readers, search and selection.
  const run = (h: HTMLElement, text: string) => {
    // A script changed the heading since it was observed: leave it alone.
    if (textOf(h) !== text) return;
    const hr = h.getBoundingClientRect();
    if (!hr.width || !hr.height) return;
    const cells: Cell[] = [];
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const rel = (r: DOMRect) => ({
      x: r.left - hr.left,
      y: r.top - hr.top,
      w: r.width,
      h: r.height,
    });
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const el = node.parentElement;
      if (!el || el.closest('.chip, .sr-only') || !node.data.trim()) continue;
      const cs = getComputedStyle(el);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const upper = cs.textTransform === 'uppercase';
      const units =
        byWord && words
          ? [...words.segment(node.data)].map((s) => ({ s: s.segment, i: s.index }))
          : graphemes
            ? [...graphemes.segment(node.data)].map((s) => ({ s: s.segment, i: s.index }))
            : Array.from(node.data).reduce<{ s: string; i: number }[]>((a, s) => {
                a.push({ s, i: (a.at(-1)?.i ?? 0) + (a.at(-1)?.s.length ?? 0) });
                return a;
              }, []);
      for (const u of units) {
        if (!u.s.trim()) continue;
        range.setStart(node, u.i);
        range.setEnd(node, u.i + u.s.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (!rects.length) continue;
        const parts = graphemes
          ? [...graphemes.segment(u.s)].map((g) => g.segment)
          : Array.from(u.s);
        const boxes: Cell['boxes'] = [];
        if (parts.length > 1) {
          let off = u.i;
          for (const g of parts) {
            range.setStart(node, off);
            range.setEnd(node, off + g.length);
            off += g.length;
            const r = range.getBoundingClientRect();
            if (r.width > 0 && g.trim()) boxes.push(rel(r));
          }
        } else boxes.push(rel(rects[0]!));
        cells.push({
          text: upper ? u.s.toLocaleUpperCase(lang) : u.s,
          boxes,
          box: rel(rangeOf(node, u.i, u.s.length).getBoundingClientRect()),
          font,
          color: cs.color,
          at: 0,
        });
        // A word that wraps over two lines is drawn as glyphs until the end (the real text then
        // shows); it is too rare in headings to shape it piecewise.
        if (rects.length > 1) cells.at(-1)!.text = '';
      }
    }
    if (!cells.length) return;
    cells.forEach((c, k) => {
      c.at = (k / cells.length) * DURATION * 0.55 + Math.random() * DURATION * 0.4;
    });

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    canvas.className = 'dx__layer';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = Math.ceil(hr.width * dpr);
    canvas.height = Math.ceil(hr.height * dpr);
    canvas.style.width = `${hr.width}px`;
    canvas.style.height = `${hr.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textBaseline = 'alphabetic';
    const baseline = (font: string, box: Cell['box']) => {
      ctx.font = font;
      const m = ctx.measureText('Hg');
      const a = m.fontBoundingBoxAscent || box.h * 0.8;
      const d = m.fontBoundingBoxDescent || box.h * 0.2;
      return box.y + (box.h * a) / (a + d);
    };
    const draw = (el: number) => {
      ctx.clearRect(0, 0, hr.width, hr.height);
      for (const c of cells) {
        ctx.font = c.font;
        if (el >= c.at && c.text) {
          ctx.fillStyle = c.color;
          ctx.textAlign = rtl ? 'right' : 'left';
          ctx.fillText(c.text, rtl ? c.box.x + c.box.w : c.box.x, baseline(c.font, c.box));
        } else {
          ctx.fillStyle = el >= c.at ? c.color : red;
          ctx.textAlign = 'center';
          for (const b of c.boxes)
            ctx.fillText(pick(), b.x + b.w / 2, baseline(c.font, b), b.w * 1.4);
        }
      }
    };
    h.classList.add('dx', 'dx-run');
    h.append(canvas);
    const t0 = performance.now();
    let last = -FRAME;
    let done = false;
    const stop = () => {
      done = true;
      mo.disconnect();
      canvas.remove();
      h.classList.remove('dx-run', 'dx');
    };
    // The text changes while the copy is drawn (a script rewrote it): show the real text now.
    const mo = new MutationObserver(() => {
      if (textOf(h) !== text) stop();
    });
    mo.observe(h, { childList: true, characterData: true, subtree: true });
    const frame = (now: number) => {
      if (done) return;
      const el = now - t0;
      if (el >= DURATION) {
        stop();
        return;
      }
      if (now - last >= FRAME) {
        last = now;
        draw(el);
      }
      requestAnimationFrame(frame);
    };
    draw(0);
    requestAnimationFrame(frame);
  };
  function rangeOf(node: Text, start: number, len: number) {
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, start + len);
    return r;
  }

  /** The text each heading had when observed (a heading whose text changes never runs). */
  const seen = new WeakMap<Element, string>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        run(e.target as HTMLElement, seen.get(e.target) ?? '');
      }
    },
    { rootMargin: '0px 0px -12% 0px' },
  );
  const start = () => {
    for (const h of decryptTargets(document)) {
      seen.set(h, textOf(h));
      io.observe(h);
    }
  };
  // Measure with the final fonts (a swap after measuring would misplace the copy).
  if (document.fonts?.ready) document.fonts.ready.then(start, start);
  else start();
}

/* (c) ------------------------------------------------------------------------------------------ */
function typing() {
  const lines = typingTargets(document);
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        e.target.classList.add('tt-go');
      }
    },
    // No negative margin: a line at the very bottom of the page must still come into view.
    { rootMargin: '0px' },
  );
  for (const el of lines) {
    const n = Math.max(6, Math.min(48, (el.textContent ?? '').trim().length));
    el.style.setProperty('--tt-n', String(n));
    el.style.setProperty('--tt-d', `${Math.round(Math.min(900, 220 + n * 14))}ms`);
    el.classList.add('tt-arm');
    el.addEventListener(
      'animationend',
      () => {
        el.classList.remove('tt-arm', 'tt-go');
      },
      { once: true },
    );
    io.observe(el);
  }
}

/* (d) ------------------------------------------------------------------------------------------ */
function parallax() {
  const media = document.querySelector<HTMLElement>('.hero__media');
  if (!media) return;
  let visible = true;
  let height = media.offsetHeight;
  let width = media.offsetWidth;
  let px = 0;
  let queued = false;
  new IntersectionObserver(([e]) => {
    visible = !!e?.isIntersecting;
  }).observe(media);
  new ResizeObserver(() => {
    height = media.offsetHeight;
    width = media.offsetWidth;
  }).observe(media);
  const apply = () => {
    queued = false;
    // The image is scaled 1.08 (effects.css): up to 4 % of its size can move without an edge.
    const y = Math.min(window.scrollY * 0.12, height * 0.035);
    media.style.setProperty('--py', `${y.toFixed(1)}px`);
    media.style.setProperty('--px', `${(px * width * 0.012).toFixed(1)}px`);
  };
  const queue = () => {
    if (!visible || queued) return;
    queued = true;
    requestAnimationFrame(apply);
  };
  window.addEventListener('scroll', queue, { passive: true });
  if (finePointer)
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        px = (e.clientX / window.innerWidth - 0.5) * -1;
        queue();
      },
      { passive: true },
    );
}

/* (b) ------------------------------------------------------------------------------------------ */
function reticle() {
  const r = document.createElement('div');
  r.className = 'reticle';
  r.setAttribute('aria-hidden', 'true');
  const ring = document.createElement('span');
  ring.className = 'reticle__r';
  const dot = document.createElement('span');
  dot.className = 'reticle__d';
  r.append(ring, dot);
  document.body.append(r);

  const TEXT_INPUT =
    'input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=image]), textarea, select, [contenteditable]:not([contenteditable=false])';
  const TARGET = 'a[href], button, summary, label, [role=button]';
  let x = 0;
  let y = 0;
  let mode = 'off';
  let shown = 'off';
  let queued = false;
  const apply = () => {
    queued = false;
    r.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (mode !== shown) {
      shown = mode;
      r.dataset.mode = mode;
    }
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(apply);
  };
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') {
        mode = 'off';
        queue();
        return;
      }
      x = e.clientX;
      y = e.clientY;
      const t = e.target instanceof Element ? e.target : null;
      mode = !t || t.closest(TEXT_INPUT) ? 'off' : t.closest(TARGET) ? 'lock' : 'on';
      queue();
    },
    { passive: true },
  );
  const hide = () => {
    mode = 'off';
    queue();
  };
  document.documentElement.addEventListener('pointerleave', hide);
  window.addEventListener('blur', hide);
  // Typing in a field hides it too (focus can arrive by keyboard).
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Element && e.target.closest(TEXT_INPUT)) hide();
  });
}
