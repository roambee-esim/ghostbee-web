export const SCHEMA: Record<string, string[]>;
export function checkLd(ld: unknown, where?: string): string[];
export function urlOf(rel: string): string;
export function checkSeo(dir: string, opts?: { launched?: boolean; ogFiles?: boolean }): string[];
