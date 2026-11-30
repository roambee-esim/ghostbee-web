/** Build-time kill switch (src/lib/installer-status.ts) with a mocked network. */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SUPPORTED_DEVICES, UPSTREAM } from '@ghostbee/ghostbee-installer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const upstreamSrc = readFileSync(
  require.resolve('@ghostbee/ghostbee-installer/vendor/upstream/web-install.js'),
  'utf8',
);
const SIGNERS =
  'contact@grapheneos.org ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIUg/m5CoP83b0rfSCzYSVA4cw4ir49io5GPoxbgxdJE\n';

function net(over: Record<string, string | null> = {}) {
  return vi.fn(async (url: string) => {
    const body =
      url in over
        ? over[url]
        : url === UPSTREAM.webInstaller.rawMainUrl
          ? upstreamSrc
          : url.endsWith('/allowed_signers')
            ? SIGNERS
            : `2026111800 1794968526 ${url.split('/').pop()?.replace('-stable', '')} stable\n`;
    return body === null ? new Response('no', { status: 404 }) : new Response(body);
  });
}
async function status(fetchMock: ReturnType<typeof net>, env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const m = await import('../src/lib/installer-status');
  return m.installerStatus();
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('installer-status.json (kill switch)', () => {
  it('enabled when upstream web-install.js and the key are unchanged', async () => {
    const s = await status(net());
    expect(s.enabled).toBe(true);
    expect(Object.keys(s.minVersion)).toEqual([...SUPPORTED_DEVICES]);
  });
  it('off, with a warning, when upstream web-install.js changed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await status(
      net({ [UPSTREAM.webInstaller.rawMainUrl]: `${upstreamSrc}\n// changed` }),
    );
    expect(s.enabled).toBe(false);
    expect(s.reasons).toContain('upstreamChanged');
    expect(warn).toHaveBeenCalled();
  });
  it('off when the signing key changed or cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      (
        await status(
          net({ 'https://releases.grapheneos.org/allowed_signers': 'x ssh-ed25519 AAAA' }),
        )
      ).reasons,
    ).toContain('keyChanged');
    expect(
      (await status(net({ 'https://releases.grapheneos.org/allowed_signers': null }))).reasons,
    ).toContain('keyUnreachable');
  });
  it('off offline (no network used)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = net();
    expect((await status(f, { GHOST_INSTALLER_OFFLINE: '1' })).enabled).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it('off by hand', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await status(net(), { GHOST_INSTALLER_OFF: '1' })).reasons).toEqual(['manual']);
  });
});
