/**
 * i18n for ghostbee.io: the `ghost` namespace of @ghostbee/i18n, built for GHOST_LOCALES only
 * (owner 2026-11-29: en, zh, hi, es, ar, fr, bn, pt, de, ru; `NAMESPACE_LOCALES` in
 * packages/i18n/src/locales.ts). EN is the source and lives at `/`, every other locale at
 * `/<code>/…`. Build time only: no client script imports this module.
 */
import {
  createI18n,
  GHOST_LOCALES,
  hreflangsOf,
  intlLocale,
  LOCALES,
  type Locale,
  localeDir,
  registerNamespace,
} from '@ghostbee/i18n';
import { ghost } from '@ghostbee/i18n/static/ghost';
import type { i18n as I18n, TFunction } from 'i18next';

registerNamespace('ghost', ghost);

export type GhostLocale = (typeof GHOST_LOCALES)[number];
export const LOCALES_BUILT: readonly GhostLocale[] = GHOST_LOCALES;
export const DEFAULT: GhostLocale = 'en';
export { intlLocale, localeDir };

const instances = new Map<GhostLocale, I18n>();
function instance(locale: GhostLocale): I18n {
  let i = instances.get(locale);
  if (!i) {
    i = createI18n(locale, ['ghost'], {
      // A key missing in every language (EN included) fails the build; the validator makes sure
      // each built locale has every EN key.
      onMissingKey: (_lng, ns, key) => {
        if (!i?.exists(key, { ns, lng: 'en' })) throw new Error(`ghost i18n: missing key ${key}`);
      },
    });
    instances.set(locale, i);
  }
  return i;
}

export interface Tr {
  locale: GhostLocale;
  t: TFunction<'ghost'>;
  /** A list (array) value; `[]` when the key is absent. */
  list: <T = string>(key: string, vars?: Record<string, unknown>) => T[];
  /** True when the key exists (optional parts of a section). */
  has: (key: string) => boolean;
  /** Path in this locale: `/guide` → `/de/guide` (EN unprefixed). */
  href: (path: string) => string;
  dir: 'ltr' | 'rtl';
  intl: string;
}

export function tr(locale: GhostLocale): Tr {
  const i = instance(locale);
  const t = i.getFixedT(locale, 'ghost') as TFunction<'ghost'>;
  return {
    locale,
    t,
    list: <T>(key: string, vars: Record<string, unknown> = {}) => {
      if (!i.exists(key, { ns: 'ghost' })) return [];
      const v = t(key, { ...vars, returnObjects: true } as never) as unknown;
      return Array.isArray(v) ? (v as T[]) : [];
    },
    has: (key) => i.exists(key, { ns: 'ghost' }),
    href: (path) => localePath(locale, path),
    dir: localeDir(locale),
    intl: intlLocale(locale),
  };
}

export function localePath(locale: GhostLocale, path: string): string {
  const p = path === '/' ? '' : path;
  if (locale === DEFAULT) return p || '/';
  return `/${locale}${p}`;
}

/**
 * hreflang alternates for one page path (+ x-default → EN). `only` limits them to the locales that
 * have their own text (a library guide that falls back to EN elsewhere); EN always stays.
 */
export function alternates(
  path: string,
  only?: readonly GhostLocale[],
): { hreflang: string; href: string }[] {
  const keep = (l: GhostLocale) => !only || l === DEFAULT || only.includes(l);
  const out = LOCALES_BUILT.filter(keep).map((l) => ({
    hreflang: hreflangsOf(l as Locale)[0]!,
    href: localePath(l, path),
  }));
  out.push({ hreflang: 'x-default', href: localePath(DEFAULT, path) });
  return out;
}

/** Native name of a locale, for the language switcher. */
export const nativeName = (l: GhostLocale): string => LOCALES[l as Locale].nativeName;

/** `getStaticPaths` for `src/pages/[...lang]/…`: EN at the root, others under `/<code>`. */
export function localeParams(): {
  params: { lang: string | undefined };
  props: { locale: GhostLocale };
}[] {
  return LOCALES_BUILT.map((locale) => ({
    params: { lang: locale === DEFAULT ? undefined : locale },
    props: { locale },
  }));
}

/** The date the guide's facts were checked on grapheneos.org, in the page locale. */
export const CHECKED = new Date('2026-11-29T12:00:00Z');
export const longDate = (locale: GhostLocale, d: Date) =>
  new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'long', timeZone: 'UTC' }).format(d);
