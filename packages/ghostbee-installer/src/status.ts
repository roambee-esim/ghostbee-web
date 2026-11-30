/**
 * Kill switch. The site serves `/installer-status.json`, written at BUILD time by
 * `buildStatus()` after the build has fetched:
 *  - the official web-install.js from GitHub `main` (its SHA-256 must equal the pinned one);
 *  - https://releases.grapheneos.org/allowed_signers (must equal the built-in key line);
 *  - `<codename>-stable` for every supported device (becomes that device's minimum version).
 * Any difference, a failed fetch, or an explicit override turns the installer OFF. The page
 * reads the file before enabling Start (`evaluateStatus`); a missing, malformed, stale or
 * mismatched file also means OFF. Off = "temporarily unavailable, please use the official
 * installer". Nothing here can turn the installer ON against these rules.
 */
import { SUPPORTED_DEVICES } from './devices';
import { ALLOWED_SIGNERS_LINE, FACTORY_KEY } from './key';
import { CHANNEL } from './release';
import { UPSTREAM } from './upstream';

export const STATUS_PATH = '/installer-status.json';
export const STATUS_SCHEMA = 1;
/** A status file older than this is treated as OFF: the upstream check must be re-run. */
export const STATUS_MAX_AGE_DAYS = 7;

export type OffReason =
  | 'upstreamChanged'
  | 'upstreamUnreachable'
  | 'keyChanged'
  | 'keyUnreachable'
  | 'manual'
  | 'missing'
  | 'schema'
  | 'stale'
  | 'engineMismatch';

export interface InstallerStatus {
  schema: typeof STATUS_SCHEMA;
  enabled: boolean;
  reasons: OffReason[];
  checkedAt: string;
  engine: { webInstallCommit: string; webInstallSha256: string; fastbootCommit: string };
  upstream: { webInstallSha256: string | null; signingKey: 'match' | 'changed' | 'unreachable' };
  keyFingerprint: string;
  /** Stable version per codename when the site was built: the anti-rollback minimum. */
  minVersion: Record<string, string>;
}

export interface BuildInputs {
  /** SHA-256 hex of upstream web-install.js on `main`, or null when it could not be fetched. */
  upstreamWebInstallSha256: string | null;
  /** Body of releases.grapheneos.org/allowed_signers, or null. */
  allowedSigners: string | null;
  /** Body of `<codename>-stable` per codename, null when not fetched. */
  channels: Record<string, string | null>;
  now: Date;
  /** Owner override (e.g. env GHOST_INSTALLER_OFF=1). */
  forceOff?: boolean;
}

export function buildStatus(i: BuildInputs): InstallerStatus {
  const reasons: OffReason[] = [];
  if (i.upstreamWebInstallSha256 === null) reasons.push('upstreamUnreachable');
  else if (i.upstreamWebInstallSha256 !== UPSTREAM.webInstaller.sha256) {
    reasons.push('upstreamChanged');
  }
  let signingKey: InstallerStatus['upstream']['signingKey'] = 'unreachable';
  if (i.allowedSigners === null) reasons.push('keyUnreachable');
  else if (i.allowedSigners.trim() === ALLOWED_SIGNERS_LINE) signingKey = 'match';
  else {
    signingKey = 'changed';
    reasons.push('keyChanged');
  }
  if (i.forceOff) reasons.push('manual');
  const minVersion: Record<string, string> = {};
  for (const c of SUPPORTED_DEVICES) {
    const body = i.channels[c];
    const parts = body?.replace(/\n$/, '').split(' ');
    if (
      parts?.length === 4 &&
      /^\d{10}$/.test(parts[0]!) &&
      parts[2] === c &&
      parts[3] === CHANNEL
    ) {
      minVersion[c] = parts[0]!;
    }
  }
  return {
    schema: STATUS_SCHEMA,
    enabled: reasons.length === 0,
    reasons,
    checkedAt: i.now.toISOString(),
    engine: {
      webInstallCommit: UPSTREAM.webInstaller.commit,
      webInstallSha256: UPSTREAM.webInstaller.sha256,
      fastbootCommit: UPSTREAM.fastboot.commit,
    },
    upstream: { webInstallSha256: i.upstreamWebInstallSha256, signingKey },
    keyFingerprint: FACTORY_KEY.fingerprint,
    minVersion,
  };
}

export type StatusVerdict =
  | { available: true; minVersion: Record<string, string>; checkedAt: string }
  | { available: false; reasons: OffReason[] };

/** Run by the page on the fetched JSON (`null` when the fetch failed). */
export function evaluateStatus(
  json: unknown,
  now: Date,
  maxAgeDays = STATUS_MAX_AGE_DAYS,
): StatusVerdict {
  if (json === null || typeof json !== 'object') return { available: false, reasons: ['missing'] };
  const s = json as Partial<InstallerStatus>;
  if (s.schema !== STATUS_SCHEMA || typeof s.enabled !== 'boolean' || !s.engine || !s.minVersion) {
    return { available: false, reasons: ['schema'] };
  }
  if (
    s.engine.webInstallSha256 !== UPSTREAM.webInstaller.sha256 ||
    s.engine.webInstallCommit !== UPSTREAM.webInstaller.commit ||
    s.engine.fastbootCommit !== UPSTREAM.fastboot.commit ||
    s.keyFingerprint !== FACTORY_KEY.fingerprint
  ) {
    return { available: false, reasons: ['engineMismatch'] };
  }
  if (!s.enabled) {
    return { available: false, reasons: s.reasons?.length ? s.reasons : ['manual'] };
  }
  const checked = Date.parse(s.checkedAt ?? '');
  if (!Number.isFinite(checked) || now.getTime() - checked > maxAgeDays * 86_400_000) {
    return { available: false, reasons: ['stale'] };
  }
  if (checked - now.getTime() > 2 * 86_400_000) return { available: false, reasons: ['stale'] };
  return { available: true, minVersion: { ...s.minVersion }, checkedAt: s.checkedAt as string };
}
