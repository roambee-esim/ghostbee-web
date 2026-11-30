/**
 * Per-page social cards (og:image / twitter:image). Build time only.
 *
 * Base.astro calls `ogCard()` for every page: it returns the card's URL and alt text and
 * registers the card (title in the page's language, kicker, locale, direction) in a process-wide
 * registry. Once Astro has written the pages, the integration in astro.config.mjs renders every
 * registered card with scripts/og.mjs into `dist/og/<locale>/<page>.jpg` (cached by input hash).
 * A page that shows the English fallback text (EN-fallback library guide) reuses the EN card.
 */

import type { GhostLocale, Tr } from './i18n';
import type { Crumb } from './seo';
import { SITE_URL } from './site';

export const OG_W = 1200;
export const OG_H = 630;
export const OG_TYPE = 'image/jpeg';

export interface OgCardSpec {
  locale: GhostLocale;
  dir: 'ltr' | 'rtl';
  title: string;
  kicker: string;
  /** Output path inside dist: `og/<locale>/<page>.jpg`. */
  file: string;
}

const g = globalThis as { __ghostOgCards?: Map<string, OgCardSpec> };
/** Every card registered by the pages of this build, by output file. */
g.__ghostOgCards ??= new Map();
export const OG_CARDS: Map<string, OgCardSpec> = g.__ghostOgCards;

/** `og/<locale>/<page>.jpg` for a page path (`/` → `home`). */
export const ogFile = (locale: GhostLocale, path: string) =>
  `og/${locale}/${path === '/' ? 'home' : path.replace(/^\/+/, '')}.jpg`;

/** The page title without the trailing site name ("… | GhostBee"): the card shows the brand. */
export function cardTitle(title: string, site: string): string {
  const esc = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return title.replace(new RegExp(`\\s*[|·–—-]\\s*${esc}\\s*$`), '').trim() || title;
}

/**
 * The kicker above the title: the breadcrumb trail above the page ("Guide · eSIM"), the page's
 * own crumb when it is a top-level page, else the tagline.
 */
export function cardKicker(tr: Tr, crumbs: Crumb[] | undefined, title: string): string {
  const c = crumbs ?? [];
  if (c.length > 1)
    return c
      .slice(0, -1)
      .map((x) => x.name)
      .join(' · ');
  if (c.length === 1 && c[0]!.name !== title) return c[0]!.name;
  return tr.t('site.tagline');
}

export interface OgImage {
  url: string;
  alt: string;
  width: number;
  height: number;
  type: string;
}

/**
 * The card of one page. `fallback`: the page shows the English text (its card is the EN one,
 * registered by the EN page).
 */
export function ogCard(
  tr: Tr,
  page: { path: string; title: string; kicker: string; fallback?: boolean },
): OgImage {
  const locale = page.fallback ? ('en' as GhostLocale) : tr.locale;
  const file = ogFile(locale, page.path);
  if (!page.fallback)
    OG_CARDS.set(file, {
      locale,
      dir: tr.dir,
      title: page.title,
      kicker: page.kicker,
      file,
    });
  return {
    url: `${SITE_URL}/${file}`,
    alt: `${page.title} · ${page.kicker} · ${tr.t('site.name')}`,
    width: OG_W,
    height: OG_H,
    type: OG_TYPE,
  };
}
