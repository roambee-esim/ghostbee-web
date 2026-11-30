import { describe, expect, it } from 'vitest';
import { checkFactoryZip, listEntries, readTextEntry, requiredBoards } from '../src/zip';
import { factoryZip, makeZip, REAL_ANDROID_INFO } from './helpers';

const blob = (b: Buffer) => new Blob([new Uint8Array(b)]);
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'no error';
};

describe('android-info.txt board check', () => {
  it('parses the real tangorpro android-info.txt', () => {
    expect(requiredBoards(REAL_ANDROID_INFO())).toEqual(['tangorpro']);
    expect(requiredBoards('require board=a|b\r\nrequire version-bootloader=x\n')).toEqual([
      'a',
      'b',
    ]);
  });
  it('passes for the matching device', async () => {
    const z = blob(factoryZip('tangorpro', '2026111800'));
    await expect(
      checkFactoryZip(z, 'tangorpro-install-2026111800.zip', 'tangorpro'),
    ).resolves.toEqual({ prefix: 'tangorpro-install-2026111800', boards: ['tangorpro'] });
  });
  it('refuses a board mismatch', async () => {
    const z = blob(factoryZip('tangorpro', '2026111800'));
    expect(await codeOf(checkFactoryZip(z, 'tangorpro-install-2026111800.zip', 'oriole'))).toBe(
      'zip.boardMismatch',
    );
    const wrong = blob(factoryZip('oriole', '2026111800', 'raven'));
    expect(await codeOf(checkFactoryZip(wrong, 'oriole-install-2026111800.zip', 'oriole'))).toBe(
      'zip.boardMismatch',
    );
  });
  it('refuses a missing board line', async () => {
    const z = blob(
      makeZip([
        { name: 'oriole-install-1/android-info.txt', data: 'require version-bootloader=x\n' },
        { name: 'oriole-install-1/script.txt', data: '' },
      ]),
    );
    expect(await codeOf(checkFactoryZip(z, 'oriole-install-1.zip', 'oriole'))).toBe(
      'zip.boardMissing',
    );
  });
  it('refuses an unexpected layout (wrong top-level dir, no script.txt)', async () => {
    const z = blob(factoryZip('oriole', '2026111800'));
    expect(await codeOf(checkFactoryZip(z, 'oriole-install-2026111801.zip', 'oriole'))).toBe(
      'zip.layout',
    );
    const noScript = blob(
      makeZip([{ name: 'oriole-install-1/android-info.txt', data: 'require board=oriole\n' }]),
    );
    expect(await codeOf(checkFactoryZip(noScript, 'oriole-install-1.zip', 'oriole'))).toBe(
      'zip.layout',
    );
  });
  it('reads stored and deflated entries; refuses garbage', async () => {
    const z = blob(
      makeZip([
        { name: 'a.txt', data: 'stored', store: true },
        { name: 'b.txt', data: 'deflated' },
      ]),
    );
    const e = await listEntries(z);
    expect(await readTextEntry(z, e[0]!)).toBe('stored');
    expect(await readTextEntry(z, e[1]!)).toBe('deflated');
    expect(await codeOf(listEntries(new Blob(['not a zip'])))).toBe('zip.format');
  });
});
