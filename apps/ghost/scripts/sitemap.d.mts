export const SITE: string;
export interface SitemapPage {
  lang: string;
  loc: string;
  alternates: { hreflang: string; href: string }[];
  file: string;
  /** The page's JSON-LD dateModified (YYYY-MM-DD), if any. */
  modified?: string;
  /** Image URLs of an ImageGallery page (image sitemap entries). */
  images?: string[];
}
export function collectPages(dist: string, site?: string): SitemapPage[];
export function buildSitemaps(
  pages: SitemapPage[],
  opts?: { site?: string; lastmod?: string },
): Record<string, string>;
export function writeSitemaps(dist: string, opts?: { site?: string; lastmod?: string }): string[];
