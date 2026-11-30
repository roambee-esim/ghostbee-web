export const RESEARCH_JSON: string;
export const SEED_JSON: string;
export const CACHE_JSON: string;
export const GEN_DIR: string;
export const LOGO_DIR: string;
export const MAX_APK_BYTES: number;
export const REDIRECT_HOSTS: string[];
export const LOGO_FALLBACKS: Record<string, string>;
export function logoUrl(app: unknown): string | null;
// biome-ignore lint/suspicious/noExplicitAny: catalog JSON
export function loadCatalog(): { cat: any; source: string };
export function resolveApk(src: Record<string, unknown>): Promise<{
  url: string;
  size: number;
  version: string;
  date: string;
  exact: boolean;
}>;
// biome-ignore lint/suspicious/noExplicitAny: catalog JSON
export function main(): Promise<any>;
