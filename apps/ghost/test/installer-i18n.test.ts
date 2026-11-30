/**
 * `ghost.installer.*`, `ghost.browserSupport.*` and `ghost.legal.installer*`: every key in all 10 locales, placeholders
 * kept, the convenience-translation notice, no forbidden words, the tool name without
 * "GrapheneOS".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANNED } from '../src/lib/library';

const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const dir = join(import.meta.dirname, '../../../packages/i18n/locales');
const load = (l: string) => JSON.parse(readFileSync(join(dir, l, 'ghost.json'), 'utf8'));
const pick = (d: Record<string, unknown>) => ({
  installer: d.installer,
  legal: d.legal,
  browserSupport: d.browserSupport,
});

function leaves(v: unknown, p = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof v === 'string') out.set(p, v);
  else if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) leaves(x, `${p}[${i}]`, out);
  } else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) leaves(x, p ? `${p}.${k}` : k, out);
  return out;
}
const placeholders = (s: string) =>
  [...s.matchAll(/\{\{\w+\}\}|<\/?code>/g)].map((m) => m[0]).sort();
const en = leaves(pick(load('en')));

/** Claims we must never make about the installer (study §5.2/§5.3) plus the site style list. */
const FORBIDDEN = [
  ...BANNED,
  /GrapheneOS Installer/,
  /GhostBee GrapheneOS/i,
  /safer than the official/i,
  /as safe as the official/i,
  /official GhostBee/i,
  /approved by GrapheneOS/i,
  /endorsed by GrapheneOS(?!\.)/i,
];

describe('installer i18n', () => {
  it('EN has the installer and legal groups', () => {
    expect(en.size).toBeGreaterThan(200);
    expect(en.get('installer.hero.unofficial')).toBe(
      'Unofficial. Not affiliated with or endorsed by GrapheneOS. Downloads official GrapheneOS releases directly from releases.grapheneos.org.',
    );
  });
  it.each(LOCALES)('%s has exactly the EN keys, non-empty, with the same placeholders', (l) => {
    const m = leaves(pick(load(l)));
    expect([...m.keys()].sort()).toEqual([...en.keys()].sort());
    for (const [k, v] of m) {
      expect(v.trim(), `${l} ${k}`).not.toBe('');
      expect(placeholders(v), `${l} ${k}`).toEqual(placeholders(en.get(k) as string));
    }
  });
  it.each(LOCALES.filter((l) => l !== 'en'))(
    '%s legal pages are marked as a convenience translation',
    (l) => {
      const d = load(l);
      expect(d.legal.convenience).not.toBe(d.legal.binding);
      expect(d.legal.convenience).not.toBe(load('en').legal.convenience);
    },
  );
  it.each(LOCALES)('%s keeps the legal facts (company, ICO number, contacts)', (l) => {
    const all = [...leaves(load(l).legal).values()].join('\n');
    for (const fact of [
      'T&T 2026 Ltd',
      '17490180',
      'ZC289986',
      'support@roambee.io',
      'releases.grapheneos.org',
      'WC2H 9JQ',
    ])
      expect(all, `${l} ${fact}`).toContain(fact);
  });
  it.each(LOCALES)('%s uses no forbidden words or claims', (l) => {
    for (const [k, v] of leaves(pick(load(l))))
      for (const re of FORBIDDEN) expect(v, `${l} ${k} ${re}`).not.toMatch(re);
  });
  it('the tool name never contains "Graphene"', () => {
    for (const l of LOCALES) expect(load(l).installer.name).not.toMatch(/graphene/i);
  });
});
