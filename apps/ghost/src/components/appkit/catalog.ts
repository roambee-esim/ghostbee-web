/**
 * The App Kit catalog as the page renders it (build time): generated/catalog.json (written by
 * scripts/appkit.mjs) + GhostBee's APK from this build's release.json (lib/release.ts).
 */
import { RELEASE } from '../../lib/release';
import data from './generated/catalog.json';
import { GHOSTBEE_ID, recommended } from './selection';

export interface CatalogApp {
  id: string;
  key: string;
  slug: string;
  name: string;
  developer: string;
  category: string;
  site: string;
  source?: string;
  since: number;
  license: { kind: 'foss' | 'proprietary' | 'source-available' | 'pending'; spdx?: string };
  play: 'no' | 'optional' | 'yes';
  why: string;
  tags?: string[];
  presets?: string[];
  recommended?: boolean;
  recommendOrder?: number;
  recommendWhy?: string;
  logo: { sourceUrl: string; owner?: string };
  logoFile: string | null;
  certs: string[];
  obtainium: {
    url: string;
    overrideSource?: string | null;
    additionalSettings?: Record<string, unknown>;
  };
  direct?: boolean;
  /** false: the pinned fingerprint is only self-checked, so no USB install (Obtainium only). */
  certVerified?: boolean;
  /** `https://accrescent.app/app/<id>` when the app is on Accrescent (installed from there). */
  accrescent?: string | null;
  exodus?: string | null;
  risks?: string | null;
  description?: string;
  resolved: {
    url: string | null;
    size: number | null;
    version: string | null;
    date: string | null;
    exact?: boolean;
  };
}

export interface BuiltinApp {
  id: string;
  name: string;
  developer: string;
  site: string;
  note?: string;
  logoFile: string | null;
}

export interface KitApp extends CatalogApp {
  /** Same-origin path the USB path fetches (proxy or /download/), or null. */
  apkPath: string | null;
  /** Official host of the APK (for "fetching from …"). */
  sourceHost: string;
  size: number | null;
  /** The size must match exactly on the USB path (the URL names one release file). */
  sizeExact: boolean;
  version: string | null;
  date: string | null;
}

const host = (u: string | null | undefined) => {
  try {
    return u ? new URL(u).hostname : '';
  } catch {
    return '';
  }
};

export const CATALOG_SOURCE: string = data.source;
export const CATALOG_CHECKED: string | null = data.checked;

export function kitApps(): KitApp[] {
  return (data.apps as unknown as CatalogApp[]).map((a) => {
    if (a.id === GHOSTBEE_ID) {
      return {
        ...a,
        apkPath: RELEASE ? RELEASE.path : null,
        sourceHost: 'ghostbee.io',
        size: RELEASE?.size ?? null,
        sizeExact: !!RELEASE,
        version: RELEASE?.version ?? null,
        date: RELEASE?.releasedAt ?? null,
      };
    }
    const r = a.resolved;
    return {
      ...a,
      apkPath: r.url && a.direct !== false && a.certVerified !== false ? `/api-apk/${a.id}` : null,
      sourceHost: host(r.url) || host(a.source) || host(a.site),
      size: r.size,
      sizeExact: !!r.exact,
      version: r.version,
      date: r.date,
    };
  });
}

export const builtinApps = (): BuiltinApp[] =>
  ((data as { builtins?: BuiltinApp[] }).builtins ?? []) as BuiltinApp[];

export const recommendedApps = (apps: KitApp[]) => recommended(apps);

/** The categories that have apps, in catalog order. */
export function usedCategories(apps: KitApp[], order: readonly string[]): string[] {
  const used = new Set(apps.map((a) => a.category));
  return order.filter((c) => used.has(c));
}
