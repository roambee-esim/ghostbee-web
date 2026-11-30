import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEVICE_NAMES, isSupported, SUPPORTED_DEVICES } from '../src/devices';
import { upstreamDeviceList } from '../src/upstream';

const upstream = readFileSync(
  join(import.meta.dirname, '../vendor/upstream/web-install.js'),
  'utf8',
);

describe('codename allowlist', () => {
  it('is exactly the official installer list (21 codenames, same order)', () => {
    expect(SUPPORTED_DEVICES).toHaveLength(21);
    expect([...SUPPORTED_DEVICES]).toEqual(upstreamDeviceList(upstream));
  });
  it('has a model name for every codename', () => {
    for (const c of SUPPORTED_DEVICES) expect(DEVICE_NAMES[c]).toMatch(/^Pixel /);
    expect(DEVICE_NAMES.stallion).toBe('Pixel 10a');
    expect(DEVICE_NAMES.tangorpro).toBe('Pixel Tablet');
  });
  it('accepts only exact codenames', () => {
    expect(isSupported('oriole')).toBe(true);
    for (const bad of [
      'Oriole',
      ' oriole',
      'oriole ',
      'sunfish',
      'redfin',
      'coral',
      '',
      null,
      undefined,
      'oriole|raven',
    ]) {
      expect(isSupported(bad as string)).toBe(false);
    }
  });
  it('upstreamDeviceList returns null on a changed source', () => {
    expect(upstreamDeviceList('const devices = ["a"]')).toBeNull();
  });
});
