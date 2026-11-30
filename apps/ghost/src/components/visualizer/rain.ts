/**
 * Matrix-inspired code rain for the visualizer's flashing scene: hex bytes falling in columns on
 * one small canvas, red while "flashing", green when the progress bar is full. One
 * requestAnimationFrame loop at ~20 fps (a few dozen fillText calls per frame), started only
 * while the scene is active and on screen, stopped when the tab is hidden. Decorative only.
 */

const HEX = '0123456789ABCDEF';
const RED = '#FF4438';
const RED_HEAD = '#FFB4AE';
const GREEN = '#3BE38A';
const GREEN_HEAD = '#C9F7DE';
const BG = 'rgba(5, 6, 8, 0.2)';
const FRAME_MS = 50;
/** One cycle: the bar fills for FILL_MS, then holds green for HOLD_MS. */
const FILL_MS = 11_000;
const HOLD_MS = 3_200;
const LOG = [
  'writing bootloader',
  'writing radio',
  'rebooting into bootloader',
  'writing system images',
  'checking images',
  'done',
] as const;

export interface RainUi {
  screen: HTMLElement;
  fill: HTMLElement | null;
  pct: HTMLElement | null;
  log: HTMLElement | null;
}

export class Rain {
  private ctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private last = 0;
  private t0 = 0;
  private elapsed = 0;
  private drops: number[] = [];
  private fs = 11;
  private w = 0;
  private h = 0;
  private lastLog = -1;

  constructor(
    private canvas: HTMLCanvasElement,
    private ui: RainUi,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false });
  }

  get running() {
    return this.raf !== 0;
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, Math.round(r.width));
    this.h = Math.max(1, Math.round(r.height));
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fs = Math.max(8, Math.round(this.w / 44));
    const cols = Math.ceil(this.w / (this.fs * 1.5));
    this.drops = Array.from({ length: cols }, () => Math.floor((Math.random() * this.h) / this.fs));
    if (this.ctx) {
      this.ctx.fillStyle = '#050608';
      this.ctx.fillRect(0, 0, this.w, this.h);
      this.ctx.font = `${this.fs}px "JetBrains Mono", ui-monospace, monospace`;
      this.ctx.textBaseline = 'top';
    }
  }

  start() {
    if (this.raf || !this.ctx) return;
    this.resize();
    this.ui.screen.classList.add('is-raining');
    this.t0 = performance.now() - this.elapsed;
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (now - this.last < FRAME_MS) return;
      this.last = now;
      this.elapsed = now - this.t0;
      this.frame(this.elapsed);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** Back to the start of the cycle (a new visit to the scene replays it from 0 %). */
  reset() {
    this.elapsed = 0;
    this.t0 = performance.now();
  }

  private frame(ms: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const cycle = ms % (FILL_MS + HOLD_MS);
    const p = Math.min(1, cycle / FILL_MS);
    const done = p >= 1;
    this.progress(p, done);

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.w, this.h);
    const step = this.fs * 1.5;
    for (let i = 0; i < this.drops.length; i++) {
      const y = this.drops[i]! * this.fs;
      const a = HEX[(Math.random() * 16) | 0]!;
      const b = HEX[(Math.random() * 16) | 0]!;
      ctx.fillStyle = done ? GREEN_HEAD : RED_HEAD;
      ctx.fillText(a + b, i * step, y);
      if (y > 0) {
        ctx.fillStyle = done ? GREEN : RED;
        ctx.fillText(HEX[(Math.random() * 16) | 0]! + b, i * step, y - this.fs);
      }
      if (y > this.h && Math.random() > 0.96) this.drops[i] = 0;
      else this.drops[i]! += 1;
    }
  }

  private progress(p: number, done: boolean) {
    const { fill, pct, log, screen } = this.ui;
    if (fill) fill.style.transform = `scaleX(${p.toFixed(3)})`;
    if (pct) pct.textContent = `${Math.round(p * 100)}%`;
    const li = done ? LOG.length - 1 : Math.min(LOG.length - 2, Math.floor(p * (LOG.length - 1)));
    if (log && li !== this.lastLog) {
      log.textContent = LOG[li]!;
      this.lastLog = li;
    }
    screen.classList.toggle('is-done', done);
  }
}
