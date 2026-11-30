import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { verifyApk } from '../src/components/appkit/apk-verify';
import {
  type AdbBridge,
  connect,
  type DirectApp,
  InstallError,
  installApps,
  installReason,
} from '../src/components/appkit/installer';
import { TAG, TerminalLog } from '../src/components/appkit/terminal';

/** The USB pipeline: real verifier, fake fetch + fake ADB bridge. */
const apk = new Uint8Array(
  readFileSync(new URL('./fixtures/appkit/rsa-v2v3.apk.fixture', import.meta.url)),
);
const CERT =
  'D5:B7:EE:AC:2F:56:43:5C:E8:B7:4F:7F:54:0D:36:3C:1E:22:3D:E6:50:0F:1A:92:E0:0A:A8:94:B5:8D:6A:F5';
const OTHER =
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53';
const t = (k: string, v: Record<string, string | number> = {}) =>
  `${k}${Object.keys(v).length ? ` ${JSON.stringify(v)}` : ''}`;
const app = (o: Partial<DirectApp> = {}): DirectApp => ({
  id: 'org.example.app',
  name: 'Example',
  version: '1.0',
  apkPath: '/api-apk/org.example.app',
  sourceHost: 'github.com',
  certs: [CERT],
  size: apk.length,
  sizeExact: true,
  ...o,
});
function setup(over: Partial<AdbBridge> = {}) {
  const log = new TerminalLog(() => 0);
  const bridge: AdbBridge = {
    connect: vi.fn(async (w: () => void) => {
      w();
      return { model: 'Pixel 9', release: '16', sdk: 36, abi: 'arm64-v8a' };
    }),
    install: vi.fn(async () => {}),
    installedVersion: vi.fn(async () => null),
    close: vi.fn(async () => {}),
    ...over,
  };
  const fetch = vi.fn(
    async () => new Response(apk.slice(), { headers: { 'content-length': String(apk.length) } }),
  );
  return {
    log,
    bridge,
    deps: { fetch, verify: verifyApk, bridge, log, t, size: (n: number) => `${n} B` },
  };
}
const lines = (log: TerminalLog) => log.lines.map((l) => `${l.status} ${l.text.split(' {')[0]}`);

describe('USB install pipeline', () => {
  it('logs fetch → size → signature checks → PASS → install, in this order', async () => {
    const { log, bridge, deps } = setup();
    await connect(deps);
    const r = await installApps([app()], deps);
    expect(r.installed).toEqual(['org.example.app']);
    expect(bridge.install).toHaveBeenCalledTimes(1);
    expect(lines(log)).toEqual([
      'RUN term.connect',
      'INFO term.authorize',
      'OK term.device',
      'RUN term.fetch',
      'OK term.size',
      'OK term.expected',
      'OK term.block',
      'OK term.signature',
      'OK term.digest',
      'OK term.cert',
      'OK term.signature',
      'OK term.digest',
      'OK term.cert',
      'PASS term.pass',
      'RUN term.install',
      'OK term.installed',
      'INFO term.summary',
    ]);
    expect(log.lines.map((l) => l.seq)).toEqual(log.lines.map((_, i) => i + 1));
    expect(log.text()).toContain(`${TAG.PASS} term.pass`);
  });

  it('a certificate mismatch fails closed: FAIL, no PASS, never installed', async () => {
    const { log, bridge, deps } = setup();
    const r = await installApps([app({ certs: [OTHER] })], deps);
    expect(r.failed).toEqual(['org.example.app']);
    expect(bridge.install).not.toHaveBeenCalled();
    expect(lines(log)).toContain('FAIL term.mismatch');
    expect(log.lines.some((l) => l.status === 'PASS')).toBe(false);
  });

  it('a changed file fails closed (digest), the next app still runs', async () => {
    const bad = apk.slice();
    bad[40] = (bad[40] as number) ^ 1;
    const { log, bridge, deps } = setup();
    deps.fetch
      .mockImplementationOnce(async () => new Response(bad))
      .mockImplementationOnce(async () => new Response(apk.slice()));
    const r = await installApps(
      [app({ id: 'a.bad', sizeExact: false }), app({ id: 'b.good' })],
      deps,
    );
    expect(r.failed).toEqual(['a.bad']);
    expect(r.installed).toEqual(['b.good']);
    expect(bridge.install).toHaveBeenCalledTimes(1);
    expect(log.lines.find((l) => l.group === 'a.bad' && l.status === 'FAIL')?.text).toMatch(
      /term.checkFail.*verifyErr.digest-mismatch/,
    );
  });

  it('a size that differs from the pinned release fails before the signature check', async () => {
    const { bridge, deps, log } = setup();
    const r = await installApps([app({ size: apk.length + 1 })], deps);
    expect(r.failed).toHaveLength(1);
    expect(bridge.install).not.toHaveBeenCalled();
    expect(lines(log)).toContain('FAIL term.sizeMismatch');
    expect(lines(log)).not.toContain('OK term.signature');
  });

  it('download errors and the size cap fail without installing', async () => {
    const { bridge, deps } = setup();
    deps.fetch.mockImplementationOnce(async () => new Response('no', { status: 502 }));
    expect((await installApps([app()], deps)).failed).toHaveLength(1);
    const r = await installApps([app()], { ...deps, maxBytes: 100 });
    expect(r.failed).toHaveLength(1);
    expect(bridge.install).not.toHaveBeenCalled();
  });

  it('skips apps without a direct download and apps whose fingerprint is not cross-checked', async () => {
    const { bridge, deps, log } = setup();
    const r = await installApps(
      [app({ id: 'x.none', apkPath: null }), app({ id: 'x.unv', certVerified: false })],
      deps,
    );
    expect(r.skipped).toEqual(['x.none', 'x.unv']);
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(bridge.install).not.toHaveBeenCalled();
    expect(lines(log)).toEqual(['WARN term.noDirect', 'WARN term.unverified', 'INFO term.summary']);
  });

  it('reports pm install failures with their reason, and the installed version first', async () => {
    const { deps, log } = setup({
      install: vi.fn(async () => {
        throw new InstallError(
          'INSTALL_FAILED_UPDATE_INCOMPATIBLE',
          'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: ...]',
        );
      }),
      installedVersion: vi.fn(async () => '0.9'),
    });
    const r = await installApps([app()], deps);
    expect(r.failed).toHaveLength(1);
    expect(lines(log)).toContain('INFO term.installedBefore');
    expect(log.lines.find((l) => l.status === 'FAIL')?.text).toContain(
      'installErr.INSTALL_FAILED_UPDATE_INCOMPATIBLE',
    );
  });

  it('maps pm output to reason codes', () => {
    expect(installReason('Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected]')).toBe(
      'INSTALL_FAILED_VERSION_DOWNGRADE',
    );
    expect(installReason('Failure [INSTALL_FAILED_SOMETHING_NEW]')).toBe('other');
    expect(installReason('')).toBe('other');
  });
});
