# GhostBee Pixel installer (engine)

An open-source, framework-free TypeScript engine that installs the **official GrapheneOS
factory images** on a supported Google Pixel from a web browser, over WebUSB. It runs on
[ghostbee.io/install](https://ghostbee.io/install).

> **Unofficial.** Not affiliated with or endorsed by GrapheneOS. Downloads official GrapheneOS
> releases directly from releases.grapheneos.org. **We recommend the official GrapheneOS web
> installer** at <https://grapheneos.org/install/web>: with it, you only trust GrapheneOS. With
> this one you also trust us.

Licence: MIT (see [LICENSE](LICENSE), which also carries every upstream notice). It lives in the
[ghostbee-web](https://github.com/roambee-esim/ghostbee-web) repository at `packages/ghostbee-installer`.

## How it works

1. **Kill switch.** The site serves `/installer-status.json`, written at build time
   (`buildStatus`, `src/status.ts`) after fetching the official `web-install.js` from GitHub
   `main`, `releases.grapheneos.org/allowed_signers` and every device's stable channel file. If
   upstream `web-install.js` differs from the pinned SHA-256, the signing key differs, or anything
   can't be fetched, the installer is **off** and the page sends people to the official installer.
   The page also treats a missing, malformed, mismatched or older-than-7-days status file as off
   (`evaluateStatus`).
2. **Device.** `getvar product` must be one of the 21 codenames of the official allowlist
   (`src/devices.ts`, identical to upstream line 243, same order; tested against the vendored
   upstream file). `getvar unlocked` decides whether unlocking is needed.
3. **Unlock** (wipes the phone, explicit confirmation): `flashing get_unlock_ability` first; `0`
   means OEM unlocking is off or the carrier blocks it, and we stop. Then `flashing unlock`, which
   the user confirms on the phone. OEM unlocking itself is never touched.
4. **Release.** `GET https://releases.grapheneos.org/<product>-stable`, parsed strictly
   (`<version> <unix-time> <product> stable`). The version must be ≥ the device's stable version
   when the site was built (anti-rollback: never older than "current stable minus 0") and ≥ a
   hard floor in `src/release.ts`, no older than 90 days, not in the future. The file is always
   `<product>-install-<version>.zip`; the user never picks a version, channel or file.
5. **Download** of the zip (~2 GB) and `.zip.sig` straight from releases.grapheneos.org (CORS
   `*` there). No mirror, no proxy, no cache on our side, no persistent browser storage. The final
   URL of every response must still be on releases.grapheneos.org.
6. **Verify.** Streaming SHA-512 over the whole Blob (`@noble/hashes`, vendored), then **SSHSIG**
   verification (`src/sshsig.ts`): magic, version 1, public key byte-for-byte equal to the
   built-in key (`src/key.ts`, fingerprint `SHA256:AhgHif0mei+9aNyKLfMZBh2yptHdw/aN7Tlh/j2eFwM`),
   namespace exactly `factory images`, empty reserved field, hash `sha512`, signature type
   `ssh-ed25519`, Ed25519 via WebCrypto. Then `android-info.txt` in
   `<product>-install-<version>/` must `require board=<product>` (`src/zip.ts`). Fail closed.
7. **Install** (wipes, explicit confirmation): re-read `product` and `unlocked`, **verify the
   signature and board again** over the exact Blob that will be written, cancel a pending OTA
   (`snapshot-update:cancel`, as upstream), then `flashFactoryZip(blob, wipe = true, …)` from the
   vendored fastboot.js. That runs the signed image's own `script.txt`, so the flash sequence
   (bootloader to the other slot twice with `toggle-active-slot`, `avb_custom_key`, …) is exactly
   the official one.
8. **Lock** (wipes, explicit confirmation): offered only when (a) a flash finished without any
   error in this session, (b) of the file that passed the signature check, (c) `product` is still
   the same, (d) `unlocked=yes` right now (`canLock`, `src/machine.ts`). Never automatic.
9. **After.** We point to grapheneos.org for the verified boot key hash and to Auditor. We never
   show hashes as a source of truth ourselves.

Every log event (`onLog`) corresponds to a real step; the page prints them in a terminal.

## Threat model

- **Protects against:** a tampered, truncated or wrong-device image (signature + board check
  before writing, again right before writing); a server offering an older, validly signed
  release (minimum version); redirects to other hosts (origin check + the page's CSP
  `connect-src 'self' https://releases.grapheneos.org`); locking a phone without a working system
  (lock guard); running a stale engine after upstream changed (kill switch).
- **Does not protect against:** a compromise of ghostbee.io, its build or its hosting. The code
  that does the checks is served by us; an attacker who controls it can remove them and write
  their own `avb_custom_key`. The official installer has the same weakness towards one party
  (GrapheneOS); we add a second party. The phone's verified boot is the final check: compare the
  verified boot key hash on the boot screen with the one on grapheneos.org, and use Auditor.
- **Not a goal:** anonymity, hiding the download from releases.grapheneos.org (your browser
  talks to it directly), supporting devices or channels the official installer does not.

## Differences from the official installer

Everything below **adds** a check or removes a feature; nothing removes an upstream check.

| | Official (`web-install.js` @ `62ea6b7f`) | This engine |
|---|---|---|
| fastboot.js | `fastboot/ffe7e270/fastboot.min.mjs` | the same file, byte-identical (SHA-256 pinned) |
| Device allowlist | 21 codenames | the same 21, tested against upstream |
| Channel metadata | first word | full line: version, time, device, `stable` |
| Minimum version | none | stable at build time + floor, max age 90 days |
| Signature | not checked in the browser | SSHSIG Ed25519, built-in key, after download and again before flashing |
| `android-info.txt` | checked by fastboot.js during flashing | also checked before the first write |
| Unlock ability | not checked | `flashing get_unlock_ability`, stop on 0 |
| Lock | button always available | only after a verified, error-free flash in the session |
| Remove custom key (`erase:avb_custom_key`) | yes | **not offered**: use the official instructions |
| Download cache | IndexedDB, persistent | none: memory only, gone with the tab |
| Wake lock, `beforeunload`, reconnect, quota warning | yes | yes |
| Kill switch | n/a | off when upstream or the key changes |

Upstream code is not copied into `src/`: the flow is re-implemented in TypeScript following
`vendor/upstream/web-install.js` (the unmodified reference copy) step by step, with the upstream
comments kept where the logic is the same.

## How to verify

```sh
# 1. Vendored fastboot.js is the one grapheneos.org serves
curl -s https://grapheneos.org/js/fastboot/ffe7e270/fastboot.min.mjs | shasum -a 256
shasum -a 256 vendor/fastboot/ffe7e270/fastboot.min.mjs      # both fd333be3…b707

# 2. The reference copy is upstream web-install.js at the pinned commit
curl -s https://raw.githubusercontent.com/GrapheneOS/grapheneos.org/62ea6b7f071561ca9cfd52fe4c1a7f15af01a3ba/static/js/web-install.js | shasum -a 256
# 34913639…7207, as in src/upstream.ts

# 3. The built-in key is the one on grapheneos.org/install/cli
grep -o 'AAAAC3NzaC1lZDI1NTE5AAAAIIUg[^<]*' <(curl -s https://grapheneos.org/install/cli)

# 4. Tests (real GrapheneOS signature fixture included)
pnpm --filter @ghostbee/ghostbee-installer test
```

`test/fixtures/tangorpro-install-2026111800.zip.sig` is the real signature; its `.sha512` is the
SHA-512 of the real 1,821,781,839-byte zip, computed while streaming it from
releases.grapheneos.org on 2026-11-29 together with `ssh-keygen -Y verify`, which printed
`Good "factory images" signature for contact@grapheneos.org with ED25519 key SHA256:AhgH…FwM`.
The `synthetic-*` fixtures were made with `ssh-keygen -Y sign` and a throwaway key.

## Updating after an upstream change

1. Read the upstream diff of `static/js/web-install.js` (and fastboot.js if its path changed).
2. Port it, update `vendor/upstream/web-install.js`, `src/upstream.ts` hashes, the device list,
   and the README table. Re-run the tests.
3. A signing key change is never automated: verify the new key out of band (it is signed by the
   old one, see grapheneos.org/install/cli), update `src/key.ts`, re-run the tests.
4. Rebuild and deploy the site; the kill switch turns on again by itself.

## Using the engine

```ts
import { evaluateStatus, Installer } from '@ghostbee/ghostbee-installer';
import { browserNet } from '@ghostbee/ghostbee-installer/browser';
import { loadFastboot } from '@ghostbee/ghostbee-installer/fastboot';

const v = evaluateStatus(await (await fetch('/installer-status.json')).json(), new Date());
if (!v.available) throw new Error('use the official installer');
const fb = await loadFastboot({ inflateWorkerUrl: '/installer/vendor/ffe7e270/z-worker-pako.js' });
const inst = new Installer({
  device: fb.createDevice(), isFastbootFail: fb.isFastbootFail, net: browserNet,
  subtle: crypto.subtle, minVersion: v.minVersion, onLog: console.log,
});
await inst.connect();                    // user gesture: WebUSB chooser
await inst.unlock({ confirmed: true });  // after the user confirmed the wipe
await inst.refresh();
await inst.selectRelease();
await inst.download();                   // downloads + verifies
await inst.flash({ confirmed: true });
await inst.lock({ confirmed: true });    // only after a verified, error-free flash
```

The host page must serve `vendor/fastboot/ffe7e270/vendor/{z-worker-pako.js,pako_inflate.min.js}`
from its own origin and allow `connect-src https://releases.grapheneos.org` and `usb=(self)`.

Security reports: see [SECURITY.md](SECURITY.md).
