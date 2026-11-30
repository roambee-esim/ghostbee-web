/// <reference lib="dom" />
// @vitest-environment happy-dom
/**
 * "This browser isn't supported" for the Pixel installer (/install) and the App Kit USB method
 * (/apps): capability detection (src/lib/browser-support.ts, mocked environments), the panel
 * logic (components/support/support.ts) and the built pages in all 10 locales.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasEd25519 } from '@ghostbee/ghostbee-installer';
import { beforeAll, describe, expect, it } from 'vitest';
import { showSupport } from '../src/components/support/support';
import { detectSupport, type SupportEnv } from '../src/lib/browser-support';
import { dist } from './helpers/dist';

const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const pre = (l: string) => (l === 'en' ? '' : `${l}/`);

const err = (name: string) => Object.assign(new Error(name), { name });
/** A current Chrome on a computer: everything there. */
const chrome = (): SupportEnv => ({
  isSecureContext: true,
  usb: { getDevices: async () => [] },
  wakeLock: {},
  fullscreenEnabled: true,
  policy: { allowsFeature: () => true },
  subtle: globalThis.crypto.subtle,
});
const ed = { ed25519: hasEd25519 };

describe('browser support detection (by capability)', () => {
  it('a current Chromium browser passes, the installer Ed25519 probe included', async () => {
    expect(await detectSupport(ed, chrome())).toEqual({ ok: true, hard: [], soft: [] });
  });

  it('Firefox / Safari / iPhone: no WebUSB', async () => {
    const s = await detectSupport(ed, { ...chrome(), usb: undefined, wakeLock: undefined });
    expect(s.ok).toBe(false);
    expect(s.hard).toEqual(['no-webusb']);
    expect(s.soft).toEqual(['no-wakelock']);
  });

  it('WebUSB present but blocked by a permissions policy', async () => {
    const s = await detectSupport(ed, {
      ...chrome(),
      policy: { allowsFeature: (f) => f !== 'usb' },
    });
    expect(s.hard).toEqual(['usb-blocked']);
  });

  it('WebUSB present but getDevices() refused (shield, setting, extension)', async () => {
    for (const name of ['SecurityError', 'NotAllowedError']) {
      const env = {
        ...chrome(),
        policy: null,
        usb: {
          getDevices: async () => {
            throw err(name);
          },
        },
      };
      expect((await detectSupport({}, env)).hard, name).toEqual(['usb-blocked']);
    }
    // Another error is not "blocked" (the connect step reports it).
    const other = {
      ...chrome(),
      usb: {
        getDevices: async () => {
          throw err('InvalidStateError');
        },
      },
    };
    expect((await detectSupport({}, other)).ok).toBe(true);
  });

  it('a Chromium older than 137: no Ed25519 (installer only; the App Kit does not need it)', async () => {
    const noEd = {
      ...chrome(),
      subtle: {
        importKey: async () => {
          throw new DOMException('Unrecognized name.', 'NotSupportedError');
        },
      } as unknown as SubtleCrypto,
    };
    expect((await detectSupport(ed, noEd)).hard).toEqual(['no-ed25519']);
    expect((await detectSupport({}, noEd)).ok).toBe(true);
    // A probe that throws counts as "no".
    const boom = { ed25519: async () => Promise.reject(new Error('x')) };
    expect((await detectSupport(boom, chrome())).hard).toEqual(['no-ed25519']);
  });

  it('http (not a secure context) fails; several reasons are all listed', async () => {
    const s = await detectSupport(ed, {
      isSecureContext: false,
      usb: undefined,
      fullscreenEnabled: false,
      subtle: undefined,
    });
    expect(s.hard).toEqual(['insecure', 'no-webusb', 'no-ed25519']);
    expect(s.soft).toEqual(['no-fullscreen', 'no-wakelock']);
  });

  it('missing fullscreen / wake lock are only soft', async () => {
    const s = await detectSupport(ed, {
      ...chrome(),
      fullscreenEnabled: false,
      wakeLock: undefined,
    });
    expect(s.ok).toBe(true);
    expect(s.soft).toEqual(['no-fullscreen', 'no-wakelock']);
  });
});

describe('support panel', () => {
  const markup = (kind: string) => `
    <section data-bsup="${kind}" hidden>
      <ul>
        <li data-bsup-reason="insecure" hidden>i</li>
        <li data-bsup-reason="no-webusb" hidden>w</li>
        <li data-bsup-reason="usb-blocked" hidden>b</li>
        <li data-bsup-reason="no-ed25519" hidden>e</li>
      </ul>
    </section>
    <ul data-bsup-soft="${kind}" hidden>
      <li data-bsup-soft-reason="no-fullscreen" hidden>f</li>
      <li data-bsup-soft-reason="no-wakelock" hidden>l</li>
    </ul>`;
  const shown = (sel: string) =>
    [...document.querySelectorAll<HTMLElement>(sel)]
      .filter((e) => !e.hidden)
      .map((e) => e.textContent);

  it('shows the panel with only the failing reasons, and no soft notes', () => {
    document.body.innerHTML = markup('installer');
    showSupport('installer', {
      ok: false,
      hard: ['no-webusb', 'usb-blocked'],
      soft: ['no-wakelock'],
    });
    expect(document.querySelector<HTMLElement>('[data-bsup]')!.hidden).toBe(false);
    expect(shown('[data-bsup-reason]')).toEqual(['w', 'b']);
    expect(document.querySelector<HTMLElement>('[data-bsup-soft]')!.hidden).toBe(true);
  });

  it('keeps the panel hidden when supported and lists the soft notes', () => {
    document.body.innerHTML = markup('appkit');
    showSupport('appkit', { ok: true, hard: [], soft: ['no-fullscreen'] });
    expect(document.querySelector<HTMLElement>('[data-bsup]')!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('[data-bsup-soft]')!.hidden).toBe(false);
    expect(shown('[data-bsup-soft-reason]')).toEqual(['f']);
    showSupport('appkit', { ok: true, hard: [], soft: [] });
    expect(document.querySelector<HTMLElement>('[data-bsup-soft]')!.hidden).toBe(true);
  });
});

describe('built pages', () => {
  let out = '';
  beforeAll(async () => {
    out = await dist('preview');
  }, 240_000);
  const page = (p: string) => readFileSync(join(out, p), 'utf8');

  it('/install: a hidden panel with every reason, copy link, official installer, Beta notice', () => {
    for (const l of LOCALES) {
      const html = page(`${pre(l)}install.html`);
      const at = html.indexOf('data-bsup="installer"');
      expect(at, l).toBeGreaterThan(-1);
      const panel = html.slice(at, html.indexOf('</section>', at));
      expect(html.slice(html.lastIndexOf('<section', at), at + 40)).toMatch(/hidden|data-bsup/);
      for (const r of ['insecure', 'no-webusb', 'usb-blocked', 'no-ed25519'])
        expect(panel, `${l} ${r}`).toContain(`data-bsup-reason="${r}"`);
      expect(panel).toContain(
        `https://ghostbee.io/${l === 'en' ? '' : `${l}/`}install`.replace(/\/$/, ''),
      );
      expect(panel).toMatch(/data-copy="bsup-installer-url"/);
      expect(panel).toContain('href="https://grapheneos.org/install/web"');
      expect(panel).toMatch(/Firefox/);
      expect(html, l).toContain('class="ins-beta"');
      expect(html).toContain('ins__chip--beta');
    }
    const en = page('install.html');
    expect(en).toContain('This browser isn&#39;t supported');
    expect(en).toContain(
      'Not yet tested on every Pixel model. The official installer is the safest choice.',
    );
  });

  it('/apps: the USB panel keeps Obtainium (any browser) and needs no Ed25519', () => {
    for (const l of LOCALES) {
      const html = page(`${pre(l)}apps.html`);
      const at = html.indexOf('data-bsup="appkit"');
      expect(at, l).toBeGreaterThan(-1);
      const panel = html.slice(at, html.indexOf('</section>', at));
      expect(panel, l).toContain('class="bsup__ok"');
      expect(panel).not.toContain('data-bsup-reason="no-ed25519"');
      expect(panel).toContain('data-bsup-reason="no-webusb"');
      expect(panel).toContain('data-bsup-reason="usb-blocked"');
      expect(panel).toMatch(/Vanadium/);
    }
  });
});
