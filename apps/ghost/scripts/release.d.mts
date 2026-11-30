export interface Release {
  package: string;
  version: string;
  versionCode: number | null;
  minSdk: number;
  size: number;
  sha256: string;
  certSha256: string;
  file: string;
  path: string;
  url: string;
  releasedAt: string;
  /** Optional release notes per app locale (en required). */
  notes?: Record<string, string>;
}
export const RELEASE_JSON: string;
export const SITE: string;
export const PACKAGE: string;
export const MAX_APK_BYTES: number;
export const EXPECTED_MIN_SDK: number;
export function parseBadging(text: string): {
  package: string | null;
  version: string | null;
  versionCode: number | null;
  minSdk: number | null;
};
export function parseSignerCerts(text: string): string[];
export function expectedCerts(): string[];
export function releasePaths(version: string): { file: string; path: string; url: string };
export function latestJson(
  r: Release,
): Pick<
  Release,
  'version' | 'versionCode' | 'size' | 'sha256' | 'certSha256' | 'url' | 'releasedAt' | 'notes'
>;
export const NOTE_LOCALES: string[];
export const MAX_NOTE_CHARS: number;
export function parseNotes(json: string): Record<string, string>;
export function readRelease(apkPath: string, env?: Record<string, string | undefined>): Release;
export function prepare(env?: Record<string, string | undefined>): Release | null;
export function publishApk(dist: string, env?: Record<string, string | undefined>): Release | null;
