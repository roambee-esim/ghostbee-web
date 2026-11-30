#!/usr/bin/env node
/**
 * Prebuild: real prices for the home plans teaser (src/components/PlansTeaser.astro) and the
 * SoftwareApplication offer (src/lib/seo.ts). Fetches the Ghost plans endpoint and writes
 * src/data/plans.json (gitignored):
 *
 *   { "asOf": "2026-11-29", "source": "<version>", "globalFromEur": 5.9,
 *     "regions": [{ "id": "r:eu", "fromEur": 2.9 }, …], "nonstopFromEurPerDay": 1.76,
 *     "countriesFromEur": 2.9, "catalog": { … } }
 *
 * `catalog` (toCatalog) is the full list on sale, for /llms-full.txt, /facts.json and
 * /<page>.md (src/lib/llms.ts): every destination in the API's display order with its data plans
 * and Nonstop lengths (EUR + USD), the crypto coins and networks on offer and the credit limits.
 *
 * Prices are taken exactly as the API returns them (EUR minor units ÷ 100; the price list ends
 * in .90), nothing is rounded or invented. If the fetch fails or the answer does not look right,
 * any old plans.json is deleted and the build goes on: the teaser then shows "Soon" (offline
 * builds keep working).
 *
 * Env:
 *   GHOST_PLANS_URL  default https://ghostbee.io/api/v1/ghost/plans (the public Ghost proxy; the
 *                    API service binding does not exist at build time)
 *   GHOST_PLANS=off  skip the fetch (placeholder teaser)
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLANS_URL = 'https://ghostbee.io/api/v1/ghost/plans';
export const PLANS_JSON = join(dirname(fileURLToPath(import.meta.url)), '../src/data/plans.json');
/** The teaser's featured regions, in its order (ids from the API's `featured.regions`). */
export const TEASER_REGIONS = ['r:eu', 'r:bk', 'r:as', 'r:sea', 'r:am'];
const GLOBAL = 'r:glb';

const eur = (minor) => Math.round(minor) / 100;
const minOf = (xs) => (xs.length ? Math.min(...xs) : undefined);
const isMinor = (n) => Number.isInteger(n) && n > 0;

/** Lowest EUR data-plan price of one destination (minor units), or undefined. */
const lowestData = (d) => minOf((d?.plans ?? []).map((p) => p?.prices?.EUR).filter(isMinor));

/** The API answer (GhostPlansResponse) → the teaser's plans.json. Throws on a malformed answer. */
export function toTeaser(res, asOf = new Date().toISOString().slice(0, 10)) {
  if (res?.chargeCurrency !== 'EUR' || !Array.isArray(res.destinations))
    throw new Error('not a Ghost plans response');
  const byId = new Map(res.destinations.map((d) => [d.id, d]));
  const out = { asOf, source: String(res.version ?? '') };
  const g = lowestData(byId.get(GLOBAL));
  if (g !== undefined) out.globalFromEur = eur(g);
  const regions = TEASER_REGIONS.map((id) => ({ id, from: lowestData(byId.get(id)) }))
    .filter((r) => r.from !== undefined)
    .map((r) => ({ id: r.id, fromEur: eur(r.from) }));
  if (regions.length) out.regions = regions;
  const perDay = minOf(
    res.destinations.flatMap((d) =>
      (d.nonstop?.plans ?? []).map((p) => p?.perDayPrices?.EUR).filter(isMinor),
    ),
  );
  if (perDay !== undefined) out.nonstopFromEurPerDay = eur(perDay);
  const countries = minOf(
    res.destinations
      .filter((d) => d.kind === 'country')
      .map(lowestData)
      .filter((n) => n !== undefined),
  );
  if (countries !== undefined) out.countriesFromEur = eur(countries);
  if (out.globalFromEur === undefined && !regions.length && countries === undefined)
    throw new Error('no prices in the Ghost plans response');
  return out;
}

const gbOf = (mb) => Math.round((mb / 1024) * 100) / 100;

/**
 * The API answer → the full price list (`catalog` in plans.json): destinations in the `featured`
 * order (global, regions, countries; Nonstop is a property of each), then any the groups miss.
 * Plans without a positive EUR price are left out; nothing is rounded but MB → GB.
 */
export function toCatalog(res) {
  if (res?.chargeCurrency !== 'EUR' || !Array.isArray(res.destinations))
    throw new Error('not a Ghost plans response');
  const byId = new Map(res.destinations.map((d) => [d.id, d]));
  const order = [];
  for (const g of res.featured?.groups ?? [])
    if (g.key !== 'nonstop')
      for (const id of g.destinationIds ?? [])
        if (byId.has(id) && !order.includes(id)) order.push(id);
  for (const d of res.destinations) if (!order.includes(d.id)) order.push(d.id);
  const destinations = order.flatMap((id) => {
    const d = byId.get(id);
    const plans = (d.plans ?? [])
      .filter((p) => isMinor(p?.prices?.EUR))
      .map((p) => ({
        gb: gbOf(p.dataMb),
        days: p.days,
        eur: eur(p.prices.EUR),
        ...(isMinor(p.prices.USD) ? { usd: eur(p.prices.USD) } : {}),
      }));
    const ns = d.nonstop;
    const nsPlans = (ns?.plans ?? [])
      .filter((p) => isMinor(p?.prices?.EUR))
      .map((p) => ({
        days: p.days,
        eur: eur(p.prices.EUR),
        ...(isMinor(p.prices.USD) ? { usd: eur(p.prices.USD) } : {}),
        ...(isMinor(p.perDayPrices?.EUR) ? { perDayEur: eur(p.perDayPrices.EUR) } : {}),
      }));
    const nonstop = nsPlans.length
      ? {
          dailyGb: gbOf(ns.dailyMb),
          throttleKbps: ns.throttleKbps,
          minDays: ns.minDays,
          maxDays: ns.maxDays,
          fairUse: String(ns.fairUse ?? ''),
          plans: nsPlans,
        }
      : null;
    if (!plans.length && !nonstop) return [];
    return [{ id: d.id, name: String(d.name), kind: d.kind, plans, nonstop }];
  });
  const assets = (res.assets ?? [])
    .filter((a) => a?.enabled !== false)
    .map((a) => ({
      symbol: String(a.symbol),
      network: String(a.networkName ?? a.network),
      ...(isMinor(a.minOrderEurCents) ? { minOrderEur: eur(a.minOrderEurCents) } : {}),
    }));
  const c = res.credit ?? {};
  const credit =
    isMinor(c.minTopupCents) && isMinor(c.maxTopupCents) && isMinor(c.maxBalanceCents)
      ? {
          minTopupEur: eur(c.minTopupCents),
          maxTopupEur: eur(c.maxTopupCents),
          maxBalanceEur: eur(c.maxBalanceCents),
        }
      : undefined;
  return {
    destinations,
    assets,
    ...(credit ? { credit } : {}),
    ...(Number.isInteger(res.quoteMinutes) ? { quoteMinutes: res.quoteMinutes } : {}),
  };
}

export async function prepare(env = process.env, fetchImpl = fetch, file = PLANS_JSON) {
  rmSync(file, { force: true });
  if (env.GHOST_PLANS === 'off') {
    console.log('ghost plans: GHOST_PLANS=off, teaser without prices');
    return null;
  }
  const url = env.GHOST_PLANS_URL || PLANS_URL;
  try {
    const r = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const res = await r.json();
    const data = { ...toTeaser(res), catalog: toCatalog(res) };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(
      `ghost plans: prices from ${url} (global from €${data.globalFromEur ?? '–'}, Nonstop from €${data.nonstopFromEurPerDay ?? '–'}/day)`,
    );
    return data;
  } catch (e) {
    console.warn(
      `ghost plans: no prices (${e instanceof Error ? e.message : e}); the teaser shows "Soon"`,
    );
    return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await prepare();
