import { describe, expect, it } from 'vitest';
import { canFlash, canLock, canUnlock, type Facts, initialFacts } from '../src/machine';

const flashed = (): Facts => ({
  ...initialFacts(),
  product: 'oriole',
  unlocked: true,
  fileName: 'oriole-install-2026111800.zip',
  downloaded: true,
  verified: { fileName: 'oriole-install-2026111800.zip', product: 'oriole', sha512: 'x' },
  flash: 'ok',
  flashedFile: 'oriole-install-2026111800.zip',
  flashedProduct: 'oriole',
});

describe('state machine guards', () => {
  it('lock only after a verified, error-free flash of the same device, unlocked', () => {
    expect(canLock(flashed(), { product: 'oriole', unlocked: true })).toBe(true);
  });
  it('(a) no lock without a completed flash', () => {
    expect(canLock(initialFacts(), { product: 'oriole', unlocked: true })).toBe(false);
    expect(canLock({ ...flashed(), flash: 'failed' }, { product: 'oriole', unlocked: true })).toBe(
      false,
    );
    expect(canLock({ ...flashed(), flash: 'running' }, { product: 'oriole', unlocked: true })).toBe(
      false,
    );
    expect(canLock({ ...flashed(), flash: 'none' }, { product: 'oriole', unlocked: true })).toBe(
      false,
    );
  });
  it('(b) no lock when the flashed file is not the verified one', () => {
    expect(canLock({ ...flashed(), verified: null }, { product: 'oriole', unlocked: true })).toBe(
      false,
    );
    expect(
      canLock(
        { ...flashed(), flashedFile: 'oriole-install-2026111700.zip' },
        { product: 'oriole', unlocked: true },
      ),
    ).toBe(false);
  });
  it('(c) no lock on another device', () => {
    expect(canLock(flashed(), { product: 'raven', unlocked: true })).toBe(false);
    expect(canLock(flashed(), { product: null, unlocked: true })).toBe(false);
  });
  it('(d) no lock unless unlocked=yes right now', () => {
    expect(canLock(flashed(), { product: 'oriole', unlocked: false })).toBe(false);
    expect(canLock(flashed(), { product: 'oriole', unlocked: null })).toBe(false);
  });
  it('no second lock, no lock while busy', () => {
    expect(
      canLock({ ...flashed(), lockTriggered: true }, { product: 'oriole', unlocked: true }),
    ).toBe(false);
    expect(canLock({ ...flashed(), busy: 'flash' }, { product: 'oriole', unlocked: true })).toBe(
      false,
    );
  });
  it('flash needs unlocked + verified for this device and file', () => {
    expect(canFlash(flashed())).toBe(true);
    expect(canFlash({ ...flashed(), unlocked: false })).toBe(false);
    expect(canFlash({ ...flashed(), verified: null })).toBe(false);
    expect(canFlash({ ...flashed(), fileName: 'oriole-install-2026112000.zip' })).toBe(false);
    expect(canFlash({ ...flashed(), product: 'raven' })).toBe(false);
  });
  it('unlock only when locked', () => {
    expect(canUnlock({ ...initialFacts(), product: 'oriole', unlocked: false })).toBe(true);
    expect(canUnlock({ ...initialFacts(), product: 'oriole', unlocked: true })).toBe(false);
  });
});
