/**
 * Wallpaper gallery (ghostbee.io/wallpapers): series filter + <dialog> viewer. The page works
 * without this script (plain grid, image links, download links, anchor nav). Same origin only,
 * no storage. Pure helpers are exported for tests (test/wallpapers.test.ts).
 */
import type { ClientWallpaper } from './data';

type Item = ClientWallpaper & { alt: string };

export const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(vars[k] ?? ''));

/** Items shown for a family filter ('' = all). */
export const filtered = (items: readonly Item[], family: string) =>
  family ? items.filter((i) => i.family === family) : [...items];

/** Neighbour index with wrap-around. */
export const step = (i: number, d: number, n: number) => (((i + d) % n) + n) % n;

/** Family from a location hash (`#wp-rain` → `rain`), or '' when it names none. */
export const familyFromHash = (hash: string, families: readonly string[]) => {
  const f = /^#wp-([a-z]+)$/.exec(hash)?.[1] ?? '';
  return families.includes(f) ? f : '';
};

function init(root: HTMLElement) {
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
  const intl = root.dataset.intl ?? 'en';
  const S = JSON.parse(root.dataset.strings ?? '{}') as Record<string, string> & {
    names: Record<string, string>;
  };
  const items = JSON.parse(root.dataset.items ?? '[]') as Item[];
  const families = [...new Set(items.map((i) => i.family))];
  const rtl = document.documentElement.dir === 'rtl';
  const kb = new Intl.NumberFormat(intl, {
    style: 'unit',
    unit: 'kilobyte',
    unitDisplay: 'short',
    maximumFractionDigits: 0,
  });
  const mb = new Intl.NumberFormat(intl, {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  });
  const size = (b: number) =>
    `⁨${b < 1000 * 1024 ? kb.format(b / 1024) : mb.format(b / 1024 / 1024)}⁩`;

  /* ---- filter ------------------------------------------------------------------------------ */

  let family = '';
  const links = $$<HTMLAnchorElement>('[data-wp-f]');
  const shown = $('[data-wp-shown]');
  const applyFilter = (f: string, focus = false) => {
    family = f;
    for (const sec of $$('[data-wp-fam]')) sec.hidden = !!f && sec.dataset.wpFam !== f;
    for (const a of links) {
      if ((a.dataset.wpF ?? '') === f) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
    if (shown) {
      shown.hidden = false;
      shown.textContent = fill(S.shown ?? '', {
        n: new Intl.NumberFormat(intl).format(filtered(items, f).length),
      });
    }
    if (focus) $(`#wp-${f || 'all'}`)?.scrollIntoView({ block: 'start' });
  };
  for (const a of links)
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const f = a.dataset.wpF ?? '';
      applyFilter(f);
      history.replaceState(null, '', f ? `#wp-${f}` : location.pathname + location.search);
    });
  applyFilter(familyFromHash(location.hash, families));

  /* ---- viewer ------------------------------------------------------------------------------ */

  const dlg = $<HTMLDialogElement>('[data-wp-view]');
  const img = $<HTMLImageElement>('[data-wp-img]');
  const phone = $('[data-wp-phone]');
  const clockBox = $<HTMLInputElement>('[data-wp-clock]');
  const timeEl = $('[data-wp-time]');
  const dateEl = $('[data-wp-date]');
  const dlPhone = $<HTMLAnchorElement>('[data-wp-dl="phone"]');
  const dlTablet = $<HTMLAnchorElement>('[data-wp-dl="tablet"]');
  const noTablet = $('[data-wp-notablet]');
  const zip = $<HTMLAnchorElement>('[data-wp-zip]');
  const zipLabel = new Map(
    $$<HTMLAnchorElement>('.wp-fam__head .wp-zip').map((a) => [
      a.closest<HTMLElement>('[data-wp-fam]')?.dataset.wpFam ?? '',
      a,
    ]),
  );
  let at = 0;
  let list: Item[] = items;
  let lastCard: HTMLElement | null = null;
  let timer: number | undefined;
  const tick = () => {
    const now = new Date();
    if (timeEl)
      timeEl.textContent = new Intl.DateTimeFormat(intl, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(now);
    if (dateEl)
      dateEl.textContent = new Intl.DateTimeFormat(intl, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(now);
  };
  const show = (i: number) => {
    at = i;
    const it = list[i];
    if (!it || !img) return;
    img.src = `/wallpapers/phone/${it.id}.webp`;
    img.alt = it.alt;
    const set = (sel: string, v: string) => {
      const el = $(sel);
      if (el) el.textContent = v;
    };
    set('[data-wp-title]', it.id);
    set('[data-wp-series]', fill(S.series ?? '', { name: S.names[it.family] ?? it.family }));
    set('[data-wp-count]', fill(S.count ?? '', { n: i + 1, total: list.length }));
    set('[data-wp-meta="phone"]', fill(S.phoneMeta ?? '', { size: size(it.phoneBytes) }));
    if (dlPhone) {
      dlPhone.href = `/wallpapers/phone/${it.id}.webp`;
      dlPhone.download = `${it.id}.webp`;
    }
    if (dlTablet) {
      dlTablet.hidden = !it.tablet;
      if (it.tablet) {
        dlTablet.href = `/wallpapers/tablet/${it.id}-tablet.webp`;
        dlTablet.download = `${it.id}-tablet.webp`;
        set('[data-wp-meta="tablet"]', fill(S.tabletMeta ?? '', { size: size(it.tabletBytes) }));
      }
    }
    if (noTablet) noTablet.hidden = it.tablet;
    const src = zipLabel.get(it.family);
    if (zip && src) {
      zip.href = src.href;
      zip.download = src.getAttribute('download') ?? '';
      zip.textContent = src.textContent;
    }
  };
  const open = (id: string) => {
    if (!dlg) return false;
    list = filtered(items, family);
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    show(i);
    tick();
    timer = window.setInterval(tick, 20_000);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    return true;
  };
  for (const a of $$<HTMLAnchorElement>('[data-wp-open]'))
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      if (open(a.dataset.wpOpen ?? '')) {
        e.preventDefault();
        lastCard = a;
      }
    });
  dlg?.addEventListener('close', () => {
    window.clearInterval(timer);
    lastCard?.focus();
  });
  // a click on the backdrop closes the dialog
  dlg?.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  $('[data-wp-prev]')?.addEventListener('click', () => show(step(at, -1, list.length)));
  $('[data-wp-next]')?.addEventListener('click', () => show(step(at, 1, list.length)));
  dlg?.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest('input')) return;
    const fwd = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === fwd) show(step(at, 1, list.length));
    else if (e.key === back) show(step(at, -1, list.length));
    else return;
    e.preventDefault();
  });
  clockBox?.addEventListener('change', () =>
    phone?.classList.toggle('wp-phone--bare', !clockBox.checked),
  );
}

if (typeof document !== 'undefined') {
  const root = document.querySelector<HTMLElement>('[data-wp]');
  if (root) init(root);
}
