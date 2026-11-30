# Security policy

The GhostBee Pixel installer writes an operating system to people's phones, so we treat every
report as urgent.

## Reporting

- Email **security@roambee.io** (T&T 2026 Ltd, trading as Roambee / GhostBee). Please include
  the page URL, browser and version, phone model, the installer log (the terminal panel) and
  steps to reproduce. Don't include personal data you don't need to share.
- Please don't open a public issue for a vulnerability, and don't report problems with this
  installer to the GrapheneOS project: it is not theirs.
- We acknowledge within 2 working days. If a report affects what is written to a phone, we
  switch the installer off (`GHOST_INSTALLER_OFF=1` + deploy) first and investigate second.

## Scope

In scope: this package (`src/`, the vendoring and pinning in `vendor/` and `src/upstream.ts`),
the installer page on ghostbee.io (`/install`), its headers (CSP per path) and the kill switch
(`/installer-status.json`).

Especially interesting: any way to make the engine write an image that was not signed by the
built-in GrapheneOS key, an image for another device, a release older than the minimum, to lock
the bootloader without a verified, complete install, to load code or data from an origin other
than ghostbee.io and releases.grapheneos.org, or to keep the installer on after an upstream change.

Out of scope: GrapheneOS itself and releases.grapheneos.org (report those to GrapheneOS), browser
WebUSB bugs, social engineering, attacks that need control of the user's computer.

## What we promise

- Fail closed: an error in a check never results in writing to the phone.
- Pinned, byte-identical upstream code with hashes checked by the tests.
- No analytics, no third-party scripts, no cookies on the installer page.
- An independent security review before the first public release and after every change to the
  flashing logic (planned; not done yet at version 0.1.0).
