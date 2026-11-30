/**
 * Release selection. Like the official installer: `GET https://releases.grapheneos.org/
 * <product>-stable`, the first word is the version, the file is
 * `<product>-install-<version>.zip`. Stricter than upstream (which takes `split(" ")[0]`):
 * the metadata must be exactly `<version> <unix-time> <product> stable`, the version must not
 * be older than the minimum baked into this build (anti-rollback: the stable release at build
 * time, never lower), not older than MAX_RELEASE_AGE_DAYS and not from the future. Only the
 * stable channel exists here; the user never picks a version, channel or file.
 */
import type { Codename } from './devices';
import { InstallerError } from './errors';

export const RELEASES_ORIGIN = 'https://releases.grapheneos.org';
export const CHANNEL = 'stable';
/**
 * Hard floor for every device, raised by hand on each engine review. The per-device minimum from
 * installer-status.json (the stable version when the site was built) can only raise it.
 */
export const RELEASE_FLOOR = '2026111800';
/** A stable release older than this is refused (GrapheneOS ships several releases a month). */
export const MAX_RELEASE_AGE_DAYS = 90;
/** Clock tolerance for "release from the future". */
const FUTURE_SLACK_DAYS = 2;

export interface ChannelInfo {
  codename: Codename;
  version: string;
  /** Unix seconds, second field of the metadata. */
  timestamp: number;
  channel: typeof CHANNEL;
}

export const channelUrl = (codename: Codename) => `${RELEASES_ORIGIN}/${codename}-${CHANNEL}`;
export const factoryFileName = (codename: Codename, version: string) =>
  `${codename}-install-${version}.zip`;
export const factoryUrls = (codename: Codename, version: string) => {
  const zip = `${RELEASES_ORIGIN}/${factoryFileName(codename, version)}`;
  return { zip, sig: `${zip}.sig` };
};

const VERSION = /^\d{10}$/;

/** `2026111800` → 2026-11-18T00:00Z; null for a non-date. */
export function versionDate(version: string): Date | null {
  if (!VERSION.test(version)) return null;
  const y = Number(version.slice(0, 4));
  const m = Number(version.slice(4, 6));
  const d = Number(version.slice(6, 8));
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date;
}

export function parseChannelMetadata(text: string, codename: Codename): ChannelInfo {
  const line = text.replace(/\n$/, '');
  const parts = line.split(' ');
  const fail = (why: string): never => {
    throw new InstallerError('release.metadata', `unexpected release metadata: ${why}`);
  };
  if (line.includes('\n') || parts.length !== 4) fail('format');
  const [version, ts, product, channel] = parts as [string, string, string, string];
  if (!VERSION.test(version) || !versionDate(version)) fail('version');
  if (!/^\d{1,12}$/.test(ts)) fail('timestamp');
  if (product !== codename) fail('device');
  if (channel !== CHANNEL) fail('channel');
  return { codename, version, timestamp: Number(ts), channel: CHANNEL };
}

/** Version strings are fixed-width digits, so string order = numeric order. */
export const compareVersions = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function minimumFor(statusMin: string | undefined): string {
  if (!statusMin || !VERSION.test(statusMin)) return RELEASE_FLOOR;
  return compareVersions(statusMin, RELEASE_FLOOR) > 0 ? statusMin : RELEASE_FLOOR;
}

export function checkReleasePolicy(
  info: ChannelInfo,
  opts: { minVersion: string; now: Date; maxAgeDays?: number },
): void {
  if (compareVersions(info.version, opts.minVersion) < 0) {
    throw new InstallerError(
      'release.belowMinimum',
      `release ${info.version} is older than the minimum ${opts.minVersion}`,
      { version: info.version, min: opts.minVersion },
    );
  }
  const day = 86_400_000;
  const date = versionDate(info.version) as Date;
  const maxAge = (opts.maxAgeDays ?? MAX_RELEASE_AGE_DAYS) * day;
  if (opts.now.getTime() - date.getTime() > maxAge) {
    throw new InstallerError('release.tooOld', `release ${info.version} is too old`, {
      version: info.version,
    });
  }
  const t = info.timestamp * 1000;
  if (
    date.getTime() - opts.now.getTime() > FUTURE_SLACK_DAYS * day ||
    t - opts.now.getTime() > FUTURE_SLACK_DAYS * day
  ) {
    throw new InstallerError('release.future', `release ${info.version} is dated in the future`, {
      version: info.version,
    });
  }
}

/** A download must come from releases.grapheneos.org and nowhere else (no redirects away). */
export function assertReleasesUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new InstallerError('release.origin', 'invalid URL');
  }
  if (u.origin !== RELEASES_ORIGIN) {
    throw new InstallerError('release.origin', `refusing to use ${u.origin}`, {
      origin: u.origin,
    });
  }
}
