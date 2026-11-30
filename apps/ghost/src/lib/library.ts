/**
 * The guide library (docs/plans/ghost-guides.md): the 49 planned guides of src/data/guides.ts
 * joined with their content files in `@ghostbee/i18n` (`locales/<l>/ghostGuides/<slug>.json`,
 * format in locales/en/ghostGuides/README.md). Build time only; pure functions, tested in
 * test/library.test.ts.
 *
 * Status comes from the EN file: none → planned (hidden), `meta.status` draft → built only with
 * GHOST_DRAFTS=1, published → built. A guide is built in every site locale: a locale whose file has
 * `meta.status: "translated"` gets its own text, every other locale shows the EN text with an
 * "(English)" badge, so no link (hub, language switcher, hreflang) ever ends in a 404.
 */
import { createI18n, isolateLtrRuns, registerNamespace } from '@ghostbee/i18n';
import { ghostGuideFiles, ghostGuidesUi } from '@ghostbee/i18n/ghost-guides';
import type { i18n as I18n, TFunction } from 'i18next';
import {
  LIBRARY_CATEGORIES,
  type LibraryCategory,
  PLANNED_GUIDES,
  type PlannedGuide,
} from '../data/guides';
import { GUIDE } from './guide';
import { DEFAULT, type GhostLocale, LOCALES_BUILT, localePath } from './i18n';
import { SUPPORT_EMAIL } from './site';

export { LIBRARY_CATEGORIES, type LibraryCategory, PLANNED_GUIDES };

export const LEVELS = ['basic', 'intermediate', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];
export type GuideStatus = 'planned' | 'draft' | 'published';

/** Inline rich text: plain text plus `<strong>`, `<em>`, `<code>`, `<kbd>`, `<a href>`. */
export type Rich = string;
export type Block =
  | { type: 'p'; text: Rich; src?: string[] }
  | { type: 'h3'; text: Rich }
  | { type: 'steps' | 'list'; items: Rich[]; src?: string[] }
  | { type: 'note' | 'warn' | 'tip'; text: Rich; src?: string[] }
  | { type: 'code'; code: string; label?: string; command?: boolean }
  | { type: 'shot'; shot: string; kind?: 'screen' | 'photo' | 'diagram'; caption: string }
  | { type: 'table'; head: Rich[]; rows: Rich[][]; src?: string[] };
export interface Section {
  /** Stable anchor (`#sec-<id>`), never translated. */
  id: string;
  h2: string;
  blocks: Block[];
}
export interface Source {
  id: string;
  title: string;
  url: string;
}
export interface GuideText {
  title: string;
  summary: string;
  /** Search-result title (without " | GhostBee") when the page title alone is too short. */
  metaTitle?: string;
  /** Meta description (~140–160 characters) when the summary is too short for one. */
  metaDescription?: string;
  lede: string;
  /** Comma-separated search synonyms (not shown). */
  keywords: string;
  sections: Section[];
  sources: Source[];
}
export interface EnMeta {
  status: 'draft' | 'published';
  level: Level;
  /** ISO date of the last full fact check against the sources. */
  factsChecked: string;
  /** GrapheneOS build number the menu paths were checked on, when a Pixel check was done. */
  grapheneosBuild?: string;
  /** Library slugs or path step slugs (`setup`, `esim`…). Planned guides are allowed (hidden). */
  related: string[];
}
export interface EnGuideFile extends GuideText {
  meta: EnMeta;
}
export interface TrGuideFile extends GuideText {
  meta: { status: 'translated' | 'draft'; basedOn: string };
}

export interface LibraryGuide extends PlannedGuide {
  /** Position within its category, from 1. */
  order: number;
  status: GuideStatus;
  en?: EnGuideFile;
  /** Locales with a `translated` file (EN included when the guide has content). */
  translated: GhostLocale[];
}

const files = ghostGuideFiles as Partial<Record<GhostLocale, Record<string, unknown>>>;

/** Drafts are built (and listed, with a "Draft" banner) only with GHOST_DRAFTS=1 (writers' preview). */
export const SHOW_DRAFTS = process.env.GHOST_DRAFTS === '1';

export function libraryGuides(): LibraryGuide[] {
  const order = new Map<LibraryCategory, number>();
  return PLANNED_GUIDES.map((p) => {
    const n = (order.get(p.cat) ?? 0) + 1;
    order.set(p.cat, n);
    const en = files.en?.[p.slug] as EnGuideFile | undefined;
    const status: GuideStatus = en ? en.meta.status : 'planned';
    const translated = en
      ? LOCALES_BUILT.filter(
          (l) =>
            l === DEFAULT ||
            (files[l]?.[p.slug] as TrGuideFile | undefined)?.meta?.status === 'translated',
        )
      : [];
    return { ...p, order: n, status, en, translated };
  });
}

export const LIBRARY: readonly LibraryGuide[] = libraryGuides();

export const isBuilt = (g: LibraryGuide, drafts = SHOW_DRAFTS) =>
  g.status === 'published' || (drafts && g.status === 'draft');
export const builtGuides = (drafts = SHOW_DRAFTS) => LIBRARY.filter((g) => isBuilt(g, drafts));
export const guideBySlug = (slug: string) => LIBRARY.find((g) => g.slug === slug);

/** Slugs of the 8-step path (`/guide/<slug>`), which `related` may point at too. */
export const PATH_SLUGS = GUIDE.map((s) => s.path.replace('/guide/', ''));
export const pathStepBySlug = (slug: string) => GUIDE.find((s) => s.path === `/guide/${slug}`);

/** The text to show in a locale, and whether it is the EN fallback. */
export function guideText(
  g: LibraryGuide,
  locale: GhostLocale,
): { text: GuideText; fallback: boolean } {
  if (!g.en) throw new Error(`ghost library: ${g.slug} has no content`);
  if (locale !== DEFAULT && g.translated.includes(locale)) {
    return { text: files[locale]?.[g.slug] as TrGuideFile, fallback: false };
  }
  return { text: g.en, fallback: locale !== DEFAULT };
}

/**
 * Indexing of one guide page: a locale that shows the EN fallback is `noindex` (left out of the
 * sitemap) and every page lists only the locales with their own text as hreflang alternates.
 */
export function guideIndexing(
  g: LibraryGuide,
  locale: GhostLocale,
): { noindex: boolean; hreflangLocales: GhostLocale[] } {
  return { noindex: guideText(g, locale).fallback, hreflangLocales: [...g.translated] };
}

/** `getStaticPaths` for `src/pages/[...lang]/guide/[slug].astro`: built guides × site locales. */
export function libraryPaths(drafts = SHOW_DRAFTS) {
  return builtGuides(drafts).flatMap((g) =>
    LOCALES_BUILT.map((locale) => ({
      params: { lang: locale === DEFAULT ? undefined : locale, slug: g.slug },
      props: { locale, slug: g.slug },
    })),
  );
}

/* ---- text -------------------------------------------------------------------------------------- */

/** Whether `/guide/<slug>[#…]` names a library guide that this build leaves out. */
export function unbuiltGuideLink(path: string, drafts = SHOW_DRAFTS): boolean {
  const slug = /^\/guide\/([\w-]+)(?:[#?]|$)/.exec(path)?.[1];
  const g = slug ? guideBySlug(slug) : undefined;
  return !!g && !isBuilt(g, drafts);
}

/** Values for `{{name}}` in guide text (GhostBee facts come from code, never typed in a guide). */
export const GUIDE_VARS: Record<string, string> = { supportEmail: SUPPORT_EMAIL };

export function fill(s: string, vars: Record<string, string> = GUIDE_VARS): string {
  return s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`ghost library: unknown placeholder {{${k}}}`);
    return v;
  });
}

/**
 * Catalog rich text → HTML for `set:html`: placeholders filled, internal links localised
 * (`/guide/esim` → `/de/guide/esim`), external links get `rel="noopener noreferrer"`, inline code is
 * LTR, and Latin data amounts stay whole in RTL text.
 */
export function rich(
  s: string,
  locale: GhostLocale,
  dir: 'ltr' | 'rtl' = 'ltr',
  drafts = SHOW_DRAFTS,
): string {
  let out = fill(s)
    // A link to a library guide that is not built (planned, or a draft in a public build) shows
    // as plain text until that guide is published: never a 404 link.
    .replace(/<a href="(\/[^"]*)">([\s\S]*?)<\/a>/g, (_, p: string, inner: string) =>
      unbuiltGuideLink(p, drafts) ? inner : `<a href="${localePath(locale, p)}">${inner}</a>`,
    )
    .replace(/<a href="(https:\/\/[^"]+)">/g, '<a href="$1" rel="noopener noreferrer">')
    .replace(/<code>/g, '<code dir="ltr" translate="no">');
  if (dir === 'rtl') out = isolateLtrRuns(out);
  return out;
}

export const plain = (s: string) =>
  fill(s)
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** All readable strings of a guide's body (for word counts and checks). */
export function guideStrings(t: GuideText): string[] {
  const out = [t.title, t.summary, t.lede];
  for (const s of t.sections) {
    out.push(s.h2);
    for (const b of s.blocks) {
      if ('text' in b) out.push(b.text);
      if ('items' in b) out.push(...b.items);
      if (b.type === 'shot') out.push(b.caption);
      if (b.type === 'code' && b.label) out.push(b.label);
      if (b.type === 'table') out.push(...b.head, ...b.rows.flat());
    }
  }
  return out;
}

/** Reading time from the EN word count at 220 words a minute, rounded up (plan §1.2). */
export function minutes(g: LibraryGuide): number {
  if (!g.en) return 0;
  const words = guideStrings(g.en).map(plain).join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

/* ---- navigation -------------------------------------------------------------------------------- */

/** Previous / next built guide in category order; the last of a category leads to the next one. */
export function neighbours(slug: string, drafts = SHOW_DRAFTS) {
  const list = builtGuides(drafts);
  const i = list.findIndex((g) => g.slug === slug);
  return { prev: i > 0 ? list[i - 1] : undefined, next: i >= 0 ? list[i + 1] : undefined };
}

export type RelatedLink =
  | { kind: 'library'; guide: LibraryGuide }
  | { kind: 'path'; key: (typeof GUIDE)[number]['key']; path: string };

/** `meta.related` resolved to links that exist in this build (planned guides are skipped). */
export function relatedOf(g: LibraryGuide, drafts = SHOW_DRAFTS): RelatedLink[] {
  const out: RelatedLink[] = [];
  for (const slug of g.en?.meta.related ?? []) {
    const step = pathStepBySlug(slug);
    if (step) {
      out.push({ kind: 'path', key: step.key, path: step.path });
      continue;
    }
    const other = guideBySlug(slug);
    if (other && isBuilt(other, drafts)) out.push({ kind: 'library', guide: other });
  }
  return out;
}

export const categoryGuides = (cat: LibraryCategory, drafts = SHOW_DRAFTS) =>
  builtGuides(drafts).filter((g) => g.cat === cat);

/** Built guides checked within the last 30 days of the build (hub "Updated" chip). */
export const recentlyChecked = (g: LibraryGuide, now: Date) =>
  !!g.en && now.getTime() - Date.parse(`${g.en.meta.factsChecked}T00:00:00Z`) < 30 * 864e5;

/* ---- search index ------------------------------------------------------------------------------ */

export interface SearchEntry {
  slug: string;
  cat: LibraryCategory;
  level: Level;
  minutes: number;
  title: string;
  summary: string;
  headings: string[];
  keywords: string[];
  /** Shown in English in this locale. */
  en?: true;
}

/** The per-locale search index (`/guide/index.json`, `/<lang>/guide/index.json`). */
export function searchIndex(locale: GhostLocale, drafts = SHOW_DRAFTS): SearchEntry[] {
  return builtGuides(drafts).map((g) => {
    const { text, fallback } = guideText(g, locale);
    const e: SearchEntry = {
      slug: g.slug,
      cat: g.cat,
      level: (g.en as EnGuideFile).meta.level,
      minutes: minutes(g),
      title: plain(text.title),
      summary: plain(text.summary),
      headings: text.sections.map((s) => plain(s.h2)),
      keywords: text.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    };
    if (fallback) e.en = true;
    return e;
  });
}

/* ---- checks (used by the tests) ---------------------------------------------------------------- */

/** Words the style guide (plan §5.2) never allows in EN guide text. */
export const BANNED: readonly RegExp[] = [
  /\banonym/i,
  /\buntraceable\b/i,
  /\binvisible\b/i,
  /\boff the grid\b/i,
  /\bghost mode\b/i,
  /\bNSA-proof\b/i,
  /\bmilitary-grade\b/i,
  /\bbulletproof\b/i,
  /\b100\s?% (private|secure|anonymous)\b/i,
  /\bunhackable\b/i,
  /\bunlimited\b/i,
  /\bbypass/i,
  /\bevade\b/i,
  /\bburner\b/i,
  /\bx GrapheneOS\b/i,
  /GrapheneOS ×/,
  /GrapheneOS[- ]approved/i,
  /recommended by GrapheneOS/i,
  /official GrapheneOS eSIM/i,
  /\bdelve/i,
  /\bseamless(?! updates)/i,
  /\brobust\b/i,
  /\bleverag/i,
  /\bempower/i,
  /\belevate/i,
  /game-changer/i,
  /in today's digital world/i,
  /it's important to note/i,
  /let's dive in/i,
  /unlock the power/i,
];

export const ALLOWED_TAGS =
  /^<\/?(?:strong|em|code|kbd|br)>$|^<a href="(?:https:\/\/|\/guide|mailto:)[^"]*">$|^<\/a>$/;

/* ---- library labels (`_ui.json`, the `ghostGuides` i18next namespace) ------------------------- */

registerNamespace('ghostGuides', ghostGuidesUi);
const uiInstances = new Map<GhostLocale, I18n>();

/** `t()` for the library labels: `ui(locale)('page.minutes', { count: 7 })`. */
export function ui(locale: GhostLocale): TFunction<'ghostGuides'> {
  let i = uiInstances.get(locale);
  if (!i) {
    i = createI18n(locale, ['ghostGuides'], {
      onMissingKey: (_lng, ns, key) => {
        if (!i?.exists(key, { ns, lng: 'en' })) throw new Error(`ghostGuides: missing key ${key}`);
      },
    });
    uiInstances.set(locale, i);
  }
  return i.getFixedT(locale, 'ghostGuides') as TFunction<'ghostGuides'>;
}
