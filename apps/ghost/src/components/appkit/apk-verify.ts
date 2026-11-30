/**
 * APK Signature Scheme v2 / v3 / v3.1 verification in the browser (Web Crypto only), for the App
 * Kit's direct-install path. It is a REAL check, the same one Android's installer runs:
 *
 *   1. ZIP: find the End of Central Directory, the Central Directory and the APK Signing Block
 *      right before it ("APK Sig Block 42", both size fields equal).
 *   2. For every v2 (0x7109871a), v3 (0xf05368c0) and v3.1 (0x1b93ad61) block present, for every
 *      signer: verify the signature over the signed data with the signer's public key, check that
 *      the digests list names the same algorithms as the signatures list, recompute the chunked
 *      content digest of the APK (entries, central directory, EOCD with the CD offset pointing at
 *      the signing block) and compare it, check that the first certificate carries the same
 *      public key, and take that certificate's SHA-256.
 *   3. Every signer certificate must be one of the catalog's pinned fingerprints.
 *
 * Fail closed: anything unexpected (no signing block, ZIP64, unknown or only unsupported
 * algorithms such as DSA, truncated data, a digest or signature mismatch, an unpinned certificate)
 * yields `ok: false` and the app is not installed. Spec:
 * https://source.android.com/docs/security/features/apksigning/v2 and …/v3.
 *
 * Pure and dependency-free (runs in browsers and in Node ≥ 20 for tests).
 */

export const SCHEME_IDS = {
  v2: 0x7109871a,
  v3: 0xf05368c0,
  'v3.1': 0x1b93ad61,
} as const;
export type Scheme = keyof typeof SCHEME_IDS;

/** Signature algorithm ids (apksig `SignatureAlgorithm`). Verity variants are never used here. */
const ALGORITHMS: Record<number, { name: string; hash: 'SHA-256' | 'SHA-512'; kind: Kind }> = {
  257: { name: 'RSASSA-PSS with SHA2-256', hash: 'SHA-256', kind: 'pss' },
  258: { name: 'RSASSA-PSS with SHA2-512', hash: 'SHA-512', kind: 'pss' },
  259: { name: 'RSASSA-PKCS1-v1_5 with SHA2-256', hash: 'SHA-256', kind: 'pkcs1' },
  260: { name: 'RSASSA-PKCS1-v1_5 with SHA2-512', hash: 'SHA-512', kind: 'pkcs1' },
  513: { name: 'ECDSA with SHA2-256', hash: 'SHA-256', kind: 'ecdsa' },
  514: { name: 'ECDSA with SHA2-512', hash: 'SHA-512', kind: 'ecdsa' },
  769: { name: 'DSA with SHA2-256', hash: 'SHA-256', kind: 'dsa' },
};
type Kind = 'pss' | 'pkcs1' | 'ecdsa' | 'dsa';
/** Preference when a signer has several signatures: strongest supported first. */
const PREFERENCE = [0x0202, 0x0104, 0x0102, 0x0201, 0x0103, 0x0101];

const CHUNK = 1024 * 1024;
const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const MAGIC = 'APK Sig Block 42';

export class ApkVerifyError extends Error {
  constructor(
    readonly code:
      | 'not-zip'
      | 'zip64'
      | 'no-signing-block'
      | 'bad-signing-block'
      | 'no-v2-v3'
      | 'malformed'
      | 'unsupported-algorithm'
      | 'signature-invalid'
      | 'digest-mismatch'
      | 'algorithms-mismatch'
      | 'public-key-mismatch'
      | 'no-certificate'
      | 'cert-mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'ApkVerifyError';
  }
}

export interface SignerInfo {
  scheme: Scheme;
  algorithm: string;
  /** Upper-case hex with colons, as apksigner / AppVerifier print it. */
  certSha256: string;
  minSdk?: number;
  maxSdk?: number;
}

export type VerifyStep =
  | { id: 'zip'; entriesBytes: number }
  | { id: 'block'; schemes: Scheme[] }
  | { id: 'signature'; scheme: Scheme; algorithm: string }
  | { id: 'digest'; scheme: Scheme }
  | { id: 'cert'; scheme: Scheme; certSha256: string; pinned: boolean };

export interface VerifyReport {
  ok: boolean;
  signers: SignerInfo[];
  /** Each check in order, as it passed (the failing one is in `error`). */
  steps: VerifyStep[];
  error?: ApkVerifyError;
}

/* ---- helpers ----------------------------------------------------------------------------------- */

const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':');
/** `A1:B2:…` / `a1b2…` / `A1 B2 …` → `A1:B2:…` (64 hex digits), or null. */
export function normalizeFingerprint(fp: string): string | null {
  const h = fp.replace(/[^0-9a-f]/gi, '').toUpperCase();
  return h.length === 64 ? (h.match(/.{2}/g) as string[]).join(':') : null;
}

const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A copy as a standalone ArrayBuffer (Web Crypto wants BufferSource without shared views). */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

class Reader {
  private dv: DataView;
  constructor(
    private b: Uint8Array,
    public pos = 0,
    public end = b.length,
  ) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get remaining() {
    return this.end - this.pos;
  }
  u32(): number {
    if (this.remaining < 4) throw malformed('unexpected end of data');
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  /** A u32 length-prefixed slice, as a sub-reader. */
  lp(): Reader {
    const n = this.u32();
    if (n > this.remaining) throw malformed('length prefix past the end');
    const r = new Reader(this.b, this.pos, this.pos + n);
    this.pos += n;
    return r;
  }
  bytes(): Uint8Array {
    return this.b.subarray(this.pos, this.end);
  }
}
const malformed = (m: string) => new ApkVerifyError('malformed', `Malformed signing data: ${m}`);

/* ---- ZIP + signing block --------------------------------------------------------------------- */

export interface ApkLayout {
  eocdOffset: number;
  cdOffset: number;
  cdSize: number;
  blockOffset: number;
  /** id → value of every pair in the APK Signing Block. */
  pairs: Map<number, Uint8Array>;
}

export function locate(apk: Uint8Array): ApkLayout {
  const dv = new DataView(apk.buffer, apk.byteOffset, apk.byteLength);
  if (apk.length < 22) throw new ApkVerifyError('not-zip', 'Not a ZIP file (too short)');
  let eocd = -1;
  const min = Math.max(0, apk.length - 22 - 0xffff);
  for (let i = apk.length - 22; i >= min; i--) {
    if (dv.getUint32(i, true) === EOCD_SIG && dv.getUint16(i + 20, true) === apk.length - i - 22) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ApkVerifyError('not-zip', 'Not a ZIP file (no end of central directory)');
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === ZIP64_LOCATOR_SIG)
    throw new ApkVerifyError('zip64', 'ZIP64 archives are not supported');
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset + cdSize !== eocd)
    throw new ApkVerifyError('not-zip', 'Central directory is not right before its end record');
  if (cdOffset < 32)
    throw new ApkVerifyError('no-signing-block', 'No APK Signing Block (v1-only or unsigned)');
  const magic = new TextDecoder().decode(apk.subarray(cdOffset - 16, cdOffset));
  if (magic !== MAGIC)
    throw new ApkVerifyError('no-signing-block', 'No APK Signing Block (v1-only or unsigned)');
  const footerSize = Number(dv.getBigUint64(cdOffset - 24, true));
  const blockOffset = cdOffset - footerSize - 8;
  if (footerSize < 24 || blockOffset < 0 || footerSize > cdOffset)
    throw new ApkVerifyError('bad-signing-block', 'APK Signing Block size is out of range');
  if (Number(dv.getBigUint64(blockOffset, true)) !== footerSize)
    throw new ApkVerifyError('bad-signing-block', 'APK Signing Block size fields differ');
  const pairs = new Map<number, Uint8Array>();
  let p = blockOffset + 8;
  const end = cdOffset - 24;
  while (p < end) {
    if (end - p < 12) throw new ApkVerifyError('bad-signing-block', 'Truncated ID-value pair');
    const len = Number(dv.getBigUint64(p, true));
    if (len < 4 || len > end - p - 8)
      throw new ApkVerifyError('bad-signing-block', 'ID-value pair length out of range');
    const id = dv.getUint32(p + 8, true);
    pairs.set(id, apk.subarray(p + 12, p + 8 + len));
    p += 8 + len;
  }
  return { eocdOffset: eocd, cdOffset, cdSize, blockOffset, pairs };
}

/** The chunked content digest of v2/v3 over the three sections (spec "Integrity-protected contents"). */
export async function contentDigest(
  apk: Uint8Array,
  layout: ApkLayout,
  hash: 'SHA-256' | 'SHA-512',
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<Uint8Array> {
  const eocd = apk.slice(layout.eocdOffset);
  new DataView(eocd.buffer).setUint32(16, layout.blockOffset, true);
  const sections = [
    apk.subarray(0, layout.blockOffset),
    apk.subarray(layout.cdOffset, layout.eocdOffset),
    eocd,
  ];
  const parts: Uint8Array[] = [];
  for (const s of sections) {
    for (let off = 0; off < s.length; off += CHUNK) {
      const chunk = s.subarray(off, Math.min(off + CHUNK, s.length));
      const input = new Uint8Array(5 + chunk.length);
      input[0] = 0xa5;
      new DataView(input.buffer).setUint32(1, chunk.length, true);
      input.set(chunk, 5);
      parts.push(new Uint8Array(await subtle.digest(hash, input)));
    }
  }
  const size = hash === 'SHA-256' ? 32 : 64;
  const top = new Uint8Array(5 + parts.length * size);
  top[0] = 0x5a;
  new DataView(top.buffer).setUint32(1, parts.length, true);
  parts.forEach((d, i) => {
    top.set(d, 5 + i * size);
  });
  return new Uint8Array(await subtle.digest(hash, top));
}

/* ---- ASN.1 (just enough DER for X.509 SubjectPublicKeyInfo and ECDSA signatures) ------------- */

interface Tlv {
  tag: number;
  start: number;
  /** Content start / end. */
  body: number;
  end: number;
}
function tlv(b: Uint8Array, at: number, limit = b.length): Tlv {
  if (at + 2 > limit) throw malformed('DER: truncated');
  const tag = b[at] as number;
  let len = b[at + 1] as number;
  let body = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4 || body + n > limit) throw malformed('DER: bad length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + (b[body + i] as number);
    body += n;
  }
  if (body + len > limit) throw malformed('DER: length past the end');
  return { tag, start: at, body, end: body + len };
}

/** The SubjectPublicKeyInfo DER of an X.509 certificate. */
export function certSpki(cert: Uint8Array): Uint8Array {
  const c = tlv(cert, 0);
  const tbs = tlv(cert, c.body, c.end);
  let p = tbs.body;
  let f = tlv(cert, p, tbs.end);
  if (f.tag === 0xa0) {
    p = f.end; // [0] version
    f = tlv(cert, p, tbs.end);
  }
  // serialNumber, signature, issuer, validity, subject, then subjectPublicKeyInfo
  for (let i = 0; i < 5; i++) {
    p = f.end;
    f = tlv(cert, p, tbs.end);
  }
  if (f.tag !== 0x30) throw malformed('certificate without a public key');
  return cert.subarray(f.start, f.end);
}

const OID_P256 = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
const OID_P384 = [0x2b, 0x81, 0x04, 0x00, 0x22];
const OID_P521 = [0x2b, 0x81, 0x04, 0x00, 0x23];
function has(b: Uint8Array, seq: number[]): boolean {
  outer: for (let i = 0; i + seq.length <= b.length; i++) {
    for (let j = 0; j < seq.length; j++) if (b[i + j] !== seq[j]) continue outer;
    return true;
  }
  return false;
}
function curveOf(spki: Uint8Array): { curve: 'P-256' | 'P-384' | 'P-521'; size: number } {
  if (has(spki, OID_P256)) return { curve: 'P-256', size: 32 };
  if (has(spki, OID_P384)) return { curve: 'P-384', size: 48 };
  if (has(spki, OID_P521)) return { curve: 'P-521', size: 66 };
  throw new ApkVerifyError('unsupported-algorithm', 'Unsupported elliptic curve');
}

/** DER `SEQUENCE { INTEGER r, INTEGER s }` → raw r‖s (what Web Crypto verifies). */
export function ecdsaDerToRaw(der: Uint8Array, size: number): Uint8Array {
  const seq = tlv(der, 0);
  if (seq.tag !== 0x30) throw malformed('ECDSA signature is not a SEQUENCE');
  const out = new Uint8Array(size * 2);
  let p = seq.body;
  for (let k = 0; k < 2; k++) {
    const n = tlv(der, p, seq.end);
    if (n.tag !== 0x02) throw malformed('ECDSA signature part is not an INTEGER');
    let v = der.subarray(n.body, n.end);
    while (v.length > 1 && v[0] === 0) v = v.subarray(1);
    if (v.length > size) throw malformed('ECDSA signature part too long');
    out.set(v, k * size + (size - v.length));
    p = n.end;
  }
  return out;
}

async function verifySignature(
  algo: number,
  spki: Uint8Array,
  signature: Uint8Array,
  data: Uint8Array,
  subtle: SubtleCrypto,
): Promise<boolean> {
  const a = ALGORITHMS[algo];
  if (!a || a.kind === 'dsa')
    throw new ApkVerifyError('unsupported-algorithm', 'Signature algorithm not supported here');
  try {
    if (a.kind === 'ecdsa') {
      const { curve, size } = curveOf(spki);
      const key = await subtle.importKey(
        'spki',
        buf(spki),
        { name: 'ECDSA', namedCurve: curve },
        false,
        ['verify'],
      );
      return await subtle.verify(
        { name: 'ECDSA', hash: a.hash },
        key,
        buf(ecdsaDerToRaw(signature, size)),
        buf(data),
      );
    }
    const name = a.kind === 'pss' ? 'RSA-PSS' : 'RSASSA-PKCS1-v1_5';
    const key = await subtle.importKey('spki', buf(spki), { name, hash: a.hash }, false, [
      'verify',
    ]);
    const params =
      a.kind === 'pss'
        ? { name, saltLength: a.hash === 'SHA-256' ? 32 : 64 }
        : { name: 'RSASSA-PKCS1-v1_5' };
    return await subtle.verify(params, key, buf(signature), buf(data));
  } catch (e) {
    if (e instanceof ApkVerifyError) throw e;
    // A key Web Crypto can't import (wrong type, bad encoding) is not a valid signature.
    return false;
  }
}

/* ---- signer blocks ----------------------------------------------------------------------------- */

interface ParsedSigner {
  signedData: Uint8Array;
  digests: Map<number, Uint8Array>;
  certs: Uint8Array[];
  signatures: Map<number, Uint8Array>;
  publicKey: Uint8Array;
  minSdk?: number;
  maxSdk?: number;
}

export function parseSigners(value: Uint8Array, scheme: Scheme): ParsedSigner[] {
  const top = new Reader(value);
  const list = top.lp();
  if (top.remaining) throw malformed('trailing data after the signers');
  const out: ParsedSigner[] = [];
  while (list.remaining) {
    const s = list.lp();
    const sd = s.lp();
    const signedData = sd.bytes();
    const digests = new Map<number, Uint8Array>();
    const dl = sd.lp();
    while (dl.remaining) {
      const d = dl.lp();
      const algo = d.u32();
      digests.set(algo, d.lp().bytes());
    }
    const certs: Uint8Array[] = [];
    const cl = sd.lp();
    while (cl.remaining) certs.push(cl.lp().bytes());
    let minSdk: number | undefined;
    let maxSdk: number | undefined;
    if (scheme !== 'v2') {
      minSdk = sd.u32();
      maxSdk = sd.u32();
    }
    sd.lp(); // additional attributes (v3: proof-of-rotation lineage, …): signed, not needed here
    if (scheme !== 'v2') {
      const sMin = s.u32();
      const sMax = s.u32();
      if (sMin !== minSdk || sMax !== maxSdk)
        throw malformed('signer SDK range differs from signed data');
    }
    const signatures = new Map<number, Uint8Array>();
    const sl = s.lp();
    while (sl.remaining) {
      const g = sl.lp();
      const algo = g.u32();
      signatures.set(algo, g.lp().bytes());
    }
    const publicKey = s.lp().bytes();
    out.push({ signedData, digests, certs, signatures, publicKey, minSdk, maxSdk });
  }
  if (!out.length) throw malformed('no signers');
  return out;
}

/* ---- public API -------------------------------------------------------------------------------- */

/**
 * Verifies `apk` and checks its signer certificates against `pinned` (SHA-256 fingerprints in any
 * common notation). Never throws: problems are in `report.error` with `ok: false`.
 */
export async function verifyApk(
  apk: Uint8Array,
  pinned: readonly string[],
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<VerifyReport> {
  const steps: VerifyStep[] = [];
  const signers: SignerInfo[] = [];
  const pins = new Set(pinned.map(normalizeFingerprint).filter((x): x is string => !!x));
  try {
    if (!pins.size)
      throw new ApkVerifyError('cert-mismatch', 'No pinned fingerprint to compare with');
    const layout = locate(apk);
    steps.push({ id: 'zip', entriesBytes: layout.blockOffset });
    const schemes = (Object.keys(SCHEME_IDS) as Scheme[]).filter((s) =>
      layout.pairs.has(SCHEME_IDS[s]),
    );
    if (!schemes.length)
      throw new ApkVerifyError('no-v2-v3', 'APK Signing Block has no v2 or v3 signature');
    steps.push({ id: 'block', schemes });
    const digestCache = new Map<string, Uint8Array>();
    for (const scheme of schemes) {
      for (const s of parseSigners(layout.pairs.get(SCHEME_IDS[scheme]) as Uint8Array, scheme)) {
        const algo = PREFERENCE.find((a) => s.signatures.has(a));
        if (algo === undefined)
          throw new ApkVerifyError(
            'unsupported-algorithm',
            `${scheme}: no signature algorithm this browser can check (DSA or unknown)`,
          );
        const a = ALGORITHMS[algo] as (typeof ALGORITHMS)[number];
        const sigOk = await verifySignature(
          algo,
          s.publicKey,
          s.signatures.get(algo) as Uint8Array,
          s.signedData,
          subtle,
        );
        if (!sigOk)
          throw new ApkVerifyError('signature-invalid', `${scheme}: signature is not valid`);
        steps.push({ id: 'signature', scheme, algorithm: a.name });
        const sigAlgos = [...s.signatures.keys()].sort((x, y) => x - y).join(',');
        const digAlgos = [...s.digests.keys()].sort((x, y) => x - y).join(',');
        if (sigAlgos !== digAlgos)
          throw new ApkVerifyError(
            'algorithms-mismatch',
            `${scheme}: signature and digest algorithms differ`,
          );
        let actual = digestCache.get(a.hash);
        if (!actual) {
          actual = await contentDigest(apk, layout, a.hash, subtle);
          digestCache.set(a.hash, actual);
        }
        if (!eq(actual, s.digests.get(algo) as Uint8Array))
          throw new ApkVerifyError(
            'digest-mismatch',
            `${scheme}: APK contents do not match the signed digest`,
          );
        steps.push({ id: 'digest', scheme });
        const cert = s.certs[0];
        if (!cert)
          throw new ApkVerifyError('no-certificate', `${scheme}: signer has no certificate`);
        if (!eq(certSpki(cert), s.publicKey))
          throw new ApkVerifyError(
            'public-key-mismatch',
            `${scheme}: certificate public key differs from the signing key`,
          );
        const certSha256 = hex(new Uint8Array(await subtle.digest('SHA-256', buf(cert))));
        const info: SignerInfo = { scheme, algorithm: a.name, certSha256 };
        if (s.minSdk !== undefined) info.minSdk = s.minSdk;
        if (s.maxSdk !== undefined) info.maxSdk = s.maxSdk;
        signers.push(info);
        const isPinned = pins.has(certSha256);
        if (!isPinned)
          throw new ApkVerifyError(
            'cert-mismatch',
            `${scheme}: signer certificate ${certSha256} is not the pinned one`,
          );
        steps.push({ id: 'cert', scheme, certSha256, pinned: true });
      }
    }
    return { ok: true, signers, steps };
  } catch (e) {
    const error =
      e instanceof ApkVerifyError
        ? e
        : new ApkVerifyError('malformed', e instanceof Error ? e.message : String(e));
    return { ok: false, signers, steps, error };
  }
}
