import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../scripts/appkit.mjs';
import {
  appKey,
  CATEGORIES,
  GHOSTBEE_CERT,
  normalizeCatalog,
  PRESETS,
  sizeSourceOf,
  validateApp,
  validateCatalog,
} from '../scripts/appkit-schema.mjs';
import allowlist from '../src/components/appkit/generated/allowlist.json';
import catalog from '../src/components/appkit/generated/catalog.json';

const root = new URL('..', import.meta.url).pathname;
const repo = join(root, '../..');
const seed = JSON.parse(readFileSync(join(root, 'scripts/appkit-seed.json'), 'utf8'));
const en = JSON.parse(readFileSync(join(repo, 'packages/i18n/locales/en/ghostApps.json'), 'utf8'));
type App = (typeof catalog.apps)[number] & Record<string, unknown>;
const apps = catalog.apps as App[];

describe('App Kit catalog schema', () => {
  it('the seed and the catalog the build uses are valid', () => {
    expect(validateCatalog(seed)).toEqual([]);
    const { cat } = loadCatalog();
    expect(validateCatalog(cat)).toEqual([]);
  });

  it('reads the researched catalog when it exists', () => {
    const research = join(root, 'scripts/appkit-catalog.json');
    if (!existsSync(research)) return;
    expect(catalog.source).toBe('scripts/appkit-catalog.json');
    const raw = JSON.parse(readFileSync(research, 'utf8'));
    const n = normalizeCatalog(raw);
    expect(n.apps.length).toBe(raw.apps.length);
    expect(n.builtins.length).toBe(raw.builtins.length);
  });

  it('rejects bad entries', () => {
    const good = seed.apps[1];
    expect(validateApp(good)).toEqual([]);
    const bad = (o: Record<string, unknown>) => validateApp({ ...good, ...o });
    expect(bad({ id: 'not a package' })).not.toEqual([]);
    expect(bad({ site: 'http://insecure.example' })).not.toEqual([]);
    expect(bad({ category: 'nope' })).not.toEqual([]);
    expect(bad({ play: 'maybe' })).not.toEqual([]);
    expect(bad({ certs: ['AB:CD'] })).not.toEqual([]);
    expect(bad({ certs: [] })).not.toEqual([]);
    expect(bad({ presets: ['unknown'] })).not.toEqual([]);
    expect(bad({ accrescent: 'https://evil.example/app/x' })).not.toEqual([]);
    expect(validateApp({ ...seed.apps[0], certs: [`${'00:'.repeat(31)}00`] })).toContain(
      'io.ghostbee.app: GhostBee must pin the release certificate',
    );
  });

  it('maps research size sources onto build-time resolvers', () => {
    expect(
      sizeSourceOf({
        method: 'github-release',
        endpoint: 'https://api.github.com/repos/a/b/releases/latest',
        assetRegex: 'x',
      }),
    ).toMatchObject({ type: 'github', repo: 'a/b' });
    expect(
      sizeSourceOf({
        method: 'json-then-head',
        endpoint: 'https://x.example/l.json',
        field: 'url',
      }),
    ).toMatchObject({ type: 'json', urlField: 'url' });
    expect(
      sizeSourceOf({
        method: 'html-index-then-head',
        endpoint: 'https://d.example/',
        note: 'Newest version folder, then HEAD App-<ver>-arm64.apk',
      }),
    ).toMatchObject({ folderFile: 'App-<ver>-arm64.apk' });
    expect(sizeSourceOf(null)).toEqual({ type: 'none' });
  });
});

describe('generated catalog', () => {
  it('GhostBee is first, recommended #1, pinned to our release certificate', () => {
    expect(apps[0]?.id).toBe('io.ghostbee.app');
    expect(apps[0]?.recommended).toBe(true);
    expect(apps[0]?.recommendOrder).toBe(1);
    expect(apps[0]?.certs).toEqual([GHOSTBEE_CERT]);
    expect((apps[0]?.obtainium as { url: string } | undefined)?.url).toBe(
      'https://ghostbee.io/guide/download',
    );
  });

  it('recommended apps have unique orders 1…n and an EN "why we recommend it" line', () => {
    const rec = apps
      .filter((a) => a.recommended)
      .sort((a, b) => (a.recommendOrder as number) - (b.recommendOrder as number));
    expect(rec.length).toBeGreaterThanOrEqual(8);
    expect(rec.length).toBeLessThanOrEqual(12);
    expect(rec.map((a) => a.recommendOrder)).toEqual(rec.map((_, i) => i + 1));
    for (const a of rec) expect(en.apps[appKey(a.id)]?.rec, a.id).toMatch(/\S/);
  });

  it('every app has a vendored logo or none (never a remote URL), categories and presets we know', () => {
    for (const a of apps) {
      if (a.logoFile) {
        expect(a.logoFile).toMatch(/^\/apps\/[\w.]+\.png$/);
        expect(existsSync(join(root, 'public', a.logoFile)), a.id).toBe(true);
      }
      expect(CATEGORIES).toContain(a.category);
      for (const p of (a.presets as string[]) ?? []) expect(PRESETS).toContain(p);
      expect(en.categories[a.category], a.category).toBeTruthy();
    }
    const notice = readFileSync(join(root, 'public/apps/NOTICE.txt'), 'utf8');
    for (const a of apps) if (a.logoFile) expect(notice).toContain(`${a.id}.png`);
    expect(notice).toMatch(/MIT License/);
  });

  it('USB allowlist: only apps with a cross-checked fingerprint, never GhostBee, exact URLs', () => {
    const list = allowlist.apps as Record<string, { url: string }>;
    for (const a of apps) {
      if (a.certVerified === false) expect(list[a.id], a.id).toBeUndefined();
      if (list[a.id]) expect(list[a.id]?.url).toBe((a.resolved as { url: string }).url);
    }
    expect(list['io.ghostbee.app']).toBeUndefined();
  });

  it('presets and categories have labels in EN', () => {
    for (const p of PRESETS) expect(en.presets[p], p).toBeTruthy();
    for (const c of CATEGORIES) expect(en.categories[c], c).toBeTruthy();
  });

  it('every app has its why and one-line description in the ghostApps catalog (EN = catalog text)', () => {
    for (const a of apps) {
      const t = en.apps[appKey(a.id)];
      expect(t?.why, a.id).toMatch(/\S/);
      expect(t?.desc, a.id).toMatch(/\S/);
      if (a.id !== 'io.ghostbee.app') expect(t.why, a.id).toBe(a.why);
      expect(t.desc, a.id).toBe(a.description);
    }
  });

  it('APKs over the proxy cap are not offered on the USB path', () => {
    const list = allowlist.apps as Record<string, { url: string; maxBytes: number }>;
    for (const a of apps) {
      const size = (a.resolved as { size: number | null }).size;
      if (size && size > 200 * 1024 * 1024) {
        expect(a.direct, a.id).toBe(false);
        expect(list[a.id], a.id).toBeUndefined();
      }
    }
  });

  it('no overclaiming words in app texts', () => {
    const bad = /\banonymous\b|untraceable|100\s?% private/i;
    for (const a of apps)
      for (const s of [a.why, a.description, a.risks].filter(Boolean) as string[])
        expect(bad.test(s), `${a.id}: ${s}`).toBe(false);
  });
});

describe('ghostApps i18n', () => {
  it('validates in all 10 locales (keys, plurals, placeholders, tags)', () => {
    const out = execFileSync(
      process.execPath,
      [join(repo, 'scripts/i18n-validate.mjs'), '--ns', 'ghostApps', '--summary'],
      {
        encoding: 'utf8',
      },
    );
    expect(out).toContain('all good');
    for (const l of ['zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'])
      expect(existsSync(join(repo, `packages/i18n/locales/${l}/ghostApps.json`)), l).toBe(true);
  });
});
