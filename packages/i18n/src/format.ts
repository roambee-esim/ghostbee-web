import { type CurrencyCode, formatMoney, type MoneyFormatOptions } from '@ghostbee/catalog';
import { isolateLtrRuns } from './bidi';
import { DEFAULT_LOCALE, isLocale, LOCALES, type Locale, type LocaleMeta, localeDir } from './locales';

/**
 * Intl locale for a Roambee locale (or pass any BCP-47 tag through). Locales with a `numbering`
 * override get a `-u-nu-` extension: Persian prints Latin digits ("5 GB", "€12.00"), like Arabic,
 * whose CLDR default already is Latin.
 */
export const intlLocale = (locale: Locale | string = DEFAULT_LOCALE): string => {
  if (!isLocale(locale)) return locale;
  const m: LocaleMeta = LOCALES[locale];
  return m.numbering ? `${m.intl}-u-nu-${m.numbering}` : m.intl;
};

/**
 * Price in the user's currency, localised separators. Amount is EUR unless `converted`.
 * Render with tabular numerals.
 *   formatPrice(12, 'EUR', 'en') → "€12.00"   formatPrice(12, 'EUR', 'de') → "12,00 €"
 */
export function formatPrice(
  eur: number,
  currency: CurrencyCode = 'EUR',
  locale: Locale | string = DEFAULT_LOCALE,
  opts: Omit<MoneyFormatOptions, 'locale'> = {},
): string {
  return formatMoney(eur, currency, { ...opts, locale: intlLocale(locale) });
}

/**
 * Data amount in GB (input) → "5 GB", "3.2 GB", "500 MB". Values below 1 GB render in MB.
 * Uses decimal units (1 GB = 1000 MB), as carriers do.
 */
export function formatData(gb: number, locale: Locale | string = DEFAULT_LOCALE): string {
  const loc = intlLocale(locale);
  const out =
    gb > 0 && gb < 1
      ? new Intl.NumberFormat(loc, {
          style: 'unit',
          unit: 'megabyte',
          unitDisplay: 'short',
          maximumFractionDigits: 0,
        }).format(gb * 1000)
      : new Intl.NumberFormat(loc, {
          style: 'unit',
          unit: 'gigabyte',
          unitDisplay: 'short',
          maximumFractionDigits: 1,
        }).format(gb);
  // "5 GB" inside RTL (ar, ur, fa, he) text would be split by the bidi algorithm (see bidi.ts).
  return localeDir(locale) === 'rtl' ? isolateLtrRuns(out) : out;
}

/** Date in the user's locale. Default: "12 Nov" style (day + short month). */
export function formatDate(
  date: Date | string | number,
  locale: Locale | string = DEFAULT_LOCALE,
  opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' },
): string {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat(intlLocale(locale), opts).format(d);
}
