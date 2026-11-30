/**
 * Browser glue, kept apart from the engine so the engine stays testable in Node:
 * network (fetch for small files, XHR for the big zip like upstream: progress events and a
 * disk-backed Blob), Screen Wake Lock, the beforeunload guard and environment checks.
 *
 * Downloads are anonymous: no credentials, no referrer, no cache tricks, no mirror or proxy.
 * The page's Content-Security-Policy only allows connections to this site and
 * https://releases.grapheneos.org, and the engine re-checks the final URL of every response.
 */
import type { Net } from './engine';
import { InstallerError } from './errors';
import { hasEd25519 } from './sshsig';

export const browserNet: Net = {
  async text(url) {
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error',
      mode: 'cors',
    });
    if (res.status !== 200) {
      throw new InstallerError('release.download', `${res.status} ${res.statusText}`, {
        status: res.status,
      });
    }
    return { body: await res.text(), url: res.url || url };
  },
  blob(url, onProgress) {
    // Upstream: "This wraps XHR because getting progress updates with fetch() is overly
    // complicated." XHR also gives a disk-backed Blob for a ~2 GB file.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.responseType = 'blob';
      xhr.withCredentials = false;
      xhr.onload = () => {
        if (xhr.status !== 200) {
          reject(
            new InstallerError('release.download', `${xhr.status} ${xhr.statusText}`, {
              status: xhr.status,
            }),
          );
        } else resolve({ blob: xhr.response as Blob, url: xhr.responseURL || url });
      };
      xhr.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
      };
      xhr.onerror = () => reject(new InstallerError('release.download', 'Network request failed'));
      xhr.send();
    });
  },
};

export interface EnvReport {
  webUsb: boolean;
  secure: boolean;
  ed25519: boolean;
  /** Estimated storage quota below 2000 MiB (upstream shows the same warning). */
  lowQuota: boolean;
  android: boolean;
}

export async function checkEnvironment(): Promise<EnvReport> {
  const nav = navigator as Navigator & { usb?: unknown };
  let lowQuota = false;
  try {
    const est = await navigator.storage?.estimate?.();
    // Currently factory images are ~1700MiB (upstream); warn below 2000MiB.
    if (est?.quota && est.quota < 2000 * 1024 * 1024) lowQuota = true;
  } catch {
    /* no estimate: no warning, like upstream */
  }
  return {
    webUsb: 'usb' in nav && !!nav.usb,
    secure: globalThis.isSecureContext === true,
    ed25519: await hasEd25519(globalThis.crypto?.subtle),
    lowQuota,
    android: navigator.userAgent.includes('Android'),
  };
}

/** Screen Wake Lock while downloading/flashing, re-acquired when the tab becomes visible. */
export class WakeLock {
  private lock: { release(): Promise<void>; released?: boolean } | null = null;
  private wanted = false;
  private readonly onVisible = () => {
    if (this.wanted && document.visibilityState === 'visible') void this.acquire();
  };

  async acquire(): Promise<boolean> {
    this.wanted = true;
    document.addEventListener('visibilitychange', this.onVisible);
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<never> } })
        .wakeLock;
      if (!wl) return false;
      this.lock = await wl.request('screen');
      return true;
    } catch {
      // Usually system related (battery saver). The UI keeps its "keep the screen on" warning.
      return false;
    }
  }

  async release(): Promise<void> {
    this.wanted = false;
    document.removeEventListener('visibilitychange', this.onVisible);
    const l = this.lock;
    this.lock = null;
    if (l) await l.release().catch(() => {});
  }
}

/** Upstream: "create an alert box to stop the user from leaving the page during actions". */
export function guardUnload(safeToLeave: () => boolean): () => void {
  const h = (e: BeforeUnloadEvent) => {
    if (!safeToLeave()) {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', h);
  return () => window.removeEventListener('beforeunload', h);
}
