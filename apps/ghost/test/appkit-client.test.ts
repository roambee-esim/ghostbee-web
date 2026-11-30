import { existsSync, readFileSync } from 'node:fs';
import jsQR from 'jsqr';
import { encode } from 'uqr';
import { describe, expect, it, vi } from 'vitest';
import {
  enterFullscreen,
  exitFullscreen,
  FALLBACK_CLASS,
} from '../src/components/appkit/fullscreen';
import catalog from '../src/components/appkit/generated/catalog.json';
import {
  appLink,
  appsLink,
  importJson,
  obtainiumApp,
  sha256Hex,
} from '../src/components/appkit/obtainium';
import { fold, indexText, matches, rank } from '../src/components/appkit/search';
import {
  fromCode,
  fromHash,
  GHOSTBEE_ID,
  recommended,
  Selection,
  toCode,
  toShortHash,
} from '../src/components/appkit/selection';
import {
  blocker,
  canFinish,
  exitNeedsConfirm,
  initialState,
  next,
  prev,
  TERMS_KEY,
  TERMS_VERSION,
  withMethod,
  withSelection,
} from '../src/components/appkit/wizard';

type A = (typeof catalog.apps)[number] & {
  certs: string[];
  obtainium: {
    url: string;
    overrideSource?: string | null;
    additionalSettings?: Record<string, unknown>;
  };
};
const apps = catalog.apps as unknown as A[];
const sel = (
  o: {
    id: string;
    slug: string;
    presets?: string[];
    recommended?: boolean;
    recommendOrder?: number;
  }[],
) => o;
const selectable = sel(
  apps.map((a) => ({
    id: a.id,
    slug: a.slug,
    presets: (a.presets as string[]) ?? [],
    recommended: !!a.recommended,
    ...(a.recommendOrder ? { recommendOrder: a.recommendOrder as number } : {}),
  })),
);
const byId = (id: string) => apps.find((a) => a.id === id) as A;

describe('search index', () => {
  const idx = indexText({
    name: 'Mullvad VPN',
    developer: 'Mullvad VPN AB',
    id: 'net.mullvad.mullvadvpn',
    category: 'vpn',
    categoryLabels: ['VPN', 'VPN'],
    tags: ['wireguard'],
  });
  it('folds case and diacritics', () => {
    expect(fold('MÜLLVAD  vpn')).toBe('mullvad vpn');
    expect(fold('Señal')).toBe('senal');
  });
  it('matches every token as a substring, in any order', () => {
    expect(matches('mull', idx)).toBe(true);
    expect(matches('vpn mullvad', idx)).toBe(true);
    expect(matches('wireguard', idx)).toBe(true);
    expect(matches('signal', idx)).toBe(false);
    expect(matches('', idx)).toBe(true);
  });
  it('ranks name prefixes first', () => {
    const a = indexText({
      name: 'Signal',
      developer: 'x',
      id: 'org.signal',
      category: 'messengers',
      categoryLabels: [],
    });
    const b = indexText({
      name: 'Molly',
      developer: 'x',
      id: 'im.molly',
      category: 'messengers',
      categoryLabels: [],
      text: 'a fork of signal',
    });
    expect(rank('sig', a, 'Signal')).toBeLessThan(rank('sig', b, 'Molly'));
    expect(rank('zzz', a, 'Signal')).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('selection', () => {
  it('GhostBee is pre-selected and can be unticked (not locked)', () => {
    const s = new Selection(selectable);
    expect(s.ids).toEqual([GHOSTBEE_ID]);
    s.set(GHOSTBEE_ID, false);
    expect(s.ghostbeeOff).toBe(true);
    expect(s.size).toBe(0);
  });

  it('recommended: GhostBee first, then by recommendOrder; select-all adds exactly those', () => {
    const rec = recommended(selectable);
    expect(rec[0]?.id).toBe(GHOSTBEE_ID);
    expect(rec.map((r) => r.recommendOrder)).toEqual(
      [...rec.map((r) => r.recommendOrder)].sort((a, b) => (a ?? 0) - (b ?? 0)),
    );
    const s = new Selection(selectable);
    const added = s.selectRecommended();
    expect(added).not.toContain(GHOSTBEE_ID);
    expect(s.ids.sort()).toEqual(rec.map((r) => r.id).sort());
    expect(s.selectRecommended()).toEqual([]);
  });

  it('presets add their apps (and GhostBee)', () => {
    const s = new Selection(selectable, []);
    s.addPreset('messengers');
    expect(s.has(GHOSTBEE_ID)).toBe(true);
    expect(s.size).toBeGreaterThan(3);
  });

  it('the QR code link is short and rebuilds the same selection', () => {
    const all = selectable.map((a) => a.id);
    const code = toCode(selectable, all);
    expect(code.length).toBeLessThanOrEqual(Math.ceil(selectable.length / 6) + 1);
    expect(fromCode(selectable, code).sort()).toEqual([...all].sort());
    const some = [GHOSTBEE_ID, selectable[5]?.id as string];
    expect(fromHash(selectable, toShortHash(selectable, some))).toEqual(
      selectable.map((a) => a.id).filter((id) => some.includes(id)),
    );
    expect(fromHash(selectable, '#apps=ghostbee')).toEqual([GHOSTBEE_ID]);
    expect(fromHash(selectable, '#other')).toBeNull();
    expect(fromHash(selectable, '#k=!!!')).toEqual([]);
  });

  it('the QR encodes the short ghostbee.io link and decodes back (jsQR)', () => {
    const url = `https://ghostbee.io/apps${toShortHash(
      selectable,
      selectable.map((a) => a.id),
    )}`;
    expect(url.length).toBeLessThan(60);
    const qr = encode(url, { ecc: 'M', border: 2 });
    const scale = 6;
    const n = qr.size * scale;
    const rgba = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const on = qr.data[Math.floor(y / scale)]?.[Math.floor(x / scale)];
        const i = (y * n + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = on ? 0 : 255;
        rgba[i + 3] = 255;
      }
    expect(jsQR(rgba, n, n)?.data).toBe(url);
  });
});

describe('Obtainium import (export schema v2, pinned certificates)', () => {
  const chosen = ['io.ghostbee.app', 'org.thoughtcrime.securesms', 'net.mullvad.mullvadvpn'].map(
    byId,
  );
  const json = JSON.parse(importJson(chosen, new Date('2026-11-29T12:00:00Z')));

  it('has the v2 envelope and one entry per app in order', () => {
    expect(json.schemaVersion).toBe(2);
    expect(json.exportedAt).toBe('2026-11-29T12:00:00.000Z');
    expect(json.apps.map((a: { id: string }) => a.id)).toEqual(chosen.map((a) => a.id));
  });

  it('each entry has the fields Obtainium App.fromJson needs; additionalSettings is a JSON string', () => {
    for (const e of json.apps) {
      for (const k of ['id', 'url', 'author', 'name']) expect(typeof e[k]).toBe('string');
      expect(typeof e.additionalSettings).toBe('string');
      const s = JSON.parse(e.additionalSettings);
      expect(s.autoApkFilterByArch).toBe(true);
      expect(e.url).toMatch(/^https:\/\//);
    }
  });

  it('pins every certificate (newline-separated), Signal with both lineage certificates', () => {
    const signal = json.apps.find((e: { id: string }) => e.id === 'org.thoughtcrime.securesms');
    const pins = JSON.parse(signal.additionalSettings).allowedSigningCertHashes.split('\n');
    expect(pins).toEqual(byId('org.thoughtcrime.securesms').certs);
    expect(pins).toHaveLength(2);
    const gb = JSON.parse(json.apps[0].additionalSettings);
    expect(gb.allowedSigningCertHashes).toBe(
      'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53',
    );
    expect(gb.versionExtractionRegEx).toBe('ghostbee-(\\d+\\.\\d+\\.\\d+)\\.apk');
    expect(json.apps[0].url).toBe('https://ghostbee.io/guide/download');
  });

  it('deep links carry the same entries', () => {
    const one = appLink(chosen[1] as A);
    expect(one.startsWith('obtainium://app/')).toBe(true);
    expect(JSON.parse(decodeURIComponent(one.slice('obtainium://app/'.length)))).toEqual(
      obtainiumApp(chosen[1] as A),
    );
    const many = appsLink(chosen);
    expect(JSON.parse(decodeURIComponent(many.slice('obtainium://apps/'.length)))).toHaveLength(3);
  });

  it('checksum is the SHA-256 of the file text', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('wizard step gating', () => {
  const s0 = initialState({ started: true, path: 'has-os', selected: 2, usbSupported: true });
  it('only step 1 before the fullscreen session starts', () => {
    const s = initialState();
    expect(blocker(s, 'choose')).toBeNull();
    expect(blocker(s, 'review')).toBe('not-started');
  });
  it('review and method need at least one app', () => {
    expect(blocker(withSelection(s0, 0), 'review')).toBe('no-apps');
    expect(blocker(s0, 'review')).toBeNull();
    expect(blocker(s0, 'method')).toBeNull();
  });
  it('USB needs WebUSB and the Installer Terms; Obtainium does not', () => {
    expect(blocker(s0, 'install')).toBeNull();
    const usb = withMethod(s0, 'usb');
    expect(blocker(usb, 'install')).toBe('terms');
    expect(blocker({ ...usb, termsAccepted: true }, 'install')).toBeNull();
    expect(blocker({ ...usb, termsAccepted: true, usbSupported: false }, 'install')).toBe(
      'usb-unsupported',
    );
  });
  it('finish only after the install step; nothing moves while a USB install runs', () => {
    const s = { ...s0, step: 'install' as const };
    expect(blocker(s, 'finish')).toBe('not-installed');
    const running = { ...withMethod(s, 'usb'), termsAccepted: true, install: 'running' as const };
    for (const to of ['choose', 'review', 'method', 'finish'] as const)
      expect(blocker(running, to)).toBe('running');
    expect(exitNeedsConfirm(running)).toBe(true);
    expect(withSelection(running, 5).install).toBe('running');
    expect(withMethod(running, 'obtainium')).toBe(running);
    const done = { ...running, install: 'done' as const };
    expect(blocker(done, 'finish')).toBeNull();
    // the optional wallpaper step comes between install and finish
    expect(next(done)).toBe('wallpaper');
    expect(prev(done)).toBe('method');
  });
  it('closing after a USB install needs the "USB debugging is off" confirmation', () => {
    const fin = {
      ...s0,
      method: 'usb' as const,
      termsAccepted: true,
      install: 'done' as const,
      step: 'finish' as const,
    };
    expect(canFinish(fin)).toBe(false);
    expect(canFinish({ ...fin, usbOffConfirmed: true })).toBe(true);
    expect(canFinish({ ...fin, method: 'obtainium' as const })).toBe(true);
  });
  it('shares the terms acceptance key with the GhostBee Pixel installer', () => {
    const gate = new URL('../src/components/installer/gate.ts', import.meta.url);
    if (!existsSync(gate)) return;
    const src = readFileSync(gate, 'utf8');
    expect(src).toContain(`ACCEPT_KEY = '${TERMS_KEY}'`);
    expect(src).toContain(`TERMS_VERSION = '${TERMS_VERSION}'`);
  });
});

describe('fullscreen', () => {
  const el = () => {
    const c = new Set<string>();
    return { classList: { add: (x: string) => c.add(x), remove: (x: string) => c.delete(x) }, c };
  };
  const doc = (o: Record<string, unknown> = {}) => {
    const c = new Set<string>();
    return {
      documentElement: {
        classList: { add: (x: string) => c.add(x), remove: (x: string) => c.delete(x) },
      },
      c,
      ...o,
    };
  };
  it('uses the Fullscreen API when it is there', async () => {
    const e = { ...el(), requestFullscreen: vi.fn(async () => {}) };
    expect(await enterFullscreen(e, doc())).toBe('native');
    expect(e.requestFullscreen).toHaveBeenCalled();
  });
  it('falls back to filling the window when the API is missing or refuses', async () => {
    const e = el();
    const d = doc();
    expect(await enterFullscreen(e, d)).toBe('fallback');
    expect(e.c.has(FALLBACK_CLASS)).toBe(true);
    const denied = {
      ...el(),
      requestFullscreen: vi.fn(async () =>
        Promise.reject(new TypeError('Permissions check failed')),
      ),
    };
    expect(await enterFullscreen(denied, doc())).toBe('fallback');
    await exitFullscreen(e, d);
    expect(e.c.has(FALLBACK_CLASS)).toBe(false);
  });
});

describe('honest log (source checks)', () => {
  const src = (f: string) =>
    readFileSync(new URL(`../src/components/appkit/${f}`, import.meta.url), 'utf8');
  it('the Obtainium path never logs PASS or a signature check', () => {
    const main = src('appkit.ts');
    const body = main.slice(
      main.indexOf('async function prepareObtainium'),
      main.indexOf('function drawQr'),
    );
    expect(body.length).toBeGreaterThan(200);
    expect(body).not.toMatch(
      /log\.pass|term\.pass|term\.signature|term\.digest|term\.cert\b|TEST PASSED/,
    );
    expect(main).not.toMatch(/log\.pass/);
  });
  it('PASS is logged in one place only, right after a successful verifyApk()', () => {
    const inst = src('installer.ts');
    expect(inst.match(/log\.pass\(/g)).toHaveLength(1);
    const before = inst.slice(0, inst.indexOf('log.pass('));
    expect(before).toMatch(/if \(!report\.ok\) \{[\s\S]*continue; \/\/ fail closed/);
  });
  it('no eval or Function() in the App Kit code', () => {
    for (const f of ['appkit.ts', 'installer.ts', 'apk-verify.ts', 'webadb.ts', 'obtainium.ts'])
      expect(src(f)).not.toMatch(/\beval\(|new Function\(/);
  });
});
