/**
 * The GrapheneOS factory image signing key, built in. Never fetched at run time: the
 * `allowed_signers` file on releases.grapheneos.org is not CORS-readable, and a key fetched from
 * the network would be no better than the server it came from.
 *
 * Source (checked 2026-11-29): https://grapheneos.org/install/cli, section "Obtaining factory
 * images", the `allowed_signers` line and the expected `ssh-keygen -Y verify` output
 * "Good "factory images" signature for contact@grapheneos.org with ED25519 key
 * SHA256:AhgHif0mei+9aNyKLfMZBh2yptHdw/aN7Tlh/j2eFwM". The same line is served at
 * https://releases.grapheneos.org/allowed_signers (identical on 2026-11-29).
 *
 * Key rotation: GrapheneOS signs a new key with the old one. We do NOT automate that: if the
 * build-time check sees a different `allowed_signers`, the installer is switched off (status.ts)
 * until a maintainer verifies the new key and updates this file.
 */
export const FACTORY_KEY = {
  principal: 'contact@grapheneos.org',
  namespace: 'factory images',
  hashAlgorithm: 'sha512',
  /** OpenSSH public key line (type + base64 blob). */
  openssh: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIUg/m5CoP83b0rfSCzYSVA4cw4ir49io5GPoxbgxdJE',
  /** OpenSSH fingerprint: SHA-256 of the key blob, base64 without padding. */
  fingerprint: 'SHA256:AhgHif0mei+9aNyKLfMZBh2yptHdw/aN7Tlh/j2eFwM',
  source: 'https://grapheneos.org/install/cli',
  checked: '2026-11-29',
} as const;

/** The exact `allowed_signers` line the build compares with releases.grapheneos.org. */
export const ALLOWED_SIGNERS_LINE = `${FACTORY_KEY.principal} ${FACTORY_KEY.openssh}`;

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** The SSH wire-format public key blob (string "ssh-ed25519" || string key32). */
export function factoryKeyBlob(): Uint8Array {
  const b64 = FACTORY_KEY.openssh.split(' ')[1] as string;
  return base64ToBytes(b64);
}

/** `SHA256:<base64 without padding>` of an SSH public key blob, like `ssh-keygen -l`. */
export async function sshFingerprint(blob: Uint8Array, subtle: SubtleCrypto): Promise<string> {
  const d = new Uint8Array(await subtle.digest('SHA-256', blob as BufferSource));
  return `SHA256:${bytesToBase64(d).replace(/=+$/, '')}`;
}

/** Short form for log lines: `AhgH…FwM`. */
export const shortFingerprint = (fp: string = FACTORY_KEY.fingerprint): string => {
  const b = fp.replace(/^SHA256:/, '');
  return `${b.slice(0, 4)}…${b.slice(-3)}`;
};
