/**
 * What this engine was derived from, pinned. The build-time kill switch (status.ts,
 * `buildStatus`) compares the upstream files with these hashes: any change turns the installer
 * off ("temporarily unavailable, please use the official installer") until a maintainer has
 * reviewed the upstream change, ported it and updated this file.
 *
 * Checked by test/vendor.test.ts: the vendored files must hash to exactly these values.
 */
export const UPSTREAM = {
  webInstaller: {
    repo: 'https://github.com/GrapheneOS/grapheneos.org',
    path: 'static/js/web-install.js',
    commit: '62ea6b7f071561ca9cfd52fe4c1a7f15af01a3ba',
    committed: '2026-06-09',
    /** SHA-256 of static/js/web-install.js at `commit` (= vendor/upstream/web-install.js). */
    sha256: '34913639a5d3fa9226a52ccb7c4cc2188f0858d667b283cfe7598bf7bed37207',
    /** Fetched by the build to detect upstream changes. */
    rawMainUrl:
      'https://raw.githubusercontent.com/GrapheneOS/grapheneos.org/main/static/js/web-install.js',
  },
  fastboot: {
    repo: 'https://github.com/GrapheneOS/fastboot.js',
    commit: 'ffe7e270061b95fe0f0f3abd1aa7d3c28999d1d9',
    /** The official installer imports exactly these files; ours are byte-identical copies. */
    servedFrom: 'https://grapheneos.org/js/fastboot/ffe7e270/',
    files: {
      'fastboot.min.mjs': 'fd333be30908394575ad74521a5cc93dbe198c1039d9fcd45b7692ca9c71b707',
      'vendor/z-worker-pako.js': '4dd4ec340ff7e1cacb171ad5dc4ba1473d15afe05e2282bd96ed9223c4f237d0',
      'vendor/pako_inflate.min.js':
        'a28943ae9c59676f5d616145b8367704da5b989be7136a03de0a95408718972c',
    },
  },
  nobleHashes: {
    version: '2.4.0',
    integrity:
      'sha512-X5XaVWZIBCT7HHZGm5I7ZQXDwLG+bGXuSrMQAW+7Zvl87h1kmc1ZB1VSRJcpUfoUrGQp4Fkoxm5kZ+Ms+aW+eA==',
    files: {
      'sha2.js': '471746bba6ec4c6238ca41358d1d3b40b6ff31cf3363f0b4d550c649c1a8e83b',
      '_md.js': '60cf3010fda89e3e4d3f0e7ff1ce249e9c467f34b4fd41b6fd6101d9f69be763',
      '_u64.js': 'b09da8c07fe8187c07649494cdb7cd0bcf13df90b506a9473d19e4d5f8c2e102',
      'utils.js': '037ad49adb78168b6b699598fd33f85f7877456b1d28b4d032e2a1a16807947c',
    },
  },
} as const;

/**
 * Extracts `const supportedDevices = [...]` from a web-install.js source. Used by the build
 * check and the tests to prove our allowlist equals upstream's, element for element.
 */
export function upstreamDeviceList(source: string): string[] | null {
  const m = /const\s+supportedDevices\s*=\s*\[([^\]]*)\]/.exec(source);
  if (!m?.[1]) return null;
  return [...m[1].matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1] as string);
}
