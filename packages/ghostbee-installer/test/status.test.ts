import { describe, expect, it } from 'vitest';
import { SUPPORTED_DEVICES } from '../src/devices';
import { ALLOWED_SIGNERS_LINE } from '../src/key';
import { buildStatus, evaluateStatus } from '../src/status';
import { UPSTREAM } from '../src/upstream';

const now = new Date('2026-11-29T12:00:00Z');
const channels = Object.fromEntries(
  SUPPORTED_DEVICES.map((c) => [c, `2026111800 1794968526 ${c} stable\n`]),
);
const good = () =>
  buildStatus({
    upstreamWebInstallSha256: UPSTREAM.webInstaller.sha256,
    allowedSigners: `${ALLOWED_SIGNERS_LINE}\n`,
    channels,
    now,
  });

describe('kill switch: build side', () => {
  it('enabled when upstream and key are unchanged', () => {
    const s = good();
    expect(s.enabled).toBe(true);
    expect(s.reasons).toEqual([]);
    expect(Object.keys(s.minVersion)).toHaveLength(21);
    expect(s.minVersion.oriole).toBe('2026111800');
  });
  it('off when upstream web-install.js changed', () => {
    const s = buildStatus({
      upstreamWebInstallSha256: 'f'.repeat(64),
      allowedSigners: ALLOWED_SIGNERS_LINE,
      channels,
      now,
    });
    expect(s.enabled).toBe(false);
    expect(s.reasons).toContain('upstreamChanged');
  });
  it('off when upstream cannot be fetched', () => {
    expect(
      buildStatus({
        upstreamWebInstallSha256: null,
        allowedSigners: ALLOWED_SIGNERS_LINE,
        channels,
        now,
      }).reasons,
    ).toContain('upstreamUnreachable');
  });
  it('off when the signing key changed (no automatic key rotation)', () => {
    const s = buildStatus({
      upstreamWebInstallSha256: UPSTREAM.webInstaller.sha256,
      allowedSigners: 'contact@grapheneos.org ssh-ed25519 AAAAOTHER',
      channels,
      now,
    });
    expect(s.enabled).toBe(false);
    expect(s.reasons).toContain('keyChanged');
    expect(s.upstream.signingKey).toBe('changed');
  });
  it('manual override', () => {
    expect(
      buildStatus({
        upstreamWebInstallSha256: UPSTREAM.webInstaller.sha256,
        allowedSigners: ALLOWED_SIGNERS_LINE,
        channels,
        now,
        forceOff: true,
      }).reasons,
    ).toEqual(['manual']);
  });
  it('a device without readable channel metadata gets no minimum', () => {
    const s = buildStatus({
      upstreamWebInstallSha256: UPSTREAM.webInstaller.sha256,
      allowedSigners: ALLOWED_SIGNERS_LINE,
      channels: { ...channels, oriole: null, raven: '<html>' },
      now,
    });
    expect(s.minVersion.oriole).toBeUndefined();
    expect(s.minVersion.raven).toBeUndefined();
  });
});

describe('kill switch: page side', () => {
  it('available for a fresh, enabled, matching file', () => {
    const v = evaluateStatus(JSON.parse(JSON.stringify(good())), now);
    expect(v.available).toBe(true);
  });
  it.each([
    [null, 'missing'],
    ['text', 'missing'],
    [{}, 'schema'],
    [{ ...good(), schema: 2 }, 'schema'],
    [
      { ...good(), engine: { ...good().engine, webInstallSha256: '0'.repeat(64) } },
      'engineMismatch',
    ],
    [{ ...good(), keyFingerprint: 'SHA256:other' }, 'engineMismatch'],
    [{ ...good(), enabled: false, reasons: ['upstreamChanged'] }, 'upstreamChanged'],
    [{ ...good(), checkedAt: '2026-11-01T00:00:00Z' }, 'stale'],
    [{ ...good(), checkedAt: 'garbage' }, 'stale'],
    [{ ...good(), checkedAt: '2027-01-01T00:00:00Z' }, 'stale'],
  ])('unavailable for %j', (json, reason) => {
    const v = evaluateStatus(json, now);
    expect(v.available).toBe(false);
    if (!v.available) expect(v.reasons).toContain(reason);
  });
});
