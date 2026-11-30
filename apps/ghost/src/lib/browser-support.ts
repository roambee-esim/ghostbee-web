/**
 * Can this browser run a USB tool of ours (the Pixel installer at /install, the App Kit's USB
 * method at /apps)? Detection by capability, never by user agent:
 *
 *   hard (the tool cannot run): a secure context, WebUSB (`navigator.usb`), USB not blocked by a
 *   permissions policy / browser setting, and, for the Pixel installer only, WebCrypto Ed25519
 *   (the probe verifies a fixed RFC 8032 test vector; packages/ghostbee-installer `hasEd25519`);
 *   soft (works, with a note): the Fullscreen API (the tool then fills the page) and Screen Wake
 *   Lock (the user keeps the screen on).
 *
 * The UI (BrowserSupport.astro + browser-support-ui.ts) lists supported browsers and why.
 */

export type HardReason = 'insecure' | 'no-webusb' | 'usb-blocked' | 'no-ed25519';
export type SoftReason = 'no-fullscreen' | 'no-wakelock';

export interface Support {
  ok: boolean;
  hard: HardReason[];
  soft: SoftReason[];
}

interface PolicyLike {
  allowsFeature?(feature: string): boolean;
}

/** What the detection reads; the real browser by default, a fake in tests. */
export interface SupportEnv {
  isSecureContext: boolean;
  usb?: { getDevices?(): Promise<unknown[]> } | null;
  wakeLock?: unknown;
  fullscreenEnabled?: boolean;
  /** `document.permissionsPolicy` (or the older `document.featurePolicy`). */
  policy?: PolicyLike | null;
  subtle?: SubtleCrypto;
}

export function browserEnv(): SupportEnv {
  const nav = navigator as Navigator & { usb?: SupportEnv['usb']; wakeLock?: unknown };
  const doc = document as Document & { permissionsPolicy?: PolicyLike; featurePolicy?: PolicyLike };
  return {
    isSecureContext: window.isSecureContext === true,
    usb: 'usb' in nav ? nav.usb : undefined,
    wakeLock: nav.wakeLock,
    fullscreenEnabled: doc.fullscreenEnabled === true,
    policy: doc.permissionsPolicy ?? doc.featurePolicy ?? null,
    subtle: globalThis.crypto?.subtle,
  };
}

export interface DetectOptions {
  /** The Ed25519 probe (the Pixel installer passes `hasEd25519`); omitted: not required. */
  ed25519?: (subtle: SubtleCrypto | undefined) => Promise<boolean>;
}

/** Whether USB is blocked although `navigator.usb` exists (policy, setting, shield, extension). */
async function usbBlocked(env: SupportEnv): Promise<boolean> {
  try {
    if (env.policy?.allowsFeature && env.policy.allowsFeature('usb') === false) return true;
  } catch {
    /* no policy API: keep checking */
  }
  if (typeof env.usb?.getDevices !== 'function') return false;
  try {
    await env.usb.getDevices();
    return false;
  } catch (e) {
    const name = (e as { name?: string })?.name ?? '';
    return name === 'SecurityError' || name === 'NotAllowedError';
  }
}

export async function detectSupport(
  opts: DetectOptions = {},
  env: SupportEnv = browserEnv(),
): Promise<Support> {
  const hard: HardReason[] = [];
  const soft: SoftReason[] = [];
  if (!env.isSecureContext) hard.push('insecure');
  if (!env.usb) hard.push('no-webusb');
  else if (await usbBlocked(env)) hard.push('usb-blocked');
  if (opts.ed25519 && !(await opts.ed25519(env.subtle).catch(() => false))) hard.push('no-ed25519');
  if (!env.fullscreenEnabled) soft.push('no-fullscreen');
  if (!env.wakeLock) soft.push('no-wakelock');
  return { ok: hard.length === 0, hard, soft };
}
