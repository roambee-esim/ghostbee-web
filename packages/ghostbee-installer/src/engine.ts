/**
 * The installer engine. Framework-free; the page drives it and renders its events.
 *
 * Derived from the official GrapheneOS web installer (web-install.js @ 62ea6b7f, MIT). Same
 * fastboot.js build (byte-identical), same device allowlist, same flash call
 * (`flashFactoryZip(blob, wipe = true, …)`, which runs the signed image's own script.txt, so the
 * bootloader goes to both slots exactly as upstream), same snapshot-update cancel before
 * flashing. Deviations (all ADD checks, none removes one) are listed in README.md
 * "Differences from the official installer".
 *
 * Every log event is emitted for a real step that actually happened: RUN before it starts, OK /
 * FAIL / PASS after it finished. Nothing is simulated.
 */
import { type Codename, DEVICE_NAMES, isSupported } from './devices';
import { InstallerError, isInstallerError } from './errors';
import { sha512Blob, toHex } from './hash';
import { FACTORY_KEY, shortFingerprint } from './key';
import { canDownload, canFlash, canLock, canUnlock, type Facts, initialFacts } from './machine';
import {
  assertReleasesUrl,
  type ChannelInfo,
  channelUrl,
  checkReleasePolicy,
  factoryFileName,
  factoryUrls,
  minimumFor,
  parseChannelMetadata,
} from './release';
import { verifySshsigDigest } from './sshsig';
import { checkFactoryZip } from './zip';

export type LogTag = 'RUN' | 'OK' | 'FAIL' | 'INFO' | 'WARN' | 'PASS';

export interface LogEvent {
  tag: LogTag;
  /** Stable code; a UI translates `log.<code>` with `params`. */
  code: string;
  params: Record<string, string | number>;
  at: number;
}

export interface ProgressEvent {
  task: 'download' | 'hash' | 'flash';
  fraction: number;
  action?: string;
  item?: string;
}

/** The subset of fastboot.js `FastbootDevice` the engine uses (mocked in tests). */
export interface FastbootDeviceLike {
  readonly isConnected: boolean;
  connect(): Promise<void>;
  getVariable(name: string): Promise<string | null>;
  runCommand(command: string): Promise<{ text: string }>;
  flashFactoryZip(
    blob: Blob,
    wipe: boolean,
    onReconnect: () => void,
    onProgress: (action: string, item: string, progress: number) => void,
  ): Promise<void>;
  /**
   * Let go of the USB device (release the interface, close it) and stop re-attaching to newly
   * connected devices, so another tool (WebADB) can claim the phone once it runs Android.
   * A later `connect()` attaches again.
   */
  release?(): Promise<void>;
}

export interface Net {
  /** GET a small text file (channel metadata, .sig). Must reject on non-200. */
  text(url: string): Promise<{ body: string; url: string }>;
  /** GET a large file as a Blob with progress (0–1). Must reject on non-200. */
  blob(url: string, onProgress: (fraction: number) => void): Promise<{ blob: Blob; url: string }>;
}

export interface EngineDeps {
  device: FastbootDeviceLike;
  /** True for fastboot.js `FastbootError` with status FAIL (user said no on the phone). */
  isFastbootFail: (e: unknown) => boolean;
  net: Net;
  subtle: SubtleCrypto;
  /** From `evaluateStatus` (kill switch): the per-device anti-rollback minimum. */
  minVersion: Record<string, string>;
  now?: () => Date;
  hashChunk?: number;
  onLog?: (e: LogEvent) => void;
  onProgress?: (p: ProgressEvent) => void;
  /** Android only: fastboot.js needs the user to tap "reconnect" after a reboot. */
  onReconnectNeeded?: () => void;
  onChange?: (f: Readonly<Facts>) => void;
}

export interface Confirmation {
  /** The user explicitly confirmed this destructive step in the UI. Must be literally true. */
  confirmed: true;
}

export const deviceName = (c: Codename) => DEVICE_NAMES[c];

/** Maps browser / USB errors to stable codes (upstream special-cases QuotaExceededError too). */
export function toInstallerError(e: unknown): InstallerError {
  if (isInstallerError(e)) return e;
  const name = (e as { name?: string } | null)?.name;
  const message = e instanceof Error ? e.message : String(e);
  if (name === 'NotFoundError') {
    return new InstallerError('device.notSelected', message, {}, { cause: e });
  }
  if (name === 'SecurityError' || name === 'NotAllowedError') {
    return new InstallerError('env.usbBlocked', message, {}, { cause: e });
  }
  if (name === 'QuotaExceededError') {
    return new InstallerError('env.quota', message, {}, { cause: e });
  }
  // Chrome: "NetworkError: Unable to claim interface." when adb, Android Studio or another tab
  // already holds the phone. Other NetworkErrors (a failed transfer) stay io.failed.
  if (name === 'NetworkError' && /claim|in use|busy/i.test(message)) {
    return new InstallerError('device.busy', message, {}, { cause: e });
  }
  return new InstallerError('io.failed', message, {}, { cause: e });
}

const fmtSize = (n: number) => `${(n / 1024 / 1024).toFixed(0)} MiB`;

export class Installer {
  readonly facts: Facts = initialFacts();
  private zip: Blob | null = null;
  private sig: string | null = null;
  private readonly d: EngineDeps;

  constructor(deps: EngineDeps) {
    this.d = deps;
  }

  /** Upstream `safeToLeave()`: false while downloading or flashing. */
  get safeToLeave(): boolean {
    return this.facts.busy === null;
  }

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  private log(tag: LogTag, code: string, params: Record<string, string | number> = {}) {
    this.d.onLog?.({ tag, code, params, at: this.now().getTime() });
  }

  private changed() {
    this.d.onChange?.(this.facts);
  }

  private async run<T>(name: string, fn: () => Promise<T>): Promise<T> {
    if (this.facts.busy !== null) {
      throw new InstallerError('state.busy', `busy: ${this.facts.busy}`);
    }
    this.facts.busy = name;
    this.changed();
    try {
      return await fn();
    } catch (e) {
      const err = toInstallerError(e);
      this.log('FAIL', `err.${err.code}`, { ...err.params, message: err.message });
      throw err;
    } finally {
      this.facts.busy = null;
      this.changed();
    }
  }

  private requireConfirmed(c: Confirmation | undefined, step: string) {
    if (c?.confirmed !== true) {
      throw new InstallerError('state.notConfirmed', `${step} needs an explicit confirmation`);
    }
  }

  private async ensureConnected() {
    if (!this.d.device.isConnected) {
      this.log('RUN', 'connect.run');
      await this.d.device.connect();
    }
  }

  private async readState(): Promise<{ product: string | null; unlocked: boolean | null }> {
    const product = await this.d.device.getVariable('product');
    const u = await this.d.device.getVariable('unlocked');
    return { product, unlocked: u === 'yes' ? true : u === 'no' ? false : null };
  }

  private resetSession() {
    Object.assign(this.facts, initialFacts());
    this.zip = null;
    this.sig = null;
  }

  /** Connect (WebUSB chooser on first use) and identify the phone. */
  connect(): Promise<{ product: Codename; unlocked: boolean | null }> {
    return this.run('connect', async () => {
      this.log('RUN', 'connect.run');
      await this.d.device.connect();
      const s = await this.readState();
      if (!isSupported(s.product)) {
        this.resetSession();
        throw new InstallerError(
          'device.unsupported',
          `device model (${s.product}) is not supported`,
          {
            product: s.product ?? '?',
          },
        );
      }
      if (this.facts.product !== null && this.facts.product !== s.product) this.resetSession();
      this.facts.product = s.product;
      this.facts.unlocked = s.unlocked;
      this.log('OK', 'connect.ok', { product: s.product, name: deviceName(s.product) });
      this.log(s.unlocked ? 'OK' : 'INFO', s.unlocked ? 'unlocked.yes' : 'unlocked.no');
      return { product: s.product, unlocked: s.unlocked };
    });
  }

  /** Re-read `product` / `unlocked` (e.g. after the user confirmed unlocking on the phone). */
  refresh(): Promise<{ product: string | null; unlocked: boolean | null }> {
    return this.run('refresh', async () => {
      await this.ensureConnected();
      const s = await this.readState();
      if (s.product !== this.facts.product) {
        this.resetSession();
        throw new InstallerError('device.changed', 'a different device is connected');
      }
      this.facts.unlocked = s.unlocked;
      this.log(s.unlocked ? 'OK' : 'INFO', s.unlocked ? 'unlocked.yes' : 'unlocked.no');
      return s;
    });
  }

  /**
   * `fastboot flashing get_unlock_ability`: 1 = unlocking allowed, 0 = OEM unlocking is off or a
   * carrier blocks it (we stop and explain; we never touch OEM unlocking), null = no answer.
   */
  private async unlockAbility(): Promise<number | null> {
    try {
      const r = await this.d.device.runCommand('flashing get_unlock_ability');
      const m = /get_unlock_ability:\s*(\d)/.exec(r.text);
      return m ? Number(m[1]) : null;
    } catch (e) {
      if (this.d.isFastbootFail(e)) return null;
      throw e;
    }
  }

  /** Upstream `unlockBootloader`, plus the unlock-ability check. Wipes the phone. */
  unlock(c: Confirmation): Promise<'already' | 'triggered'> {
    return this.run('unlock', async () => {
      this.requireConfirmed(c, 'unlock');
      await this.ensureConnected();
      const s = await this.readState();
      if (s.product !== this.facts.product || !isSupported(s.product)) {
        throw new InstallerError('device.changed', 'a different device is connected');
      }
      // Trying to unlock an unlocked bootloader FAILs (upstream comment), so don't.
      if (s.unlocked === true) {
        this.facts.unlocked = true;
        this.log('OK', 'unlock.already');
        return 'already';
      }
      if (!canUnlock({ ...this.facts, busy: null })) {
        throw new InstallerError('state.notVerified', 'unlock not possible now');
      }
      const ability = await this.unlockAbility();
      if (ability === 0) {
        throw new InstallerError('device.cannotUnlock', 'get_unlock_ability: 0');
      }
      this.log(ability === 1 ? 'OK' : 'WARN', ability === 1 ? 'ability.ok' : 'ability.unknown');
      this.log('RUN', 'unlock.run');
      try {
        await this.d.device.runCommand('flashing unlock');
      } catch (e) {
        if (this.d.isFastbootFail(e)) {
          throw new InstallerError(
            'device.unlockRejected',
            'bootloader was not unlocked',
            {},
            {
              cause: e,
            },
          );
        }
        throw e;
      }
      this.log('OK', 'unlock.ok');
      return 'triggered';
    });
  }

  /** Upstream `getLatestRelease`, strict (release.ts). */
  selectRelease(): Promise<ChannelInfo> {
    return this.run('release', async () => {
      const product = this.facts.product;
      if (!isSupported(product)) throw new InstallerError('device.notConnected', 'no device');
      const statusMin = this.d.minVersion[product];
      if (!statusMin) {
        throw new InstallerError('status.noMinimum', `no minimum version for ${product}`);
      }
      this.log('RUN', 'release.run', { product });
      const url = channelUrl(product);
      const res = await this.d.net.text(url);
      assertReleasesUrl(res.url);
      const info = parseChannelMetadata(res.body, product);
      const min = minimumFor(statusMin);
      checkReleasePolicy(info, { minVersion: min, now: this.now() });
      const fileName = factoryFileName(product, info.version);
      if (this.facts.fileName !== fileName) {
        this.zip = null;
        this.sig = null;
        this.facts.downloaded = false;
        this.facts.verified = null;
      }
      this.facts.release = info;
      this.facts.fileName = fileName;
      this.log('OK', 'release.ok', { version: info.version, min });
      return info;
    });
  }

  /** Download zip + .sig straight from releases.grapheneos.org, then verify. */
  download(): Promise<void> {
    return this.run('download', async () => {
      const f = this.facts;
      if (!canDownload({ ...f, busy: null }) || !f.release || !f.fileName || !f.product) {
        throw new InstallerError('state.notVerified', 'select a release first');
      }
      const urls = factoryUrls(f.product, f.release.version);
      if (!this.zip) {
        this.log('RUN', 'download.run', { file: f.fileName });
        const z = await this.d.net.blob(urls.zip, (fraction) =>
          this.d.onProgress?.({ task: 'download', fraction }),
        );
        assertReleasesUrl(z.url);
        this.zip = z.blob;
        this.log('OK', 'download.ok', { file: f.fileName, size: fmtSize(z.blob.size) });
      }
      this.log('RUN', 'sigdl.run', { file: `${f.fileName}.sig` });
      const s = await this.d.net.text(urls.sig);
      assertReleasesUrl(s.url);
      this.sig = s.body;
      this.log('OK', 'sigdl.ok', { file: `${f.fileName}.sig` });
      f.downloaded = true;
      await this.verifyNow();
    });
  }

  /** SHA-512 → SSHSIG (Ed25519, built-in key, "factory images") → android-info.txt board. */
  private async verifyNow(): Promise<void> {
    const f = this.facts;
    f.verified = null;
    this.changed();
    if (!this.zip || !this.sig || !f.fileName || !isSupported(f.product)) {
      throw new InstallerError('state.notVerified', 'nothing to verify');
    }
    this.log('RUN', 'hash.run', { file: f.fileName });
    const digest = await sha512Blob(this.zip, {
      chunkSize: this.d.hashChunk,
      onProgress: (fraction) => this.d.onProgress?.({ task: 'hash', fraction }),
    });
    const hex = toHex(digest);
    this.log('OK', 'hash.ok', { short: `${hex.slice(0, 12)}…${hex.slice(-6)}` });
    this.log('RUN', 'sig.run');
    await verifySshsigDigest(this.sig, digest, this.d.subtle);
    this.log('OK', 'sig.ok', {
      key: shortFingerprint(),
      fingerprint: FACTORY_KEY.fingerprint,
      namespace: FACTORY_KEY.namespace,
    });
    this.log('RUN', 'board.run');
    const z = await checkFactoryZip(this.zip, f.fileName, f.product);
    this.log('OK', 'board.ok', { board: z.boards.join('|'), product: f.product });
    f.verified = { fileName: f.fileName, product: f.product, sha512: hex };
  }

  /** Upstream `flashRelease`, after re-checking the device and re-verifying the image. */
  flash(c: Confirmation): Promise<void> {
    return this.run('flash', async () => {
      this.requireConfirmed(c, 'flash');
      const f = this.facts;
      if (!canFlash({ ...f, busy: null }) || !this.zip) {
        throw new InstallerError('state.notVerified', 'the image is not verified for this device');
      }
      await this.ensureConnected();
      const s = await this.readState();
      if (s.product !== f.product) {
        throw new InstallerError('device.changed', 'a different device is connected');
      }
      if (s.unlocked !== true) {
        f.unlocked = s.unlocked;
        throw new InstallerError('device.locked', 'bootloader is locked');
      }
      // Requirement: verify again immediately before every flash, over the exact Blob we flash.
      this.log('RUN', 'recheck.run');
      await this.verifyNow();
      const verified = f.verified as unknown as NonNullable<Facts['verified']>;
      // Cancel snapshot update if in progress (upstream, before flashFactoryZip).
      this.log('RUN', 'snapshot.run');
      const snap = await this.d.device.getVariable('snapshot-update-status');
      if (snap !== null && snap !== 'none') {
        await this.d.device.runCommand('snapshot-update:cancel');
        this.log('OK', 'snapshot.cancelled', { status: snap });
      } else {
        this.log('OK', 'snapshot.none');
      }
      this.log('RUN', 'flash.run', { file: verified.fileName });
      f.flash = 'running';
      f.flashedFile = null;
      f.flashedProduct = null;
      this.changed();
      let last = '';
      try {
        await this.d.device.flashFactoryZip(
          this.zip as Blob,
          true,
          () => {
            this.log('INFO', 'flash.reconnect');
            this.d.onReconnectNeeded?.();
          },
          (action, item, progress) => {
            const key = `${action}:${item}`;
            if (key !== last) {
              last = key;
              this.log('INFO', 'flash.step', {
                action,
                item: item === 'avb_custom_key' ? 'verified boot key' : item,
              });
            }
            this.d.onProgress?.({ task: 'flash', fraction: progress, action, item });
          },
        );
      } catch (e) {
        f.flash = 'failed';
        throw new InstallerError(
          'flash.failed',
          e instanceof Error ? e.message : String(e),
          {},
          { cause: e },
        );
      }
      f.flash = 'ok';
      f.flashedFile = verified.fileName;
      f.flashedProduct = verified.product;
      this.log('PASS', 'flash.ok', { file: verified.fileName });
    });
  }

  /** Android reconnect button handler (must run from a user gesture). */
  reconnect(): Promise<void> {
    return this.d.device.connect();
  }

  /**
   * Hand the phone over to another USB tool: closes the fastboot connection. Refused while a
   * step runs (never in the middle of a flash). The facts stay, so the UI still knows what ran.
   */
  async release(): Promise<void> {
    if (this.facts.busy !== null) {
      throw new InstallerError('state.busy', `busy: ${this.facts.busy}`);
    }
    if (!this.d.device.release) return;
    await this.d.device.release();
    this.log('INFO', 'usb.released');
  }

  /** Only after a verified, error-free flash in this session. Wipes the phone again. */
  lock(c: Confirmation): Promise<void> {
    if (!canLock({ ...this.facts, busy: null }, { product: this.facts.product, unlocked: true })) {
      return Promise.reject(
        new InstallerError('state.lockNotAllowed', 'locking needs a verified, complete install'),
      );
    }
    return this.run('lock', async () => {
      this.requireConfirmed(c, 'lock');
      await this.ensureConnected();
      const s = await this.readState();
      if (!canLock({ ...this.facts, busy: null }, s)) {
        throw new InstallerError('state.lockNotAllowed', 'device state does not allow locking', {
          product: s.product ?? '?',
        });
      }
      this.log('RUN', 'lock.run');
      try {
        await this.d.device.runCommand('flashing lock');
      } catch (e) {
        if (this.d.isFastbootFail(e)) {
          throw new InstallerError(
            'device.lockRejected',
            'bootloader was not locked',
            {},
            {
              cause: e,
            },
          );
        }
        throw e;
      }
      this.facts.lockTriggered = true;
      this.log('OK', 'lock.ok');
    });
  }
}
