export const CATEGORIES: string[];
export const PRESETS: string[];
export const LICENSE_KINDS: string[];
export const PLAY: string[];
export const SIZE_SOURCES: string[];
export const GHOSTBEE_ID: string;
export const GHOSTBEE_CERT: string;
export function fingerprint(fp: string): string;
export function appKey(id: string): string;
export function validateApp(a: unknown): string[];
export function validateCatalog(cat: unknown): string[];
export function trackersOf(
  t: unknown,
): { exodus: string[] | null; exodusVersion: string | null; scan: string[] | null } | null;
export function sizeSourceOf(src: unknown): Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: catalog JSON of two schemas
export function normalizeCatalog(raw: any): any;
// biome-ignore lint/suspicious/noExplicitAny: catalog JSON
export function finalizeCatalog(cat: any, seed: any): any;
// biome-ignore lint/suspicious/noExplicitAny: catalog JSON
export function recommendedApps(apps: any[]): any[];
