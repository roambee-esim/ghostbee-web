/**
 * Flow tests with a mocked WebUSB fastboot device and a mocked network. The only thing swapped
 * is the built-in key (for a throwaway test key), because nobody but GrapheneOS can sign with
 * theirs; production code has no way to change it.
 */
import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const k = vi.hoisted(() => ({ blob: new Uint8Array() as Uint8Array }));
vi.mock('../src/key', async (orig) => {
  const m = await orig<typeof import('../src/key')>();
  return { ...m, factoryKeyBlob: () => k.blob };
});

import { Installer, type LogEvent, toInstallerError } from '../src/engine';
import { withRelease } from '../src/fastboot';
import { FailError, factoryZip, makeKey, makeSshsig, mockDevice, mockNet } from './helpers';

const key = makeKey();
k.blob = key.blob;
const now = () => new Date('2026-11-29T12:00:00Z');
const R = 'https://releases.grapheneos.org';
const V = '2026111800';

function setup(
  opts: {
    product?: string;
    unlocked?: string;
    zipFor?: string;
    board?: string;
    stable?: string;
    sigKey?: ReturnType<typeof makeKey>;
    minVersion?: Record<string, string>;
  } = {},
) {
  const product = opts.product ?? 'oriole';
  const zip = factoryZip(opts.zipFor ?? product, V, opts.board ?? opts.zipFor ?? product);
  const sig = makeSshsig(opts.sigKey ?? key, zip);
  const device = mockDevice({ product, unlocked: opts.unlocked ?? 'no' });
  const net = mockNet({
    [`${R}/${product}-stable`]: opts.stable ?? `${V} 1794968526 ${product} stable\n`,
    [`${R}/${product}-install-${V}.zip`]: zip,
    [`${R}/${product}-install-${V}.zip.sig`]: sig,
  });
  const logs: LogEvent[] = [];
  const inst = new Installer({
    device,
    isFastbootFail: (e) => e instanceof FailError,
    net,
    subtle: webcrypto.subtle as SubtleCrypto,
    minVersion: opts.minVersion ?? { [product]: V },
    now,
    onLog: (e) => logs.push(e),
  });
  const line = (code: string) => logs.filter((l) => l.code === code);
  return { inst, device, net, logs, line };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'no error';
};
const yes = { confirmed: true } as const;

describe('installer flow (mock WebUSB)', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('happy path: connect → unlock → release → download + verify → flash → lock', async () => {
    const { inst, device, line, net } = t;
    expect(await inst.connect()).toEqual({ product: 'oriole', unlocked: false });
    expect(await inst.unlock(yes)).toBe('triggered');
    await inst.refresh();
    expect(inst.facts.unlocked).toBe(true);
    await inst.selectRelease();
    await inst.download();
    expect(inst.facts.verified?.fileName).toBe(`oriole-install-${V}.zip`);
    await inst.flash(yes);
    expect(device.flashed).toEqual([{ size: expect.any(Number), wipe: true }]);
    await inst.lock(yes);
    expect(device.commands.filter((c) => !c.startsWith('getvar'))).toEqual([
      'flashing get_unlock_ability',
      'flashing unlock',
      'flashFactoryZip',
      'flashing lock',
    ]);
    // every real step logged; signature checked twice (after download and right before flash)
    expect(line('sig.ok')).toHaveLength(2);
    expect(line('sig.ok')[0]!.params.key).toBe('AhgH…FwM');
    expect(line('board.ok')[0]!.params).toEqual({ board: 'oriole', product: 'oriole' });
    expect(line('flash.ok')[0]!.tag).toBe('PASS');
    expect(line('flash.step').length).toBeGreaterThan(0);
    expect(net.requests.every((u) => u.startsWith(`${R}/`))).toBe(true);
  });

  it('skips unlocking an unlocked bootloader (upstream behaviour)', async () => {
    const s = setup({ unlocked: 'yes' });
    await s.inst.connect();
    expect(await s.inst.unlock(yes)).toBe('already');
    expect(s.device.commands).not.toContain('flashing unlock');
  });

  it('refuses an unsupported device before any command', async () => {
    const s = setup({ product: 'sunfish' });
    expect(await codeOf(s.inst.connect())).toBe('device.unsupported');
    expect(s.device.commands.filter((c) => !c.startsWith('getvar'))).toEqual([]);
  });

  it('stops when unlocking is not allowed (OEM unlocking off / carrier)', async () => {
    t.device.ability = '0';
    await t.inst.connect();
    expect(await codeOf(t.inst.unlock(yes))).toBe('device.cannotUnlock');
    expect(t.device.commands).not.toContain('flashing unlock');
  });

  it('reports a rejected unlock on the phone', async () => {
    t.device.rejectUnlock = true;
    await t.inst.connect();
    expect(await codeOf(t.inst.unlock(yes))).toBe('device.unlockRejected');
  });

  it('destructive steps need an explicit confirmation', async () => {
    await t.inst.connect();
    expect(await codeOf(t.inst.unlock({} as never))).toBe('state.notConfirmed');
    expect(await codeOf(t.inst.unlock({ confirmed: 'yes' } as never))).toBe('state.notConfirmed');
    t.device.vars.unlocked = 'yes';
    await t.inst.refresh();
    await t.inst.selectRelease();
    await t.inst.download();
    expect(await codeOf(t.inst.flash({} as never))).toBe('state.notConfirmed');
    expect(t.device.commands).not.toContain('flashFactoryZip');
  });

  it('no lock without a verified flash', async () => {
    t.device.vars.unlocked = 'yes';
    await t.inst.connect();
    expect(await codeOf(t.inst.lock(yes))).toBe('state.lockNotAllowed');
    await t.inst.selectRelease();
    await t.inst.download();
    expect(await codeOf(t.inst.lock(yes))).toBe('state.lockNotAllowed');
    expect(t.device.commands).not.toContain('flashing lock');
  });

  it('no lock after a failed flash', async () => {
    t.device.vars.unlocked = 'yes';
    t.device.failFlash = true;
    await t.inst.connect();
    await t.inst.selectRelease();
    await t.inst.download();
    expect(await codeOf(t.inst.flash(yes))).toBe('flash.failed');
    expect(t.inst.facts.flash).toBe('failed');
    expect(await codeOf(t.inst.lock(yes))).toBe('state.lockNotAllowed');
    expect(t.device.commands).not.toContain('flashing lock');
  });

  it('no lock if another device is connected or the bootloader is no longer unlocked', async () => {
    t.device.vars.unlocked = 'yes';
    await t.inst.connect();
    await t.inst.selectRelease();
    await t.inst.download();
    await t.inst.flash(yes);
    t.device.vars.product = 'raven';
    expect(await codeOf(t.inst.lock(yes))).toBe('state.lockNotAllowed');
    t.device.vars.product = 'oriole';
    t.device.vars.unlocked = 'no';
    expect(await codeOf(t.inst.lock(yes))).toBe('state.lockNotAllowed');
    expect(t.device.commands).not.toContain('flashing lock');
  });

  it('refuses to flash a locked bootloader', async () => {
    await t.inst.connect();
    await t.inst.selectRelease();
    await t.inst.download();
    expect(await codeOf(t.inst.flash(yes))).toBe('state.notVerified');
    expect(t.device.commands).not.toContain('flashFactoryZip');
  });

  it('refuses an image for another board', async () => {
    const s = setup({ unlocked: 'yes', board: 'raven' });
    await s.inst.connect();
    await s.inst.selectRelease();
    expect(await codeOf(s.inst.download())).toBe('zip.boardMismatch');
    expect(s.inst.facts.verified).toBeNull();
    expect(await codeOf(s.inst.flash(yes))).toBe('state.notVerified');
    expect(s.device.commands).not.toContain('flashFactoryZip');
  });

  it('refuses an image signed by another key', async () => {
    const s = setup({ unlocked: 'yes', sigKey: makeKey() });
    await s.inst.connect();
    await s.inst.selectRelease();
    expect(await codeOf(s.inst.download())).toBe('sig.key');
    expect(await codeOf(s.inst.flash(yes))).toBe('state.notVerified');
  });

  it('refuses a release older than the minimum (anti-rollback)', async () => {
    const s = setup({ unlocked: 'yes', minVersion: { oriole: '2026112500' } });
    await s.inst.connect();
    expect(await codeOf(s.inst.selectRelease())).toBe('release.belowMinimum');
    expect(s.net.requests.some((u) => u.endsWith('.zip'))).toBe(false);
  });

  it('refuses a device without a minimum in the status file (fail closed)', async () => {
    const s = setup({ unlocked: 'yes', minVersion: {} });
    await s.inst.connect();
    expect(await codeOf(s.inst.selectRelease())).toBe('status.noMinimum');
  });

  it('refuses metadata for another device or channel', async () => {
    const s = setup({ stable: `${V} 1794968526 raven stable\n` });
    await s.inst.connect();
    expect(await codeOf(s.inst.selectRelease())).toBe('release.metadata');
  });

  it('refuses a response that came from another origin', async () => {
    const s = setup({ unlocked: 'yes' });
    const net = mockNet(
      { [`${R}/oriole-stable`]: `${V} 1794968526 oriole stable\n` },
      { [`${R}/oriole-stable`]: 'https://mirror.example/oriole-stable' },
    );
    const inst = new Installer({
      device: s.device,
      isFastbootFail: () => false,
      net,
      subtle: webcrypto.subtle as SubtleCrypto,
      minVersion: { oriole: V },
      now,
    });
    await inst.connect();
    expect(await codeOf(inst.selectRelease())).toBe('release.origin');
  });

  it('cancels a pending OTA before flashing (upstream)', async () => {
    t.device.vars.unlocked = 'yes';
    t.device.vars['snapshot-update-status'] = 'snapshotted';
    await t.inst.connect();
    await t.inst.selectRelease();
    await t.inst.download();
    await t.inst.flash(yes);
    const c = t.device.commands;
    expect(c.indexOf('snapshot-update:cancel')).toBeGreaterThan(-1);
    expect(c.indexOf('snapshot-update:cancel')).toBeLessThan(c.indexOf('flashFactoryZip'));
  });

  it('one action at a time, safeToLeave false while busy', async () => {
    t.device.vars.unlocked = 'yes';
    await t.inst.connect();
    await t.inst.selectRelease();
    const p = t.inst.download();
    expect(t.inst.safeToLeave).toBe(false);
    expect(await codeOf(t.inst.selectRelease())).toBe('state.busy');
    await p;
    expect(t.inst.safeToLeave).toBe(true);
  });

  it('a different phone resets the session', async () => {
    t.device.vars.unlocked = 'yes';
    await t.inst.connect();
    await t.inst.selectRelease();
    await t.inst.download();
    t.device.vars.product = 'raven';
    expect(await codeOf(t.inst.refresh())).toBe('device.changed');
    expect(t.inst.facts.verified).toBeNull();
  });
});

describe('toInstallerError', () => {
  const dom = (name: string, message = name) => Object.assign(new Error(message), { name });
  it('maps browser USB errors to stable codes', () => {
    expect(toInstallerError(dom('NotFoundError')).code).toBe('device.notSelected');
    expect(toInstallerError(dom('SecurityError', 'disallowed by permissions policy')).code).toBe(
      'env.usbBlocked',
    );
    expect(toInstallerError(dom('NotAllowedError')).code).toBe('env.usbBlocked');
    expect(toInstallerError(dom('QuotaExceededError')).code).toBe('env.quota');
    expect(toInstallerError(dom('NetworkError')).code).toBe('io.failed');
    // another program (adb, Android Studio) holds the phone
    expect(toInstallerError(dom('NetworkError', 'Unable to claim interface.')).code).toBe(
      'device.busy',
    );
    expect(toInstallerError(dom('NetworkError', 'A transfer error has occurred.')).code).toBe(
      'io.failed',
    );
  });
});

describe('USB hand-off (release)', () => {
  it('closes the fastboot connection once nothing runs, and logs it', async () => {
    const t = setup();
    const release = vi.fn(async () => {});
    Object.assign(t.device, { release });
    await t.inst.connect();
    await t.inst.release();
    expect(release).toHaveBeenCalledOnce();
    expect(t.line('usb.released')).toHaveLength(1);
    // the facts survive the hand-off
    expect(t.inst.facts.product).toBe('oriole');
  });
  it('is refused while a step runs', async () => {
    const t = setup();
    const release = vi.fn(async () => {});
    Object.assign(t.device, { release });
    const p = t.inst.connect();
    expect(await codeOf(t.inst.release())).toBe('state.busy');
    await p;
    expect(release).not.toHaveBeenCalled();
  });
  it('is a no-op for a device without release()', async () => {
    const t = setup();
    await t.inst.release();
    expect(t.line('usb.released')).toHaveLength(0);
  });
});

describe('withRelease (fastboot.js wrapper)', () => {
  const fake = () => {
    const usb = {
      opened: true,
      releaseInterface: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const dev = {
      device: usb as typeof usb | null,
      validated: 0,
      async _validateAndConnectDevice() {
        this.validated++;
      },
      async connect() {
        await this._validateAndConnectDevice();
      },
    };
    return { dev, usb };
  };
  it('closes the device and ignores devices that connect later', async () => {
    const { dev, usb } = fake();
    const w = withRelease(dev);
    await w.release();
    expect(usb.releaseInterface).toHaveBeenCalledWith(0);
    expect(usb.close).toHaveBeenCalledOnce();
    expect(w.device).toBeNull();
    // fastboot.js's global "connect" listener: sets device, then validates
    w.device = { ...usb };
    await w._validateAndConnectDevice();
    expect(w.validated).toBe(0);
    expect(w.device).toBeNull();
  });
  it('connect() attaches again after a release', async () => {
    const { dev } = fake();
    const w = withRelease(dev);
    await w.release();
    await w.connect();
    expect(w.validated).toBe(1);
  });
  it('survives a device that is already gone', async () => {
    const { dev, usb } = fake();
    usb.releaseInterface.mockRejectedValue(new Error('gone'));
    usb.close.mockRejectedValue(new Error('gone'));
    await expect(withRelease(dev).release()).resolves.toBeUndefined();
  });
});
