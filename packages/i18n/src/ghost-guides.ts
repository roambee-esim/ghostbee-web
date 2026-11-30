/**
 * `ghostGuides`: the ghostbee.io guide library, a split namespace (`SPLIT_NAMESPACES` in
 * locales.ts). Each guide is its own file per locale, `locales/<locale>/ghostGuides/<slug>.json`,
 * plus shared files whose name starts with `_` (`_ui.json`: the library's labels). Writers and
 * translators each touch only their own files, and nothing is generated: the files are picked
 * up here with Vite's `import.meta.glob`, so this module is for Vite builds (Astro, Vitest) only.
 * Format and rules: locales/en/ghostGuides/README.md.
 *
 *   import { ghostGuideFiles, ghostGuidesUi } from '@ghostbee/i18n/ghost-guides';
 *   ghostGuideFiles.en?.['how-esim-works']   // the EN guide file (with `meta`)
 *   ghostGuidesUi.de                          // `_ui.json` for de, for registerNamespace()
 */
import type { Locale } from './locales';

type Glob = {
  glob<T>(pattern: string, options: { eager: true; import: 'default' }): Record<string, T>;
};

// The cast is stripped before Vite's glob transform runs, which needs a literal `import.meta.glob`.
const files = (import.meta as unknown as Glob).glob<Record<string, unknown>>(
  '../locales/*/ghostGuides/*.json',
  { eager: true, import: 'default' },
);

/** `{ <locale>: { <file name without .json>: content } }`, shared `_` files included. */
export const ghostGuideFiles: Partial<Record<Locale, Record<string, Record<string, unknown>>>> = {};
/** `_ui.json` per locale (the `ghostGuides` i18next namespace). */
export const ghostGuidesUi: Partial<Record<Locale, Record<string, unknown>>> = {};

for (const [path, data] of Object.entries(files)) {
  const m = /\/locales\/([^/]+)\/ghostGuides\/([^/]+)\.json$/.exec(path);
  if (!m) continue;
  const locale = m[1] as Locale;
  const name = m[2] as string;
  const bucket = ghostGuideFiles[locale] ?? {};
  bucket[name] = data;
  ghostGuideFiles[locale] = bucket;
  if (name === '_ui') ghostGuidesUi[locale] = data;
}
