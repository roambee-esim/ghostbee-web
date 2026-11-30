import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { prepare, TEASER_REGIONS, toTeaser } from '../scripts/plans.mjs';

/** Prebuild prices (scripts/plans.mjs): Ghost plans response → src/data/plans.json, with fallback. */

const plan = (eur: number, dataMb = 1024, days = 7) => ({
  id: crypto.randomUUID(),
  kind: 'data',
  dataMb,
  days,
  prices: { EUR: eur, USD: eur + 100 },
});
const nonstop = (perDay: number[]) => ({
  kind: 'daily',
  dailyMb: 2048,
  throttleKbps: 1024,
  minDays: 1,
  maxDays: 30,
  fairUse: '…',
  plans: perDay.map((p, i) => ({
    id: crypto.randomUUID(),
    kind: 'daily',
    days: i + 1,
    dailyMb: 2048,
    throttleKbps: 1024,
    dataMb: 2048 * (i + 1),
    prices: { EUR: p * (i + 1), USD: p * (i + 1) },
    perDayPrices: { EUR: p, USD: p },
  })),
});
const RESPONSE = {
  version: 'v-test',
  chargeCurrency: 'EUR',
  destinations: [
    { id: 'r:glb', name: 'Global', kind: 'region', plans: [plan(1290), plan(590)], nonstop: null },
    { id: 'r:glp', name: 'Global+', kind: 'region', plans: [plan(190)], nonstop: null },
    {
      id: 'r:eu',
      name: 'Europe',
      kind: 'region',
      plans: [plan(590), plan(290)],
      nonstop: nonstop([290, 176]),
    },
    { id: 'r:as', name: 'Asia', kind: 'region', plans: [plan(490)], nonstop: null },
    { id: 'c:rs', name: 'Serbia', kind: 'country', plans: [plan(390)], nonstop: nonstop([190]) },
    {
      id: 'c:af',
      name: 'Afghanistan',
      kind: 'country',
      plans: [plan(290), plan(1290)],
      nonstop: null,
    },
  ],
  featured: { groups: [] },
  assets: [],
  markupPct: 0,
  quoteMinutes: 30,
  credit: {},
};

describe('toTeaser', () => {
  it('takes the lowest real EUR price of each group, exactly (minor units ÷ 100)', () => {
    const t = toTeaser(RESPONSE, '2026-11-29');
    expect(t).toEqual({
      asOf: '2026-11-29',
      source: 'v-test',
      globalFromEur: 5.9,
      regions: [
        { id: 'r:eu', fromEur: 2.9 },
        { id: 'r:as', fromEur: 4.9 },
      ],
      nonstopFromEurPerDay: 1.76,
      countriesFromEur: 2.9,
    });
    // Teaser order, only regions the API sells.
    expect(TEASER_REGIONS[0]).toBe('r:eu');
    // Every data price of the list ends in .90: nothing is rounded on the way.
    for (const v of [
      t.globalFromEur,
      t.countriesFromEur,
      ...(t.regions ?? []).map((r) => r.fromEur),
    ])
      expect(v?.toFixed(2)).toMatch(/\.90$/);
  });

  it('rejects answers that are not a Ghost plans response or have no prices', () => {
    expect(() => toTeaser({ error: 'feature_disabled' })).toThrow();
    expect(() => toTeaser({ ...RESPONSE, chargeCurrency: 'USD' })).toThrow();
    expect(() =>
      toTeaser({
        ...RESPONSE,
        destinations: [{ id: 'c:xx', kind: 'country', plans: [], nonstop: null }],
      }),
    ).toThrow(/no prices/);
  });
});

describe('prepare (prebuild)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghost-plans-'));
  const file = join(dir, 'data/plans.json');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const ok = (async () => new Response(JSON.stringify(RESPONSE))) as unknown as typeof fetch;

  it('writes plans.json from the endpoint (GHOST_PLANS_URL)', async () => {
    let asked = '';
    const f = (async (u: string) => {
      asked = u;
      return new Response(JSON.stringify(RESPONSE));
    }) as unknown as typeof fetch;
    const r = await prepare({ GHOST_PLANS_URL: 'https://example.test/plans' }, f, file);
    expect(asked).toBe('https://example.test/plans');
    expect(r?.globalFromEur).toBe(5.9);
    expect(JSON.parse(readFileSync(file, 'utf8')).nonstopFromEurPerDay).toBe(1.76);
  });

  it('falls back to the placeholder (no file, no throw) offline, on an error or when off', async () => {
    await prepare({}, ok, file);
    expect(existsSync(file)).toBe(true);
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await prepare({}, offline, file)).toBeNull();
    expect(existsSync(file)).toBe(false);

    writeFileSync(file, '{"asOf":"old"}');
    const forbidden = (async () =>
      new Response('{"error":"feature_disabled"}', { status: 403 })) as unknown as typeof fetch;
    expect(await prepare({}, forbidden, file)).toBeNull();
    expect(existsSync(file)).toBe(false);

    writeFileSync(file, '{"asOf":"old"}');
    expect(await prepare({ GHOST_PLANS: 'off' }, ok, file)).toBeNull();
    expect(existsSync(file)).toBe(false);
  });
});
