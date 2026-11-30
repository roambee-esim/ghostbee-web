/**
 * Loads the vendored fastboot.js build (byte-identical to the one the official installer
 * imports, vendor/fastboot/ffe7e270/fastboot.min.mjs) and configures it exactly like upstream:
 * debug level 2 (console only) and zip.js inflate workers from the same origin. The host page
 * serves `vendor/fastboot/ffe7e270/vendor/{z-worker-pako.js,pako_inflate.min.js}` and passes
 * the URL of the first one.
 */
import type { FastbootDeviceLike } from './engine';

export interface LoadedFastboot {
  createDevice(): FastbootDeviceLike;
  isFastbootFail(e: unknown): boolean;
  userActions: Record<string, string>;
}

export async function loadFastboot(opts: { inflateWorkerUrl: string }): Promise<LoadedFastboot> {
  const fb = await import('../vendor/fastboot/ffe7e270/fastboot.min.mjs');
  fb.setDebugLevel(2);
  fb.configureZip({
    workerScripts: { inflate: [opts.inflateWorkerUrl, 'pako_inflate.min.js'] },
  });
  return {
    createDevice: () => withRelease(new fb.FastbootDevice()),
    isFastbootFail: (e) => e instanceof fb.FastbootError && e.status === 'FAIL',
    userActions: fb.USER_ACTION_MAP,
  };
}

/** What `withRelease` touches on a fastboot.js `FastbootDevice` (fields of the vendored build). */
interface FastbootInternals {
  device: USBDeviceLike | null;
  connect(): Promise<void>;
  _validateAndConnectDevice(): Promise<void>;
}
interface USBDeviceLike {
  opened: boolean;
  releaseInterface(n: number): Promise<void>;
  close(): Promise<void>;
}

/**
 * Adds `release()` to a fastboot.js device, without touching the vendored file.
 *
 * fastboot.js registers a global `navigator.usb` "connect" listener that attaches to ANY device
 * that shows up (so it can follow the phone across reboots during a flash). Once GrapheneOS
 * boots with USB debugging on, that listener would claim the phone's ADB interface and WebADB
 * could not connect ("busy"). After `release()` the instance ignores new devices (its own
 * `_validateAndConnectDevice` becomes a no-op) and the USB device is closed. `connect()` turns
 * it back on (going back to a fastboot step).
 */
export function withRelease<T extends object>(dev: T): T & { release(): Promise<void> } {
  const d = dev as unknown as FastbootInternals;
  let released = false;
  const validate = d._validateAndConnectDevice.bind(d);
  const connect = d.connect.bind(d);
  d._validateAndConnectDevice = async () => {
    if (released) {
      d.device = null;
      return;
    }
    await validate();
  };
  d.connect = async () => {
    released = false;
    await connect();
  };
  return Object.assign(dev, {
    async release() {
      released = true;
      const usb = d.device;
      d.device = null;
      if (!usb?.opened) return;
      try {
        await usb.releaseInterface(0);
      } catch {
        // not claimed (or already gone)
      }
      try {
        await usb.close();
      } catch {
        // already disconnected (the phone rebooted)
      }
    },
  });
}
