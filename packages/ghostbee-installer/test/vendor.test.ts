import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UPSTREAM } from '../src/upstream';

const root = join(import.meta.dirname, '..');
const sha256 = (p: string) =>
  createHash('sha256')
    .update(readFileSync(join(root, p)))
    .digest('hex');

describe('vendored upstream files are exactly the pinned ones', () => {
  it('web-install.js reference copy', () => {
    expect(sha256('vendor/upstream/web-install.js')).toBe(UPSTREAM.webInstaller.sha256);
  });
  it.each(Object.entries(UPSTREAM.fastboot.files))('fastboot %s', (file, hash) => {
    expect(sha256(`vendor/fastboot/ffe7e270/${file}`)).toBe(hash);
  });
  it.each(Object.entries(UPSTREAM.nobleHashes.files))('noble-hashes %s', (file, hash) => {
    expect(sha256(`vendor/noble-hashes/${file}`)).toBe(hash);
  });
  it('the official installer imports the same fastboot build path', () => {
    const src = readFileSync(join(root, 'vendor/upstream/web-install.js'), 'utf8');
    expect(src).toContain('import * as fastboot from "./fastboot/ffe7e270/fastboot.min.mjs";');
    expect(UPSTREAM.fastboot.commit.startsWith('ffe7e270')).toBe(true);
  });
  it('LICENSE keeps every upstream notice', () => {
    const l = readFileSync(join(root, 'LICENSE'), 'utf8');
    expect(l).toContain('Copyright © 2014-2026 GrapheneOS');
    expect(l).toContain('Copyright (c) 2021 Danny Lin');
    expect(l).toContain('Gildas Lormeau');
    expect(l).toContain('Vitaly Puzrin');
    expect(l).toContain('Paul Miller');
  });
});
