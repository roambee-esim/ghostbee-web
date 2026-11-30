/**
 * Obtainium hand-off for the App Kit (recommended path). Format checked against Obtainium's source
 * (github.com/ImranR98/Obtainium, lib/models/app.dart `App.fromJson`, lib/providers/
 * apps_provider_import_export.dart `import`, lib/pages/home.dart deep links), 2026-11-29:
 *
 * - Import file ("Import / Export → Obtainium import"): export schema v2 `{ schemaVersion: 2,
 *   exportedAt, apps: [App, …] }` where App needs `id`, `url`, `author`, `name` and
 *   `additionalSettings` as a JSON *string* (a partial one is merged onto the source defaults).
 *   Imported apps are not installed yet: Obtainium checks them, then the user taps Install.
 * - Signing pin: `allowedSigningCertHashes` (newline-separated SHA-256, Obtainium ≥ 1.6.16) is a
 *   hard block on any other signer, first install included. Every app gets its catalog pins.
 * - Deep links: `obtainium://app/<url-encoded App JSON>` (one app), `obtainium://apps/<url-encoded
 *   [App, …]>` (several), `obtainium://add/<url>` (opens "Add app" with the URL filled in).
 *
 * Obtainium downloads from the app's own source and Android checks the signature on the phone;
 * nothing here claims a signature check (see the App Kit terminal: real steps only).
 */

export interface ObtainiumSource {
  url: string;
  overrideSource?: string | null;
  additionalSettings?: Record<string, unknown>;
}

export interface KitApp {
  id: string;
  slug: string;
  name: string;
  developer: string;
  /** Pinned signer certificate SHA-256 fingerprints (AA:BB:…). */
  certs: readonly string[];
  obtainium: ObtainiumSource;
}

/** Obtainium's own defaults for the settings we don't set (GitHub / HTML sources). */
const DEFAULT_SETTINGS = {
  includePrereleases: false,
  fallbackToOlderReleases: true,
  trackOnly: false,
  versionDetection: true,
  autoApkFilterByArch: true,
  exemptFromBackgroundUpdates: false,
  skipUpdateNotifications: false,
};

export interface ObtainiumApp {
  id: string;
  url: string;
  author: string;
  name: string;
  installedVersion: null;
  latestVersion: null;
  preferredApkIndex: number;
  additionalSettings: string;
  overrideSource: string | null;
  allowIdChange: boolean;
  pinned: boolean;
  categories: string[];
}

export function obtainiumApp(a: KitApp): ObtainiumApp {
  return {
    id: a.id,
    url: a.obtainium.url,
    author: a.developer,
    name: a.name,
    installedVersion: null,
    latestVersion: null,
    preferredApkIndex: 0,
    additionalSettings: JSON.stringify({
      ...DEFAULT_SETTINGS,
      ...(a.obtainium.additionalSettings ?? {}),
      // Always our catalog's pins (never weaker than what the source config says).
      allowedSigningCertHashes: a.certs.join('\n'),
    }),
    overrideSource: a.obtainium.overrideSource ?? null,
    allowIdChange: false,
    pinned: false,
    categories: [],
  };
}

/** The import file's text (export schema v2, pretty-printed, order = selection order). */
export function importJson(apps: readonly KitApp[], now = new Date()): string {
  return `${JSON.stringify({ schemaVersion: 2, exportedAt: now.toISOString(), apps: apps.map(obtainiumApp) }, null, 2)}\n`;
}

/** `obtainium://app/…` for one app. */
export const appLink = (a: KitApp): string =>
  `obtainium://app/${encodeURIComponent(JSON.stringify(obtainiumApp(a)))}`;

/** `obtainium://apps/…` for several (Obtainium asks once, then imports all). */
export const appsLink = (apps: readonly KitApp[]): string =>
  `obtainium://apps/${encodeURIComponent(JSON.stringify(apps.map(obtainiumApp)))}`;

/** File name with the date, e.g. `ghostbee-apps-2026-11-29.json`. */
export const importFileName = (d = new Date()) =>
  `ghostbee-apps-${d.toISOString().slice(0, 10)}.json`;

/** SHA-256 (lower-case hex) of a string, for the terminal ("checksum of the import file"). */
export async function sha256Hex(text: string, subtle: SubtleCrypto = globalThis.crypto.subtle) {
  const d = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}
