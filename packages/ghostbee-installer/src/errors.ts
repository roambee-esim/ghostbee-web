/**
 * Every refusal the engine can make has a stable code, so a UI can translate it and tests can
 * assert it. The engine never continues after an InstallerError: it fails closed.
 */
export type ErrorCode =
  // environment
  | 'env.noWebUsb'
  | 'env.noEd25519'
  | 'env.insecureContext'
  /** WebUSB exists but is blocked (permissions policy, browser setting, shield, extension). */
  | 'env.usbBlocked'
  // kill switch (installer-status.json)
  | 'status.unavailable'
  | 'status.noMinimum'
  // device
  | 'device.notConnected'
  /** Another program (often adb or Android Studio) holds the phone's USB interface. */
  | 'device.busy'
  | 'device.unsupported'
  | 'device.changed'
  | 'device.locked'
  | 'device.cannotUnlock'
  | 'device.unlockRejected'
  | 'device.lockRejected'
  // release selection
  | 'release.metadata'
  | 'release.belowMinimum'
  | 'release.tooOld'
  | 'release.future'
  | 'release.origin'
  | 'release.download'
  // signature (SSHSIG)
  | 'sig.armor'
  | 'sig.format'
  | 'sig.version'
  | 'sig.key'
  | 'sig.namespace'
  | 'sig.hash'
  | 'sig.algorithm'
  | 'sig.invalid'
  // zip content
  | 'zip.format'
  | 'zip.layout'
  | 'zip.boardMissing'
  | 'zip.boardMismatch'
  // state machine
  | 'state.notConfirmed'
  | 'state.notVerified'
  | 'state.busy'
  | 'state.lockNotAllowed'
  | 'flash.failed'
  // anything else (USB error, network, browser storage)
  | 'device.notSelected'
  | 'env.quota'
  | 'io.failed';

export class InstallerError extends Error {
  readonly code: ErrorCode;
  readonly params: Record<string, string | number>;

  constructor(
    code: ErrorCode,
    message: string,
    params: Record<string, string | number> = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'InstallerError';
    this.code = code;
    this.params = params;
  }
}

export const isInstallerError = (e: unknown): e is InstallerError => e instanceof InstallerError;
