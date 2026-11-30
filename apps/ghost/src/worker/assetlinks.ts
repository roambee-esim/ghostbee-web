/**
 * Digital Asset Links for https://ghostbee.io/.well-known/assetlinks.json (ADR 0135, runbook
 * ghost.md "assetlinks"). It links the GhostBee Android app to the site, so Credential Manager
 * lets the app use passkeys for the RP ID ghostbee.io.
 *
 * Build-time config, bundled into the Worker at deploy:
 * - `ANDROID_PACKAGE`: the app's applicationId (apps/ghost-android/app.config.ts).
 * - `ANDROID_CERT_SHA256`: SHA-256 fingerprints of the release signing certificate, upper-case
 *   hex with colons (`apksigner verify --print-certs` → "Signer #1 certificate SHA-256 digest").
 *   The release key exists (2026-11-29): its PUBLIC certificate fingerprint is below. The same
 *   value is in the API var GHOST_ANDROID_CERT_SHA256 (apps/api/wrangler.jsonc), the app's About
 *   screen (apps/ghost-android/src/lib/config.ts SIGNING_CERT_SHA256) and the download page
 *   (test/headers.test.ts checks they agree). With no valid fingerprint the file serves `[]`.
 */
export const ANDROID_PACKAGE = 'io.ghostbee.app';
export const ANDROID_CERT_SHA256: readonly string[] = [
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53',
];

export const ASSETLINKS_PATH = '/.well-known/assetlinks.json';

/**
 * Both relations, because passkey providers check different ones (GrapheneOS has no built-in
 * provider; users bring their own):
 * - `common.handle_all_urls`: Bitwarden checks only this one, through Google's Digital Asset
 *   Links API (that is the provider's behaviour, not ours). It does NOT give the app deep links:
 *   App Links also need `autoVerify` intent filters in the manifest, and the app has none.
 * - `common.get_login_creds`: Credential Manager / Proton Pass (sign-in credentials).
 */
export const ASSETLINKS_RELATIONS = [
  'delegate_permission/common.handle_all_urls',
  'delegate_permission/common.get_login_creds',
] as const;

const FINGERPRINT_RE = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

export interface AssetStatement {
  relation: string[];
  target: { namespace: 'android_app'; package_name: string; sha256_cert_fingerprints: string[] };
}

/** The statement list; `[]` while no valid fingerprint is configured. */
export function assetLinks(
  pkg: string = ANDROID_PACKAGE,
  fingerprints: readonly string[] = ANDROID_CERT_SHA256,
): AssetStatement[] {
  const fps = fingerprints.map((f) => f.trim().toUpperCase()).filter((f) => FINGERPRINT_RE.test(f));
  if (!fps.length) return [];
  return [
    {
      relation: [...ASSETLINKS_RELATIONS],
      target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps },
    },
  ];
}
