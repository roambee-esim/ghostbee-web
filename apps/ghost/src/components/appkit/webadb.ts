/**
 * The real ADB bridge for the App Kit's USB path: WebUSB + ya-webadb (MIT, github.com/yume-chan/
 * ya-webadb; @yume-chan/adb 2.6.4, adb-daemon-webusb 2.3.2, android-bin 2.1.0), bundled and
 * self-hosted. This module is imported lazily (dynamic import) only when the visitor picks the USB
 * path, so the main App Kit script stays small.
 *
 * The ADB key pair (RSA 2048, Web Crypto) lives in memory for this page only: nothing goes to
 * IndexedDB or localStorage, so the phone asks "Allow USB debugging?" on every visit, and the
 * final screen tells the visitor to revoke the authorisation anyway.
 */
import {
  Adb,
  type AdbCredentialStore,
  AdbDaemonTransport,
  type AdbPrivateKey,
} from '@yume-chan/adb';
import { AdbDaemonWebUsbDevice, AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import { PackageManager } from '@yume-chan/android-bin';
import { type AdbBridge, type DeviceInfo, InstallError, installReason } from './installer';

class MemoryCredentialStore implements AdbCredentialStore {
  #keys: AdbPrivateKey[] = [];
  async generateKey(): Promise<AdbPrivateKey> {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
        hash: 'SHA-1',
      },
      true,
      ['sign', 'verify'],
    );
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const key = { buffer: pkcs8, name: 'ghostbee.io App Kit' };
    this.#keys = [key];
    return key;
  }
  *iterateKeys(): Generator<AdbPrivateKey, void, void> {
    yield* this.#keys;
  }
}

export const webUsbSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'usb' in navigator && window.isSecureContext;

/** Maps WebUSB / ADB errors to `usb.err.*` codes. */
export function connectErrorCode(e: unknown): string {
  if (e instanceof AdbDaemonWebUsbDevice.DeviceBusyError) return 'busy';
  const name = e instanceof Error ? e.name : '';
  const msg = e instanceof Error ? e.message : String(e);
  if (name === 'NotFoundError' || /No device selected/i.test(msg)) return 'cancelled';
  if (name === 'SecurityError' || /Access denied|permission/i.test(msg)) return 'denied';
  if (name === 'NetworkError' || /claim|in use|busy/i.test(msg)) return 'busy';
  if (/disconnected|closed|The device was disconnected/i.test(msg)) return 'disconnected';
  return 'other';
}

export class ConnectError extends Error {
  constructor(
    readonly code: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

export interface BridgeOptions {
  /** Wraps the call that opens the browser's USB chooser (fullscreen comes back afterwards). */
  aroundChooser?: <T>(fn: () => Promise<T>) => Promise<T>;
}

export function createWebAdbBridge(opts: BridgeOptions = {}): AdbBridge {
  const around = opts.aroundChooser ?? (<T>(fn: () => Promise<T>) => fn());
  let adb: Adb | null = null;
  const store = new MemoryCredentialStore();
  return {
    async connect(onWaiting): Promise<DeviceInfo> {
      const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
      if (!manager) throw new ConnectError('unsupported', 'WebUSB unavailable');
      try {
        const device = await around(() => manager.requestDevice());
        if (!device) throw new ConnectError('cancelled', 'no device');
        const connection = await device.connect();
        onWaiting();
        const transport = await AdbDaemonTransport.authenticate({
          serial: device.serial,
          connection,
          credentialStore: store,
        });
        adb = new Adb(transport);
        const [model, release, sdk, abi] = await Promise.all([
          adb.getProp('ro.product.model'),
          adb.getProp('ro.build.version.release'),
          adb.getProp('ro.build.version.sdk'),
          adb.getProp('ro.product.cpu.abi'),
        ]);
        return {
          model: model.trim(),
          release: release.trim(),
          sdk: Number(sdk) || 0,
          abi: abi.trim(),
        };
      } catch (e) {
        if (e instanceof ConnectError) throw e;
        throw new ConnectError(connectErrorCode(e), e);
      }
    },
    async install(bytes: Uint8Array): Promise<void> {
      if (!adb) throw new InstallError('other', 'not connected');
      const pm = new PackageManager(adb);
      const CHUNK = 64 * 1024;
      let at = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(ctl) {
          if (at >= bytes.length) {
            ctl.close();
            return;
          }
          ctl.enqueue(bytes.subarray(at, Math.min(at + CHUNK, bytes.length)));
          at += CHUNK;
        },
      });
      try {
        // `cmd package install -S <size>` with the APK on stdin; replacing an installed app is the
        // default (Android still refuses an update signed with another key).
        await pm.installStream(bytes.length, stream as never);
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        throw new InstallError(installReason(raw), raw);
      }
    },
    async installedVersion(id: string): Promise<string | null> {
      if (!adb || !/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+$/.test(id)) return null;
      const out = await adb.subprocess.noneProtocol.spawnWaitText(['dumpsys', 'package', id]);
      return /versionName=(\S+)/.exec(out)?.[1] ?? null;
    },
    async shell(args: string[]): Promise<string> {
      if (!adb) throw new Error('not connected');
      return adb.subprocess.noneProtocol.spawnWaitText(args);
    },
    async push(path: string, bytes: Uint8Array): Promise<void> {
      if (!adb) throw new Error('not connected');
      const sync = await adb.sync();
      try {
        const file = new ReadableStream<Uint8Array>({
          start(ctl) {
            ctl.enqueue(bytes);
            ctl.close();
          },
        });
        await sync.write({
          filename: path,
          file: file as never,
          permission: 0o644,
          mtime: Math.floor(Date.now() / 1000),
        });
      } finally {
        await sync.dispose();
      }
    },
    async close() {
      try {
        await adb?.close();
      } catch {
        // already gone
      }
      adb = null;
    },
  };
}
