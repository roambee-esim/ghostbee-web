/**
 * The released APK, if this build has one: src/data/release.json, written by
 * `node scripts/release.mjs prepare` when GHOSTBEE_APK_PATH is set (gitignored). Without it the
 * download page and the home card show "coming soon". Build time only.
 */
import type { Release } from '../../scripts/release.mjs';
import type { Tr } from './i18n';

export type { Release };

const found = import.meta.glob<{ default: Release }>('../data/release.json', { eager: true });
export const RELEASE: Release | null = Object.values(found)[0]?.default ?? null;

/** Bidi isolates, so a version or size reads LTR inside RTL text. */
const isolate = (s: string) => `⁨${s}⁩`;

/**
 * "23.9 MB" (MiB, as Android and file managers show it), in the page locale. The spaces are
 * no-break spaces: a button that wraps never leaves the unit alone on the next line.
 */
export function apkSize(tr: Tr, bytes: number): string {
  return new Intl.NumberFormat(tr.intl, {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  })
    .format(bytes / 1024 / 1024)
    .replace(/ /g, '\u00a0');
}

/** Values for the `download.*` strings. */
export function releaseVars(tr: Tr, r: Release) {
  return {
    version: isolate(r.version),
    size: isolate(apkSize(tr, r.size)),
    date: new Intl.DateTimeFormat(tr.intl, { dateStyle: 'long', timeZone: 'UTC' }).format(
      new Date(`${r.releasedAt}T12:00:00Z`),
    ),
  };
}

/** apksigner prints the certificate digest in lower case without colons. */
export const apksignerDigest = (fp: string) => fp.replaceAll(':', '').toLowerCase();
