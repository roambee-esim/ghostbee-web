/**
 * Progressive enhancement for the guide library on the hub (LibraryHub.astro): search plus
 * category and difficulty filters over the cards that are already in the page. Without JS the
 * library is plain lists with jump links, and this script does nothing.
 *
 * Privacy: the per-locale index (`/guide/index.json`, same origin) is fetched once, on the first
 * focus of the search box; queries are matched here and never sent anywhere (no request, no
 * `?q=` in the URL, Enter does nothing).
 */
import { type Entry, score, tokensOf } from '../lib/search';

function init(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('form.lib__search');
  const input = form?.querySelector<HTMLInputElement>('input[type="search"]');
  if (!form || !input) return;
  const status = form.querySelector<HTMLElement>('.lib__status');
  const none = form.querySelector<HTMLElement>('.lib__none');
  const catButtons = [...form.querySelectorAll<HTMLButtonElement>('button[data-cat]')];
  const levelButtons = [...form.querySelectorAll<HTMLButtonElement>('button[data-level]')];
  const sections = [...root.querySelectorAll<HTMLElement>('section.libcat')];
  const items = [...root.querySelectorAll<HTMLElement>('li[data-slug]')];
  const plural = new Intl.PluralRules(form.dataset.locale);
  const nf = new Intl.NumberFormat(form.dataset.locale);
  let templates: Record<string, string> = {};
  try {
    templates = JSON.parse(form.dataset.results ?? '{}');
  } catch {
    templates = {};
  }

  let index: Map<string, Entry> | null = null;
  let loading: Promise<void> | null = null;
  let cat = 'all';
  const levels = new Set<string>();

  const load = () => {
    loading ??= fetch(form.dataset.index ?? '', { credentials: 'omit' })
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Entry[]) => {
        index = new Map(list.map((e) => [e.slug, e]));
      })
      .catch(() => {
        index = new Map();
      })
      .then(apply);
    return loading;
  };

  function apply() {
    const tokens = index ? tokensOf(input?.value ?? '') : [];
    const filtering = cat !== 'all' || levels.size > 0 || tokens.length > 0;
    let shown = 0;
    for (const li of items) {
      const e = index?.get(li.dataset.slug ?? '');
      const okCat = cat === 'all' || li.dataset.cat === cat;
      const okLevel = !levels.size || levels.has(li.dataset.level ?? '');
      const okText = !tokens.length || (e ? score(e, tokens) > 0 : false);
      const show = okCat && okLevel && okText;
      li.hidden = !show;
      if (show) shown++;
    }
    for (const s of sections) {
      const own = items.filter((li) => s.contains(li));
      // While filtering, a category with no matching card (or none yet) is hidden.
      s.hidden = filtering && !own.some((li) => !li.hidden);
    }
    if (status) {
      const tpl = templates[plural.select(shown)] ?? templates.other ?? '';
      status.textContent = filtering ? tpl.replace('{n}', nf.format(shown)) : '';
    }
    if (none) none.hidden = !filtering || shown > 0;
  }

  const press = (b: HTMLButtonElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
  for (const b of catButtons) {
    b.addEventListener('click', () => {
      cat = b.dataset.cat ?? 'all';
      for (const x of catButtons) press(x, x === b);
      apply();
    });
  }
  for (const b of levelButtons) {
    b.addEventListener('click', () => {
      const l = b.dataset.level ?? '';
      if (levels.has(l)) levels.delete(l);
      else levels.add(l);
      press(b, levels.has(l));
      apply();
    });
  }
  form.querySelector('[data-clear]')?.addEventListener('click', () => {
    input.value = '';
    cat = 'all';
    levels.clear();
    for (const x of catButtons) press(x, x.dataset.cat === 'all');
    for (const x of levelButtons) press(x, false);
    apply();
    input.focus();
  });
  form.addEventListener('submit', (ev) => ev.preventDefault());
  input.addEventListener('focus', () => void load(), { once: true });
  input.addEventListener('input', () => {
    if (index) apply();
    else void load();
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      input.value = '';
      apply();
    }
  });

  form.hidden = false;
  root.dataset.js = 'on';
}

for (const root of document.querySelectorAll<HTMLElement>('[data-lib]')) init(root);
