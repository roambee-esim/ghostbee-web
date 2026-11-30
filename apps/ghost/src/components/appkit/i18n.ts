/**
 * Build-time i18n for the App Kit: the `ghostApps` namespace of @ghostbee/i18n (10 locales, same
 * list as `ghost`, `NAMESPACE_LOCALES.ghostApps`). A key missing in EN fails the build; a key
 * missing in a locale falls back to EN (the validator keeps every locale complete).
 * Client strings are handed to the browser as one JSON data attribute (`clientStrings`).
 */
import { createI18n, registerNamespace } from '@ghostbee/i18n';
import { ghostApps } from '@ghostbee/i18n/static/ghostApps';
import type { i18n as I18n, TFunction } from 'i18next';
import type { GhostLocale } from '../../lib/i18n';

registerNamespace('ghostApps', ghostApps);

const instances = new Map<GhostLocale, I18n>();
function instance(locale: GhostLocale): I18n {
  let i = instances.get(locale);
  if (!i) {
    i = createI18n(locale, ['ghostApps'], {
      onMissingKey: (_lng, ns, key) => {
        if (!i?.exists(key, { ns, lng: 'en' }))
          throw new Error(`ghostApps i18n: missing key ${key}`);
      },
    });
    instances.set(locale, i);
  }
  return i;
}

export interface AppsTr {
  t: TFunction<'ghostApps'>;
  has: (key: string) => boolean;
  list: <T = string>(key: string, vars?: Record<string, unknown>) => T[];
  /** The raw subtree (EN filled in) for client strings. */
  tree: (key: string) => Record<string, unknown>;
  /** True when `key` exists in this locale itself (not only through the EN fallback). */
  own: (key: string) => boolean;
}

export function appsTr(locale: GhostLocale): AppsTr {
  const i = instance(locale);
  const t = i.getFixedT(locale, 'ghostApps') as TFunction<'ghostApps'>;
  const get = (key: string, lng: string) =>
    i.getResource(lng, 'ghostApps', key) as Record<string, unknown> | undefined;
  const merge = (en: unknown, loc: unknown): unknown => {
    if (en && typeof en === 'object' && !Array.isArray(en)) {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(en))
        o[k] = merge(v, (loc as Record<string, unknown> | undefined)?.[k]);
      return o;
    }
    return loc ?? en;
  };
  return {
    t,
    has: (key) => i.exists(key, { ns: 'ghostApps' }),
    list: <T>(key: string, vars: Record<string, unknown> = {}) => {
      if (!i.exists(key, { ns: 'ghostApps' })) return [];
      const v = t(key, { ...vars, returnObjects: true } as never) as unknown;
      return Array.isArray(v) ? (v as T[]) : [];
    },
    tree: (key) => merge(get(key, 'en'), get(key, locale)) as Record<string, unknown>,
    own: (key) => i.getResource(locale, 'ghostApps', key) !== undefined,
  };
}
