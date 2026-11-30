import type { Locale, Namespace } from './locales';

/** A translation value: a string, a nested object or a list (e.g. FAQ items, steps). */
export type JsonValue = string | JsonValue[] | { [k: string]: JsonValue };
export type Json = { [k: string]: JsonValue };

/** Translations known to this JS context (filled by `registerNamespace` / `registerResource`). */
const store: Partial<Record<Locale, Partial<Record<Namespace, Json>>>> = {};

export function getResource(locale: Locale, ns: Namespace): Json | undefined {
  return store[locale]?.[ns];
}

export function registerResource(locale: Locale, ns: Namespace, data: unknown): void {
  if (!data || typeof data !== 'object') return;
  const bucket = store[locale] ?? {};
  bucket[ns] = data as Json;
  store[locale] = bucket;
}

/** Register a static `{ en, de, … }` map for one namespace (see `@ghostbee/i18n/static/<ns>`). */
export function registerNamespace(
  ns: Namespace,
  map: Partial<Record<Locale, Record<string, unknown>>>,
): void {
  for (const [l, data] of Object.entries(map)) registerResource(l as Locale, ns, data);
}
