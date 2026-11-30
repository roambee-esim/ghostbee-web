import { createHash, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64ToBytes } from '../src/key';
import { dearmor, hasEd25519, parseSshsig, verifySshsigDigest } from '../src/sshsig';
import { fixture, fixtureText, makeKey, makeSshsig } from './helpers';

const subtle = webcrypto.subtle as SubtleCrypto;
const hex = (s: string) => new Uint8Array(Buffer.from(s.trim(), 'hex'));
const realSig = fixtureText('tangorpro-install-2026111800.zip.sig');
/** SHA-512 of the real tangorpro-install-2026111800.zip (1,821,781,839 bytes), streamed once
 * from releases.grapheneos.org on 2026-11-29 while `ssh-keygen -Y verify` printed
 * `Good "factory images" signature for contact@grapheneos.org with ED25519 key SHA256:AhgH…FwM`. */
const realDigest = hex(fixtureText('tangorpro-install-2026111800.zip.sha512'));

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'no error';
};

describe('SSHSIG: real GrapheneOS signature', () => {
  it('WebCrypto Ed25519 is available in Node', async () => {
    expect(await hasEd25519(subtle)).toBe(true);
    expect(await hasEd25519(undefined)).toBe(false);
  });
  it('reports no Ed25519 when the browser knows the name but cannot verify', async () => {
    const noVerify = {
      importKey: subtle.importKey.bind(subtle),
      verify: async () => false,
    } as unknown as SubtleCrypto;
    expect(await hasEd25519(noVerify)).toBe(false);
    const noImport = {
      importKey: async () => {
        throw new DOMException('Unrecognized name.', 'NotSupportedError');
      },
    } as unknown as SubtleCrypto;
    expect(await hasEd25519(noImport)).toBe(false);
  });
  it('verifies the real tangorpro signature with the built-in key', async () => {
    const sig = await verifySshsigDigest(realSig, realDigest, subtle);
    expect(sig.namespace).toBe('factory images');
    expect(sig.hashAlgorithm).toBe('sha512');
  });
  it('refuses the real signature for a different digest (one bit flipped)', async () => {
    const d = realDigest.slice();
    d[0] = d[0]! ^ 1;
    expect(await codeOf(verifySshsigDigest(realSig, d, subtle))).toBe('sig.invalid');
  });
  it('refuses a real signature of another file (oriole) for the tangorpro digest', async () => {
    expect(
      await codeOf(
        verifySshsigDigest(fixtureText('oriole-install-2026111800.zip.sig'), realDigest, subtle),
      ),
    ).toBe('sig.invalid');
  });
  it('refuses tampered signature bytes', async () => {
    const raw = dearmor(realSig);
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 0x80;
    const b64 = Buffer.from(raw).toString('base64');
    const armored = `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`;
    expect(await codeOf(verifySshsigDigest(armored, realDigest, subtle))).toBe('sig.invalid');
  });
  it('refuses a SHA-256 sized digest', async () => {
    expect(await codeOf(verifySshsigDigest(realSig, realDigest.slice(0, 32), subtle))).toBe(
      'sig.hash',
    );
  });
});

describe('SSHSIG: ssh-keygen generated vectors (test key)', () => {
  const pub = base64ToBytes(fixtureText('synthetic.pub').split(' ')[1]!);
  const msg = fixture('message.txt');
  const digest = new Uint8Array(createHash('sha512').update(msg).digest());
  it('valid with its own key', async () => {
    await expect(
      verifySshsigDigest(fixtureText('synthetic-factory-images.sig'), digest, subtle, {
        publicKeyBlob: pub,
      }),
    ).resolves.toBeTruthy();
  });
  it('wrong key: refused against the built-in GrapheneOS key', async () => {
    expect(
      await codeOf(verifySshsigDigest(fixtureText('synthetic-factory-images.sig'), digest, subtle)),
    ).toBe('sig.key');
  });
  it('wrong namespace ("file")', async () => {
    expect(
      await codeOf(
        verifySshsigDigest(fixtureText('synthetic-wrong-namespace.sig'), digest, subtle, {
          publicKeyBlob: pub,
        }),
      ),
    ).toBe('sig.namespace');
  });
  it('sha256 hash algorithm refused', async () => {
    const d256 = new Uint8Array(createHash('sha256').update(msg).digest());
    expect(
      await codeOf(
        verifySshsigDigest(fixtureText('synthetic-sha256.sig'), d256, subtle, {
          publicKeyBlob: pub,
        }),
      ),
    ).toBe('sig.hash');
  });
});

describe('SSHSIG: node:crypto vectors and malformed input', () => {
  const k = makeKey();
  const other = makeKey();
  const msg = new TextEncoder().encode('factory image bytes');
  const digest = new Uint8Array(createHash('sha512').update(msg).digest());
  it('valid', async () => {
    await expect(
      verifySshsigDigest(makeSshsig(k, msg), digest, subtle, { publicKeyBlob: k.blob }),
    ).resolves.toBeTruthy();
  });
  it('signed by another key', async () => {
    expect(
      await codeOf(
        verifySshsigDigest(makeSshsig(other, msg), digest, subtle, { publicKeyBlob: k.blob }),
      ),
    ).toBe('sig.key');
  });
  it('wrong namespace', async () => {
    expect(
      await codeOf(
        verifySshsigDigest(makeSshsig(k, msg, { namespace: 'file' }), digest, subtle, {
          publicKeyBlob: k.blob,
        }),
      ),
    ).toBe('sig.namespace');
    expect(
      await codeOf(
        verifySshsigDigest(makeSshsig(k, msg, { namespace: 'factory images ' }), digest, subtle, {
          publicKeyBlob: k.blob,
        }),
      ),
    ).toBe('sig.namespace');
  });
  it('version 2', async () => {
    expect(
      await codeOf(
        verifySshsigDigest(makeSshsig(k, msg, { version: 2 }), digest, subtle, {
          publicKeyBlob: k.blob,
        }),
      ),
    ).toBe('sig.version');
  });
  it('armor problems', async () => {
    for (const s of [
      '',
      'hello',
      '-----BEGIN SSH SIGNATURE-----\n!!!\n-----END SSH SIGNATURE-----',
      `-----BEGIN PGP SIGNATURE-----\nAAAA\n-----END PGP SIGNATURE-----`,
      'x'.repeat(5000),
    ]) {
      expect(await codeOf(verifySshsigDigest(s, digest, subtle, { publicKeyBlob: k.blob }))).toBe(
        'sig.armor',
      );
    }
  });
  it('truncated blob', () => {
    const raw = dearmor(makeSshsig(k, msg));
    expect(() => parseSshsig(raw.slice(0, raw.length - 10))).toThrow(/truncated/);
    const extra = new Uint8Array(raw.length + 1);
    extra.set(raw);
    expect(() => parseSshsig(extra)).toThrow(/trailing/);
  });
});
