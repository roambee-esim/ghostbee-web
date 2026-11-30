/**
 * The GhostBee wallpaper set as the site sees it: the manifest written by
 * scripts/wallpapers/generate.mjs (ids, families, which ones have a tablet version, file sizes)
 * and the URLs of the files in public/wallpapers (+ the per-family ZIPs built into dist by
 * src/pages/[...lang]/wallpapers/zip/[file].ts). Shared by the gallery page and the App Kit step.
 */
import manifest from './wallpapers.json';

export interface Wallpaper {
  id: string;
  family: string;
  n: number;
  palette: 'red' | 'online' | 'white';
  tablet: boolean;
  bytes: { phone: number; tablet?: number };
}

export const WALLPAPERS = manifest.items as unknown as Wallpaper[];
/** Family ids in gallery order. */
export const FAMILIES: string[] = [...new Set(WALLPAPERS.map((w) => w.family))];
export const ZIP_BYTES = manifest.zips as Record<string, number>;
export const PHONE = manifest.sizes.phone;
export const TABLET = manifest.sizes.tablet;

export const url = {
  phone: (id: string) => `/wallpapers/phone/${id}.webp`,
  tablet: (id: string) => `/wallpapers/tablet/${id}-tablet.webp`,
  thumb: (id: string) => `/wallpapers/thumb/${id}.avif`,
  zipName: (family: string) => `ghostbee-wallpapers-${family}.zip`,
  zip: (family: string) => `/wallpapers/zip/ghostbee-wallpapers-${family}.zip`,
};

/** "512 KB" / "2.1 MB" in the page locale (LTR-isolated for RTL text). */
export function fileSize(bytes: number, intl: string): string {
  const kb = bytes / 1024;
  const f =
    kb < 1000
      ? new Intl.NumberFormat(intl, {
          style: 'unit',
          unit: 'kilobyte',
          unitDisplay: 'short',
          maximumFractionDigits: 0,
        }).format(kb)
      : new Intl.NumberFormat(intl, {
          style: 'unit',
          unit: 'megabyte',
          unitDisplay: 'short',
          maximumFractionDigits: 1,
        }).format(kb / 1024);
  return `⁨${f}⁩`;
}

/** The client's copy of an item (gallery viewer and App Kit step). */
export const clientItem = (w: Wallpaper) => ({
  id: w.id,
  family: w.family,
  n: w.n,
  online: w.palette === 'online',
  tablet: w.tablet,
  phoneBytes: w.bytes.phone,
  tabletBytes: w.bytes.tablet ?? 0,
});
export type ClientWallpaper = ReturnType<typeof clientItem>;
