/**
 * The App Kit's direct (USB) install pipeline, with its dependencies injected so the order of the
 * log and the fail-closed rule are unit-tested (test/appkit-installer.test.ts):
 *
 *   for each app:  RUN fetch (our proxy /api-apk/<package>, or /download/ for GhostBee)
 *                  OK  size (FAIL when the catalog names one release file and the size differs)
 *                  OK  ZIP + signing block, signature valid, digest matches, cert matches pinned
 *                  PASS                      ← only after verifyApk() returned ok
 *                  RUN install → OK / FAIL   ← never reached when the check failed
 *
 * Nothing here is simulated: every OK line is the result of the step it names.
 */
import type { VerifyReport } from './apk-verify';
import type { TerminalLog } from './terminal';

export interface DirectApp {
  id: string;
  name: string;
  version: string | null;
  /** Same-origin path to fetch, or null when this build has no direct download for the app. */
  apkPath: string | null;
  /** Official host the APK comes from (for the log). */
  sourceHost: string;
  certs: readonly string[];
  /** Size from the catalog (build time); with `sizeExact` the download must match it byte for byte. */
  size?: number | null;
  sizeExact?: boolean;
  /** false: fingerprint only self-checked → never installed over USB. */
  certVerified?: boolean;
}

export interface DeviceInfo {
  model: string;
  release: string;
  sdk: number;
  abi: string;
}

export class InstallError extends Error {
  constructor(
    readonly code: string,
    readonly raw: string,
  ) {
    super(raw);
  }
}

/** The ADB side (src/components/appkit/webadb.ts in the browser; a fake in tests). */
export interface AdbBridge {
  connect(onWaiting: () => void): Promise<DeviceInfo>;
  install(bytes: Uint8Array): Promise<void>;
  /** versionName of the installed package, or null (not installed / unknown). */
  installedVersion?(id: string): Promise<string | null>;
  /** Shell command output (wallpaper step, wallpaper.ts). */
  shell?(args: string[]): Promise<string>;
  /** Writes a file on the phone over adb sync (wallpaper step). */
  push?(path: string, bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface InstallDeps {
  fetch: (path: string) => Promise<Response>;
  verify: (bytes: Uint8Array, pinned: readonly string[]) => Promise<VerifyReport>;
  bridge: AdbBridge;
  log: TerminalLog;
  t: Translate;
  size: (bytes: number) => string;
  onProgress?: (
    id: string,
    phase: 'download' | 'verify' | 'install',
    received?: number,
    total?: number,
  ) => void;
  /** Client-side cap, same as the proxy's (200 MB). */
  maxBytes?: number;
}

export const MAX_BYTES = 200 * 1024 * 1024;

/** `A1:B2:C3:D4:E5:F6:07:08:…:1C:90` (first 8 and last 2 bytes). */
export const shortFp = (fp: string) => {
  const p = fp.split(':');
  return p.length > 10 ? `${p.slice(0, 8).join(':')}…${p.slice(-2).join(':')}` : fp;
};

/** `pm install` failure output → an i18n reason key (`usb.err.<code>`). */
export function installReason(raw: string): string {
  const m = /\b(INSTALL_[A-Z_]+)\b/.exec(raw);
  const code = m?.[1] ?? '';
  const known = [
    'INSTALL_FAILED_UPDATE_INCOMPATIBLE',
    'INSTALL_FAILED_VERSION_DOWNGRADE',
    'INSTALL_FAILED_INSUFFICIENT_STORAGE',
    'INSTALL_FAILED_USER_RESTRICTED',
    'INSTALL_FAILED_NO_MATCHING_ABIS',
    'INSTALL_FAILED_OLDER_SDK',
    'INSTALL_FAILED_ABORTED',
    'INSTALL_PARSE_FAILED_NO_CERTIFICATES',
    'INSTALL_FAILED_INVALID_APK',
  ];
  return known.includes(code) ? code : 'other';
}

async function readAll(
  res: Response,
  max: number,
  onChunk: (received: number, total?: number) => void,
): Promise<Uint8Array> {
  const total = Number(res.headers.get('content-length')) || undefined;
  if (total && total > max) throw new Error('too_large');
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => {});
      throw new Error('too_large');
    }
    chunks.push(value);
    onChunk(n, total);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export interface InstallResult {
  installed: string[];
  failed: string[];
  skipped: string[];
}

/** Connects (the phone shows "Allow USB debugging?") and logs the device. Throws on failure. */
export async function connect(
  deps: Pick<InstallDeps, 'bridge' | 'log' | 't'>,
): Promise<DeviceInfo> {
  const { log, t } = deps;
  log.run(t('term.connect'));
  const d = await deps.bridge.connect(() => log.info(t('term.authorize')));
  log.ok(t('term.device', { model: d.model, release: d.release, sdk: d.sdk, abi: d.abi }));
  return d;
}

/** Fetch → verify → (only if verified) install, for each app in order. */
export async function installApps(
  apps: readonly DirectApp[],
  deps: InstallDeps,
): Promise<InstallResult> {
  const { log, t } = deps;
  const max = deps.maxBytes ?? MAX_BYTES;
  const out: InstallResult = { installed: [], failed: [], skipped: [] };
  for (const app of apps) {
    const g = app.id;
    const label = app.version ? `${app.name} ${app.version}` : app.name;
    if (app.certVerified === false) {
      log.warn(t('term.unverified', { name: app.name }), g);
      out.skipped.push(app.id);
      continue;
    }
    if (!app.apkPath) {
      log.warn(t('term.noDirect', { name: app.name }), g);
      out.skipped.push(app.id);
      continue;
    }
    log.run(t('term.fetch', { app: label, host: app.sourceHost }), g);
    let bytes: Uint8Array;
    try {
      const res = await deps.fetch(app.apkPath);
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${res.status}`);
      }
      bytes = await readAll(res, max, (r, tot) => deps.onProgress?.(app.id, 'download', r, tot));
    } catch (e) {
      const reason =
        e instanceof Error && e.message === 'too_large'
          ? t('term.tooLarge')
          : String(e instanceof Error ? e.message : e);
      log.fail(t('term.fetchFail', { reason }), g);
      out.failed.push(app.id);
      continue;
    }
    log.ok(t('term.size', { size: deps.size(bytes.length) }), g);
    // Downgrade / swap guard: the catalog pinned one release file at build time.
    if (app.sizeExact && app.size && bytes.length !== app.size) {
      log.fail(
        t('term.sizeMismatch', { expected: deps.size(app.size), got: deps.size(bytes.length) }),
        g,
      );
      out.failed.push(app.id);
      continue;
    }
    if (app.sizeExact && app.size) log.ok(t('term.expected', { size: deps.size(app.size) }), g);
    deps.onProgress?.(app.id, 'verify');
    const report = await deps.verify(bytes, app.certs);
    for (const s of report.steps) {
      if (s.id === 'zip') continue;
      if (s.id === 'block') log.ok(t('term.block', { schemes: s.schemes.join(' + ') }), g);
      else if (s.id === 'signature')
        log.ok(t('term.signature', { scheme: s.scheme, algorithm: s.algorithm }), g);
      else if (s.id === 'digest') log.ok(t('term.digest', { scheme: s.scheme }), g);
      else if (s.id === 'cert')
        log.ok(t('term.cert', { scheme: s.scheme, fp: shortFp(s.certSha256) }), g);
    }
    if (!report.ok) {
      const code = report.error?.code ?? 'malformed';
      if (code === 'cert-mismatch') {
        const got = report.signers.at(-1)?.certSha256;
        if (got) log.info(t('term.gotCert', { fp: shortFp(got) }), g);
        log.fail(t('term.mismatch'), g);
      } else log.fail(t('term.checkFail', { reason: t(`verifyErr.${code}`) }), g);
      out.failed.push(app.id);
      continue; // fail closed: never installed
    }
    log.pass(t('term.pass'), g);
    try {
      const v = await deps.bridge.installedVersion?.(app.id);
      if (v) log.info(t('term.installedBefore', { version: v }), g);
    } catch {
      // not essential
    }
    log.run(t('term.install'), g);
    deps.onProgress?.(app.id, 'install');
    try {
      await deps.bridge.install(bytes);
      log.ok(t('term.installed', { app: label }), g);
      out.installed.push(app.id);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const code = e instanceof InstallError ? e.code : installReason(raw);
      log.fail(t('term.installFail', { reason: t(`installErr.${code}`) }), g);
      if (code === 'other' && raw) log.info(raw.slice(0, 200), g);
      out.failed.push(app.id);
    }
  }
  log.info(
    t('term.summary', {
      installed: out.installed.length,
      failed: out.failed.length,
      skipped: out.skipped.length,
    }),
  );
  return out;
}
