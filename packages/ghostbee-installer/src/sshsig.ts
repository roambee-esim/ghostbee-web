/**
 * OpenSSH SSHSIG verification (PROTOCOL.sshsig, openssh-portable), Ed25519 only, as used by
 * GrapheneOS for `<device>-install-<version>.zip.sig`. Equivalent of
 *   ssh-keygen -Y verify -f allowed_signers -I contact@grapheneos.org -n "factory images" \
 *     -s X.zip.sig < X.zip
 * with the key built in (key.ts). Strict and fail-closed: every field is checked and anything
 * unexpected is a refusal, never a warning.
 *
 * Signature blob:
 *   byte[6] "SSHSIG" | uint32 version (1) | string publickey | string namespace |
 *   string reserved | string hash_algorithm | string signature
 * Signed data (what Ed25519 verifies):
 *   byte[6] "SSHSIG" | string namespace | string reserved | string hash_algorithm |
 *   string H(message)
 * `string` = uint32 big-endian length + bytes.
 */
import { InstallerError } from './errors';
import { base64ToBytes, FACTORY_KEY, factoryKeyBlob } from './key';

const MAGIC = new TextEncoder().encode('SSHSIG');
const BEGIN = '-----BEGIN SSH SIGNATURE-----';
const END = '-----END SSH SIGNATURE-----';
/** A GrapheneOS .sig is 310 bytes; anything far bigger is not a signature we expect. */
const MAX_ARMORED = 4096;

export interface Sshsig {
  version: number;
  publicKey: Uint8Array;
  namespace: string;
  reserved: Uint8Array;
  hashAlgorithm: string;
  signatureType: string;
  signature: Uint8Array;
}

/** Armored text → raw blob. Only whitespace may surround the armor; base64 must be canonical. */
export function dearmor(text: string): Uint8Array {
  if (text.length > MAX_ARMORED) throw new InstallerError('sig.armor', 'signature file too large');
  const t = text.trim();
  if (!t.startsWith(BEGIN) || !t.endsWith(END)) {
    throw new InstallerError('sig.armor', 'not an SSH signature (armor)');
  }
  const body = t.slice(BEGIN.length, t.length - END.length).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 !== 0) {
    throw new InstallerError('sig.armor', 'invalid base64 in signature');
  }
  try {
    return base64ToBytes(body);
  } catch (cause) {
    throw new InstallerError('sig.armor', 'invalid base64 in signature', {}, { cause });
  }
}

class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  bytes(n: number): Uint8Array {
    if (n < 0 || this.o + n > this.b.length) throw new InstallerError('sig.format', 'truncated');
    const out = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return out;
  }
  u32(): number {
    const x = this.bytes(4);
    return ((x[0]! << 24) | (x[1]! << 16) | (x[2]! << 8) | x[3]!) >>> 0;
  }
  string(): Uint8Array {
    return this.bytes(this.u32());
  }
  text(): string {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(this.string());
  }
  get done(): boolean {
    return this.o === this.b.length;
  }
}

export const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
};

export function parseSshsig(blob: Uint8Array): Sshsig {
  const r = new Reader(blob);
  try {
    if (!equalBytes(r.bytes(6), MAGIC)) throw new InstallerError('sig.format', 'bad magic');
    const version = r.u32();
    const publicKey = r.string();
    const namespace = r.text();
    const reserved = r.string();
    const hashAlgorithm = r.text();
    const sig = new Reader(r.string());
    if (!r.done) throw new InstallerError('sig.format', 'trailing bytes');
    const signatureType = sig.text();
    const signature = sig.string();
    if (!sig.done) throw new InstallerError('sig.format', 'trailing bytes in signature');
    return {
      version,
      publicKey: publicKey.slice(),
      namespace,
      reserved: reserved.slice(),
      hashAlgorithm,
      signatureType,
      signature: signature.slice(),
    };
  } catch (e) {
    if (e instanceof InstallerError) throw e;
    throw new InstallerError('sig.format', 'malformed signature', {}, { cause: e });
  }
}

function sshString(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The bytes Ed25519 signs for SSHSIG. */
export function signedData(
  namespace: string,
  reserved: Uint8Array,
  hashAlgorithm: string,
  digest: Uint8Array,
): Uint8Array {
  const enc = new TextEncoder();
  return concat(
    MAGIC,
    sshString(enc.encode(namespace)),
    sshString(reserved),
    sshString(enc.encode(hashAlgorithm)),
    sshString(digest),
  );
}

/** Raw 32-byte Ed25519 key from an SSH blob (string "ssh-ed25519" || string key). */
export function ed25519FromBlob(blob: Uint8Array): Uint8Array {
  const r = new Reader(blob);
  const type = r.text();
  const key = r.string();
  if (type !== 'ssh-ed25519' || key.length !== 32 || !r.done) {
    throw new InstallerError('sig.algorithm', 'not an ssh-ed25519 public key');
  }
  return key.slice();
}

export interface VerifyOptions {
  /** SSH blob of the only key accepted. Default: the built-in GrapheneOS factory key. */
  publicKeyBlob?: Uint8Array;
  /** Default "factory images". */
  namespace?: string;
  /** Default "sha512" (the only one GrapheneOS uses; others are refused). */
  hashAlgorithm?: 'sha512';
}

/** Checks every header field of a parsed SSHSIG against the expected key/namespace/hash. */
export function checkSshsigFields(sig: Sshsig, opts: VerifyOptions = {}): void {
  const key = opts.publicKeyBlob ?? factoryKeyBlob();
  const ns = opts.namespace ?? FACTORY_KEY.namespace;
  const hash = opts.hashAlgorithm ?? FACTORY_KEY.hashAlgorithm;
  if (sig.version !== 1) {
    throw new InstallerError('sig.version', `unsupported SSHSIG version ${sig.version}`);
  }
  if (!equalBytes(sig.publicKey, key)) {
    throw new InstallerError('sig.key', 'signed by a key that is not the built-in key');
  }
  if (sig.namespace !== ns) {
    throw new InstallerError('sig.namespace', `wrong namespace "${sig.namespace}"`, {
      namespace: sig.namespace,
    });
  }
  if (sig.reserved.length !== 0) throw new InstallerError('sig.format', 'reserved not empty');
  if (sig.hashAlgorithm !== hash) {
    throw new InstallerError('sig.hash', `hash algorithm ${sig.hashAlgorithm} not accepted`, {
      hash: sig.hashAlgorithm,
    });
  }
  if (sig.signatureType !== 'ssh-ed25519' || sig.signature.length !== 64) {
    throw new InstallerError('sig.algorithm', `signature type ${sig.signatureType} not accepted`);
  }
}

/** RFC 8032 §7.1 TEST 1: a real Ed25519 public key and its signature of the empty message. */
const ED25519_TEST_KEY = hex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
const ED25519_TEST_SIG = hex(
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
);
function hex(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * True when this SubtleCrypto can verify Ed25519 (Chrome / Edge 137+, Node 20+): imports a fixed
 * RFC 8032 test key and verifies its test vector, so a browser that knows the name but cannot
 * really verify is caught too.
 */
export async function hasEd25519(subtle: SubtleCrypto | undefined): Promise<boolean> {
  if (!subtle) return false;
  try {
    const key = await subtle.importKey('raw', ED25519_TEST_KEY, { name: 'Ed25519' }, false, [
      'verify',
    ]);
    return await subtle.verify({ name: 'Ed25519' }, key, ED25519_TEST_SIG, new Uint8Array(0));
  } catch {
    return false;
  }
}

/**
 * Verifies an armored SSHSIG over a message whose SHA-512 digest is `digest`. Throws an
 * InstallerError on any problem; returns only when the signature is good.
 */
export async function verifySshsigDigest(
  armored: string,
  digest: Uint8Array,
  subtle: SubtleCrypto,
  opts: VerifyOptions = {},
): Promise<Sshsig> {
  const sig = parseSshsig(dearmor(armored));
  checkSshsigFields(sig, opts);
  if (digest.length !== 64) throw new InstallerError('sig.hash', 'digest is not SHA-512');
  let key: CryptoKey;
  try {
    key = await subtle.importKey(
      'raw',
      ed25519FromBlob(sig.publicKey) as BufferSource,
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
  } catch (cause) {
    throw new InstallerError('env.noEd25519', 'Ed25519 is not available', {}, { cause });
  }
  const data = signedData(sig.namespace, sig.reserved, sig.hashAlgorithm, digest);
  let ok = false;
  try {
    ok = await subtle.verify(
      { name: 'Ed25519' },
      key,
      sig.signature as BufferSource,
      data as BufferSource,
    );
  } catch (cause) {
    throw new InstallerError('sig.invalid', 'signature check failed', {}, { cause });
  }
  if (!ok) throw new InstallerError('sig.invalid', 'BAD signature');
  return sig;
}
