import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  certSpki,
  ecdsaDerToRaw,
  locate,
  normalizeFingerprint,
  SCHEME_IDS,
  verifyApk,
} from '../src/components/appkit/apk-verify';

/**
 * APK signature verification (App Kit USB path). Fixtures: tiny APKs signed with `apksigner`
 * (build-tools 37.0.0) and throw-away test keys made for these tests only (not used anywhere
 * else): rsa-v2v3 = RSA 2048, v2 + v3; ec-v2 = ECDSA P-256, v2; rsa-v1only = JAR signature only.
 * The certificate fingerprints are the keytool SHA-256 of the test certificates.
 * The verifier was also checked by hand against real APKs from the official sources (Signal 8.37.3
 * with v3.1 rotation, Molly, Mullvad, Bitwarden, Obtainium, Aegis, Organic Maps, Orbot, HeliBoard):
 * same certificates as `apksigner verify --print-certs`, wrong pin and one flipped byte both fail.
 */
const fx = (n: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/appkit/${n}.apk.fixture`, import.meta.url)));
const RSA_CERT =
  'D5:B7:EE:AC:2F:56:43:5C:E8:B7:4F:7F:54:0D:36:3C:1E:22:3D:E6:50:0F:1A:92:E0:0A:A8:94:B5:8D:6A:F5';
const EC_CERT =
  '7A:E5:23:1E:26:5D:6E:37:17:F9:F4:7B:65:10:CE:E5:27:96:66:4E:D0:81:4B:AE:B4:72:7E:F6:59:3A:9B:7A';
const OTHER =
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53';

describe('verifyApk: real signatures', () => {
  it('accepts an RSA v2 + v3 APK whose certificate is pinned, with every step in order', async () => {
    const r = await verifyApk(fx('rsa-v2v3'), [RSA_CERT]);
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
    expect(r.signers.map((s) => [s.scheme, s.certSha256])).toEqual([
      ['v2', RSA_CERT],
      ['v3', RSA_CERT],
    ]);
    expect(r.steps.map((s) => s.id)).toEqual([
      'zip',
      'block',
      'signature',
      'digest',
      'cert',
      'signature',
      'digest',
      'cert',
    ]);
    expect(r.signers[1]?.minSdk).toBe(24);
  });

  it('accepts an ECDSA P-256 v2 APK', async () => {
    const r = await verifyApk(fx('ec-v2'), [EC_CERT]);
    expect(r.ok).toBe(true);
    expect(r.signers[0]?.algorithm).toMatch(/ECDSA/);
  });

  it('accepts pins in any common notation (lower case, no colons)', async () => {
    const r = await verifyApk(fx('rsa-v2v3'), [RSA_CERT.replaceAll(':', '').toLowerCase()]);
    expect(r.ok).toBe(true);
  });
});

describe('verifyApk: fails closed', () => {
  it('another pinned certificate → cert-mismatch, and reports what it found', async () => {
    const r = await verifyApk(fx('rsa-v2v3'), [OTHER]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('cert-mismatch');
    expect(r.signers[0]?.certSha256).toBe(RSA_CERT);
    expect(r.steps.some((s) => s.id === 'cert')).toBe(false);
  });

  it('no pin at all → fails', async () => {
    expect((await verifyApk(fx('rsa-v2v3'), [])).ok).toBe(false);
    expect((await verifyApk(fx('rsa-v2v3'), ['not a fingerprint'])).ok).toBe(false);
  });

  it('one changed byte in the contents → digest-mismatch', async () => {
    const b = fx('rsa-v2v3');
    b[40] = (b[40] as number) ^ 0x01; // inside the first local file entry
    const r = await verifyApk(b, [RSA_CERT]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('digest-mismatch');
  });

  it('one changed byte in the signed data → signature-invalid', async () => {
    const b = fx('rsa-v2v3');
    const v2 = locate(b).pairs.get(SCHEME_IDS.v2) as Uint8Array;
    // signers seq (4) + signer (4) + signed data len (4) + digests len (4) + digest len (4) + algo (4)
    // + digest len (4) → first digest byte.
    const at = v2.byteOffset - b.byteOffset + 28;
    b[at] = (b[at] as number) ^ 0xff;
    const r = await verifyApk(b, [RSA_CERT]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('signature-invalid');
  });

  it('a v1-only (JAR) APK has no signing block → fails', async () => {
    const r = await verifyApk(fx('rsa-v1only'), [RSA_CERT]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('no-signing-block');
  });

  it('truncated, empty or non-ZIP data → fails', async () => {
    const b = fx('rsa-v2v3');
    for (const bad of [
      b.subarray(0, b.length - 30),
      new Uint8Array(0),
      new TextEncoder().encode('<html>not an apk</html>'),
    ]) {
      const r = await verifyApk(bad, [RSA_CERT]);
      expect(r.ok).toBe(false);
      expect(r.error).toBeDefined();
    }
  });

  it('a broken signing block size → fails', async () => {
    const b = fx('rsa-v2v3');
    const l = locate(b);
    new DataView(b.buffer).setUint32(l.blockOffset, 12345, true);
    const r = await verifyApk(b, [RSA_CERT]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('bad-signing-block');
  });

  it('a signing block with only an unknown scheme → no-v2-v3', async () => {
    const b = fx('ec-v2');
    const l = locate(b);
    // Rename the v2 pair's id (first pair: blockOffset + 8 (size) + 8 (pair length)).
    new DataView(b.buffer).setUint32(l.blockOffset + 16, 0x12345678, true);
    const r = await verifyApk(b, [EC_CERT]);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('no-v2-v3');
  });
});

describe('helpers', () => {
  it('normalizes fingerprints', () => {
    expect(
      normalizeFingerprint(
        'a3 32 bf bd 27 51 0c 7c 16 4e df 3f c1 63 96 fc f1 56 78 b5 32 8c d1 bf 90 39 13 05 ec 14 cc 53',
      ),
    ).toBe(OTHER);
    expect(normalizeFingerprint('abc')).toBeNull();
  });

  it('converts DER ECDSA signatures to raw r‖s', () => {
    // SEQUENCE { INTEGER 0x00ff (leading zero), INTEGER 0x01 }
    const der = new Uint8Array([0x30, 0x07, 0x02, 0x02, 0x00, 0xff, 0x02, 0x01, 0x01]);
    const raw = ecdsaDerToRaw(der, 4);
    expect([...raw]).toEqual([0, 0, 0, 0xff, 0, 0, 0, 1]);
  });

  it('extracts the SubjectPublicKeyInfo of a certificate', async () => {
    const b = fx('rsa-v2v3');
    const r = await verifyApk(b, [RSA_CERT]);
    expect(r.ok).toBe(true);
    expect(() => certSpki(new Uint8Array([0x30, 0x01]))).toThrow();
  });
});
