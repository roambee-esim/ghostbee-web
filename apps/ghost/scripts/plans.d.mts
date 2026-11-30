export const PLANS_URL: string;
export const PLANS_JSON: string;
export const TEASER_REGIONS: string[];
export interface TeaserPlans {
  asOf: string;
  source: string;
  globalFromEur?: number;
  regions?: { id: string; fromEur: number }[];
  nonstopFromEurPerDay?: number;
  countriesFromEur?: number;
  catalog?: PlanCatalog;
}
export interface CatalogPlan {
  gb: number;
  days: number;
  eur: number;
  usd?: number;
}
export interface CatalogNonstop {
  dailyGb: number;
  throttleKbps: number;
  minDays: number;
  maxDays: number;
  fairUse: string;
  plans: { days: number; eur: number; usd?: number; perDayEur?: number }[];
}
export interface CatalogDestination {
  id: string;
  name: string;
  kind: 'country' | 'region';
  plans: CatalogPlan[];
  nonstop: CatalogNonstop | null;
}
export interface PlanCatalog {
  destinations: CatalogDestination[];
  assets: { symbol: string; network: string; minOrderEur?: number }[];
  credit?: { minTopupEur: number; maxTopupEur: number; maxBalanceEur: number };
  quoteMinutes?: number;
}
export function toCatalog(res: unknown): PlanCatalog;
export function toTeaser(res: unknown, asOf?: string): TeaserPlans;
export function prepare(
  env?: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
  file?: string,
): Promise<TeaserPlans | null>;
