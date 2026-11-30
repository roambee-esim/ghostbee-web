/** Currencies a Ghost price can be shown in (the API charges EUR). */
export type CurrencyCode = 'EUR' | 'USD' | 'GBP' | 'CHF';

export interface MoneyFormatOptions {
  /** BCP-47 locale for grouping/decimal separators. Default `en`. */
  locale?: string;
  /** Force fraction digits (default 2). */
  digits?: number;
  /** Drop `.00` for whole amounts ("from €5"). */
  trimZeros?: boolean;
  /** Kept for compatibility: amounts are always taken as already in `currency`. */
  converted?: boolean;
}

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(locale: string, currency: CurrencyCode, digits: number): Intl.NumberFormat {
  const key = `${locale}|${currency}|${digits}`;
  let f = nfCache.get(key);
  if (!f) {
    const base = {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    } as const;
    try {
      f = new Intl.NumberFormat(locale, { ...base, currencyDisplay: 'narrowSymbol' });
    } catch {
      // Engines without `narrowSymbol` (older Hermes / JSC) throw a RangeError.
      f = new Intl.NumberFormat(locale, { ...base, currencyDisplay: 'symbol' });
    }
    nfCache.set(key, f);
  }
  return f;
}

/**
 * Formats an amount in `currency` via Intl ("€12.00", "12,00 €"). No conversion: the Ghost API
 * sends EUR amounts. Hermes may print "US$": USD is normalised to "$".
 */
export function formatMoney(
  amount: number,
  currency: CurrencyCode = 'EUR',
  opts: MoneyFormatOptions = {},
): string {
  let digits = opts.digits ?? 2;
  if (opts.trimZeros && Number.isInteger(amount)) digits = 0;
  const s = nf(opts.locale ?? 'en', currency, digits).format(amount);
  return currency === 'USD' ? s.replace(/US\$|USD\s?/, '$') : s;
}
