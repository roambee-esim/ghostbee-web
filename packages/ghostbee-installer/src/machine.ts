/**
 * Session facts and the guards that decide which action is allowed. Pure functions, so the rules
 * are tested on their own (test/machine.test.ts):
 *  - flashing needs a supported, unlocked device AND a release whose signature and board were
 *    verified in this session for this exact device and file;
 *  - locking needs ALL of: (a) a flash that finished without any error in this session,
 *    (b) of the file that passed the signature check, (c) the same `product` as flashed,
 *    (d) `unlocked=yes` read from the device right now. It is never automatic.
 */
import type { Codename } from './devices';
import type { ChannelInfo } from './release';

export interface Verified {
  fileName: string;
  product: Codename;
  sha512: string;
}

export interface Facts {
  product: Codename | null;
  unlocked: boolean | null;
  release: ChannelInfo | null;
  fileName: string | null;
  downloaded: boolean;
  verified: Verified | null;
  flash: 'none' | 'running' | 'ok' | 'failed';
  flashedFile: string | null;
  flashedProduct: Codename | null;
  lockTriggered: boolean;
  busy: string | null;
}

export const initialFacts = (): Facts => ({
  product: null,
  unlocked: null,
  release: null,
  fileName: null,
  downloaded: false,
  verified: null,
  flash: 'none',
  flashedFile: null,
  flashedProduct: null,
  lockTriggered: false,
  busy: null,
});

export const canUnlock = (f: Facts): boolean =>
  f.busy === null && f.product !== null && f.unlocked === false && f.flash !== 'running';

export const canDownload = (f: Facts): boolean =>
  f.busy === null && f.product !== null && f.flash !== 'running';

export const canFlash = (f: Facts): boolean =>
  f.busy === null &&
  f.product !== null &&
  f.unlocked === true &&
  f.downloaded &&
  f.verified !== null &&
  f.verified.product === f.product &&
  f.verified.fileName === f.fileName;

/** `now` = values read from the device immediately before locking. */
export function canLock(
  f: Facts,
  now: { product: string | null; unlocked: boolean | null } = f,
): boolean {
  return (
    f.busy === null &&
    !f.lockTriggered &&
    f.flash === 'ok' && // (a)
    f.verified !== null &&
    f.flashedFile !== null &&
    f.flashedFile === f.verified.fileName && // (b)
    f.flashedProduct !== null &&
    now.product === f.flashedProduct && // (c)
    now.unlocked === true // (d)
  );
}
