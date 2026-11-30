#!/usr/bin/env node
/**
 * App Kit research check (manual, never part of the build): downloads each app's current official
 * APK (the URL scripts/appkit.mjs resolved into generated/catalog.json), then
 *
 *   - reads the signer certificate(s) with `apksigner verify --print-certs -v` (Android
 *     build-tools; the Play "Source Stamp" signer is ignored) and compares them with the pins;
 *   - reads package name and version with `aapt2 dump badging`;
 *   - runs a static tracker scan: the Exodus Privacy tracker code signatures
 *     (https://reports.exodus-privacy.eu.org/api/trackers) against the dex class names.
 *
 * Each APK is deleted right after it is checked (disk), one at a time. Results go to a JSON file
 * (resumable: apps already checked against the same URL are skipped).
 *
 *   node scripts/appkit-scan.mjs --out /tmp/scan.json [--only org.fossify.notes,app.olauncher]
 *
 * Exit 1 when an APK's signer is not among the catalog's pins (a key change to review) or the
 * package name differs. Needs ANDROID_HOME (or ~/Library/Android/sdk) with build-tools 37.0.0.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const outFile = arg('--out') ?? join(tmpdir(), 'appkit-scan.json');
const only = arg('--only')?.split(',');
const sdk = process.env.ANDROID_HOME ?? join(process.env.HOME ?? '', 'Library/Android/sdk');
const BT = join(sdk, 'build-tools', process.env.BUILD_TOOLS ?? '37.0.0');
const UA = 'ghostbee-appkit-scan/1 (+https://ghostbee.io/apps)';
const hex = (h) => h.toUpperCase().match(/.{2}/g).join(':');

const catalog = JSON.parse(
  readFileSync(join(root, 'src/components/appkit/generated/catalog.json'), 'utf8'),
);
const out = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : {};
const trackers = Object.values(
  (
    await (
      await fetch('https://reports.exodus-privacy.eu.org/api/trackers', {
        headers: { 'user-agent': UA },
      })
    ).json()
  ).trackers,
)
  .filter((t) => t.code_signature)
  .map((t) => ({ name: t.name, re: new RegExp(t.code_signature) }));

const problems = [];
for (const a of catalog.apps) {
  const url = a.resolved?.url;
  if (!url || (only && !only.includes(a.id))) continue;
  if (out[a.id]?.url === url && out[a.id]?.certs?.length) continue;
  const dir = mkdtempSync(join(tmpdir(), 'appkit-scan-'));
  const apk = join(dir, 'app.apk');
  const r = { url, scannedAt: new Date().toISOString().slice(0, 16) };
  try {
    const dl = spawnSync('curl', ['-sSfL', '--retry', '3', '-A', UA, '-o', apk, url], {
      encoding: 'utf8',
      timeout: 600_000,
    });
    if (dl.status !== 0) throw new Error(`download: ${dl.stderr.trim()}`);
    r.bytes = statSync(apk).size;
    r.sha256 = createHash('sha256').update(readFileSync(apk)).digest('hex');
    const v = spawnSync(join(BT, 'apksigner'), ['verify', '--print-certs', '-v', apk], {
      encoding: 'utf8',
    });
    r.verified = /^Verifies$/m.test(v.stdout);
    r.certs = [
      ...new Set(
        v.stdout
          .split('\n')
          .filter((l) => !/Source Stamp/i.test(l))
          .map((l) => /certificate SHA-256 digest: ([0-9a-f]{64})/.exec(l)?.[1])
          .filter(Boolean)
          .map(hex),
      ),
    ];
    const b = spawnSync(join(BT, 'aapt2'), ['dump', 'badging', apk], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    }).stdout;
    r.package = /package: name='([^']+)'/.exec(b)?.[1];
    r.versionName = /versionName='([^']*)'/.exec(b)?.[1];
    const dexes = spawnSync('unzip', ['-Z1', apk], { encoding: 'utf8', maxBuffer: 64 << 20 })
      .stdout.split('\n')
      .filter((f) => /^classes\d*\.dex$/.test(f));
    const classes = new Set();
    for (const d of dexes) {
      const s = spawnSync('sh', ['-c', 'unzip -p "$0" "$1" | strings -a -n 6', apk, d], {
        encoding: 'utf8',
        maxBuffer: 1 << 30,
      }).stdout;
      for (const m of s.matchAll(/L([a-zA-Z_$][\w$]*(?:\/[\w$]+)+);/g))
        classes.add(m[1].replace(/\//g, '.'));
    }
    r.trackers = trackers
      .filter((t) => [...classes].some((c) => t.re.test(c)))
      .map((t) => t.name)
      .sort();
    const unpinned = r.certs.filter((c) => !a.certs.includes(c));
    if (!r.verified) problems.push(`${a.id}: apksigner did not verify the APK`);
    if (unpinned.length) problems.push(`${a.id}: signer ${unpinned.join(', ')} is not pinned`);
    if (r.package !== a.id) problems.push(`${a.id}: APK package is ${r.package}`);
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  out[a.id] = r;
  writeFileSync(outFile, `${JSON.stringify(out, null, 1)}\n`);
  console.log(
    a.id,
    r.error ??
      `${r.versionName} ${(r.bytes / 1048576).toFixed(1)} MB trackers=${r.trackers.join(',') || 0}`,
  );
}
for (const p of problems) console.error(`appkit-scan: ${p}`);
process.exit(problems.length ? 1 : 0);
