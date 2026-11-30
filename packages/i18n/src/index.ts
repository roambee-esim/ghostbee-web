import i18next, { type InitOptions, type i18n } from 'i18next';
import { withArticles } from './articles';
import { isolateLtrRuns } from './bidi';
import { formatData, formatDate, formatPrice, intlLocale } from './format';
import { ALL_LOCALES, DEFAULT_LOCALE, isLocale, type Locale, localeChain, localeDir, NAMESPACES, type Namespace } from './locales';
import { getResource } from './resources';
export * from './bidi';
export * from './locales';
export { registerNamespace } from './resources';

export interface CreateI18nOptions {
  /** Extra i18next options / plugins (e.g. initReactI18next via `@ghostbee/i18n/react`). */
  init?: Partial<InitOptions>;
  plugins?: unknown[];
  /** Report keys missing in the active locale (dev). */
  onMissingKey?: (locale: string, ns: string, key: string) => void;
}

/** Keeps Latin data amounts ("5 GB") whole inside RTL translations (see bidi.ts). */
const rtlIsolate = {
  type: 'postProcessor',
  name: 'rtlIsolate',
  process(
    value: unknown,
    _key: unknown,
    opts: { lng?: string } | undefined,
    translator: { language?: string },
  ) {
    const lng = opts?.lng ?? translator?.language ?? DEFAULT_LOCALE;
    return typeof value === 'string' && localeDir(lng) === 'rtl' ? isolateLtrRuns(value) : value;
  },
} as const;

/** "für Türkei" → "für die Türkei" in de / nl / it (see articles.ts). */
const countryArticles = {
  type: 'postProcessor',
  name: 'countryArticles',
  process(
    value: unknown,
    _key: unknown,
    opts: { lng?: string } | undefined,
    translator: { language?: string },
  ) {
    const lng = opts?.lng ?? translator?.language ?? DEFAULT_LOCALE;
    return typeof value === 'string' ? withArticles(value, lng) : value;
  },
} as const;

/**
 * Create an isolated, synchronously-initialised i18next instance over the translations registered
 * in this context (EN always; others via `loadLocale` from `@ghostbee/i18n/load` or
 * `registerNamespace` with `@ghostbee/i18n/static/<ns>`).
 *
 *   registerNamespace('web', web); // build time
 *   const i18n = createI18n('de', ['common', 'web']);
 *   i18n.t('nav.pricing')                       // "Preise"
 *   i18n.t('web:hero.titleA')
 *   i18n.t('plan.from', { price: 12, formatParams: { price: { currency: 'EUR' } } })
 *
 * Custom interpolation formatters: `{{value, price}}`, `{{value, data}}`, `{{value, date}}`.
 */
export function createI18n(
  locale: Locale | string = DEFAULT_LOCALE,
  ns: Namespace | readonly Namespace[] = NAMESPACES,
  options: CreateI18nOptions = {},
): i18n {
  const lng: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const namespaces = (typeof ns === 'string' ? [ns] : [...ns]) as Namespace[];
  if (!namespaces.includes('common')) namespaces.unshift('common');

  const instance = i18next.createInstance();
  for (const p of options.plugins ?? []) instance.use(p as never);
  instance.use(rtlIsolate as never);
  instance.use(countryArticles as never);

  // Only what is registered in this context: EN plus locales loaded so far (`loadLocale`,
  // `registerNamespace`). Missing bundles fall back to EN; `loadLocale(l, ns, instance)` adds them.
  const res: Record<string, Record<string, unknown>> = {};
  for (const l of ALL_LOCALES) {
    const entries = namespaces.flatMap((n) => {
      const r = getResource(l, n);
      return r ? [[n, r] as const] : [];
    });
    if (entries.length) res[l] = Object.fromEntries(entries);
  }

  // Variants fall back to their parent, then EN (es-419 → es → en); everything else to EN.
  const fallbackLng: Record<string, string[]> = { default: [DEFAULT_LOCALE] };
  for (const l of ALL_LOCALES) {
    const chain = localeChain(l);
    if (chain.length > 1) fallbackLng[l] = [...chain.slice(1), DEFAULT_LOCALE];
  }

  void instance.init({
    lng,
    fallbackLng,
    supportedLngs: ALL_LOCALES,
    // Registry codes are lowercase (`zh-hant`): without this i18next rewrites them to `zh-Hant`,
    // which is not a supported language, and silently falls back to `zh` (Simplified).
    lowerCaseLng: true,
    // Never fall back through the language-only code (`zh-hant` → `zh`): a missing key in
    // Traditional Chinese must show English, not Simplified Chinese. Variants list their parent
    // explicitly in `fallbackLng` instead.
    load: 'currentOnly',
    ns: namespaces,
    defaultNS: namespaces.includes('common') ? 'common' : namespaces[0],
    fallbackNS: 'common',
    resources: res,
    initAsync: false,
    returnNull: false,
    interpolation: { escapeValue: false },
    postProcess: [countryArticles.name, rtlIsolate.name],
    saveMissing: Boolean(options.onMissingKey),
    missingKeyHandler: options.onMissingKey
      ? (lngs, n, key) => options.onMissingKey?.(lngs.join(','), n, key)
      : undefined,
    ...options.init,
  } as InitOptions);

  const fmt = instance.services.formatter;
  fmt?.add('price', (value, lng2, opts) =>
    formatPrice(Number(value), (opts?.currency as never) ?? 'EUR', lng2 ?? lng),
  );
  fmt?.add('data', (value, lng2) => formatData(Number(value), lng2 ?? lng));
  fmt?.add('date', (value, lng2, opts) =>
    formatDate(value as Date, lng2 ?? lng, (opts as Intl.DateTimeFormatOptions) ?? undefined),
  );

  return instance;
}

export { intlLocale };
