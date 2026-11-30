import { describe, expect, it } from 'vitest';
import {
  assertReleasesUrl,
  checkReleasePolicy,
  factoryUrls,
  minimumFor,
  parseChannelMetadata,
  RELEASE_FLOOR,
  versionDate,
} from '../src/release';

const now = new Date('2026-11-29T12:00:00Z');
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'no error';
};

describe('channel metadata', () => {
  it('parses the real format', () => {
    const i = parseChannelMetadata('2026111800 1794968526 stallion stable\n', 'stallion');
    expect(i).toEqual({
      codename: 'stallion',
      version: '2026111800',
      timestamp: 1794968526,
      channel: 'stable',
    });
    expect(factoryUrls('stallion', i.version)).toEqual({
      zip: 'https://releases.grapheneos.org/stallion-install-2026111800.zip',
      sig: 'https://releases.grapheneos.org/stallion-install-2026111800.zip.sig',
    });
  });
  it.each([
    ['2026111800 1794968526 oriole stable', 'other device'],
    ['2026111800 1794968526 stallion beta', 'beta channel'],
    ['2026111800 1794968526 stallion alpha', 'alpha channel'],
    ['2026111800  1794968526 stallion stable', 'double space'],
    ['2026111800 1794968526 stallion', 'missing channel'],
    ['202611180 1794968526 stallion stable', 'short version'],
    ['2026139900 1794968526 stallion stable', 'not a date'],
    ['../evil 1794968526 stallion stable', 'path'],
    ['2026111800 1794968526 stallion stable\n2026111801 1 stallion stable', 'two lines'],
    ['<html>', 'html'],
  ])('refuses %j (%s)', (text) => {
    expect(code(() => parseChannelMetadata(text, 'stallion'))).toBe('release.metadata');
  });
  it('versionDate', () => {
    expect(versionDate('2026111800')?.toISOString()).toBe('2026-11-18T00:00:00.000Z');
    expect(versionDate('2026023000')).toBeNull();
  });
});

describe('minimum version (anti-rollback) and age', () => {
  const info = (version: string, ts = 1794968526) => ({
    codename: 'oriole' as const,
    version,
    timestamp: ts,
    channel: 'stable' as const,
  });
  it('accepts the current stable', () => {
    expect(() =>
      checkReleasePolicy(info('2026111800'), { minVersion: '2026111800', now }),
    ).not.toThrow();
    expect(() =>
      checkReleasePolicy(info('2026112500'), { minVersion: '2026111800', now }),
    ).not.toThrow();
  });
  it('refuses anything older than the minimum (current stable minus 0)', () => {
    expect(
      code(() => checkReleasePolicy(info('2026111702'), { minVersion: '2026111800', now })),
    ).toBe('release.belowMinimum');
    expect(
      code(() => checkReleasePolicy(info('2025010100'), { minVersion: '2026111800', now })),
    ).toBe('release.belowMinimum');
  });
  it('refuses a release older than the max age even above the minimum', () => {
    expect(
      code(() => checkReleasePolicy(info('2026080100'), { minVersion: '2026010100', now })),
    ).toBe('release.tooOld');
  });
  it('refuses a release from the future', () => {
    expect(
      code(() => checkReleasePolicy(info('2027010100'), { minVersion: '2026111800', now })),
    ).toBe('release.future');
    expect(
      code(() =>
        checkReleasePolicy(info('2026111800', 1830000000), { minVersion: '2026111800', now }),
      ),
    ).toBe('release.future');
  });
  it('the status minimum can only raise the built-in floor', () => {
    expect(minimumFor('2026112500')).toBe('2026112500');
    expect(minimumFor('2020010100')).toBe(RELEASE_FLOOR);
    expect(minimumFor(undefined)).toBe(RELEASE_FLOOR);
    expect(minimumFor('garbage')).toBe(RELEASE_FLOOR);
  });
});

describe('origin', () => {
  it('only releases.grapheneos.org', () => {
    expect(() => assertReleasesUrl('https://releases.grapheneos.org/x.zip')).not.toThrow();
    for (const u of [
      'https://releases.grapheneos.org.evil.io/x',
      'http://releases.grapheneos.org/x',
      'https://ghostbee.io/x',
      'https://grapheneos.org/x',
      'nope',
    ]) {
      expect(code(() => assertReleasesUrl(u))).toBe('release.origin');
    }
  });
});
