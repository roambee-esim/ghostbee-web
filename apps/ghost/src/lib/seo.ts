/**
 * Structured data (JSON-LD) for ghostbee.io. Build time only; pure functions over the catalog,
 * the guides registry, the release (src/data/release.json, the same data as download/latest.json),
 * the plans (src/data/plans.json) and the wallpaper manifest, tested in test/seo.test.ts.
 *
 * Honest data only: no ratings or reviews of any kind (never aggregateRating / Review), no
 * FAQPage, no price that is not in the build-time price data.
 *
 * - Every page: Organization (GhostBee, parentOrganization T&T 2026 Ltd; `sameAs` only for
 *   accounts that exist, SAME_AS in src/lib/site.ts) + WebSite + the page node (WebPage,
 *   CollectionPage for the guide hub, ImageGallery for /wallpapers) with its social card as
 *   primaryImageOfPage, and a BreadcrumbList on every page below home.
 * - Home and the download guide: MobileApplication (Android / GrapheneOS, free: Offer price 0),
 *   with version, file size, minimum Android and download URL from the release.
 * - Home: Product "GhostBee eSIM" with an AggregateOffer, only when plans.json has real prices.
 * - Hub: HowTo over the guide steps. Guides: TechArticle (dateModified = facts checked).
 * - /install: WebApplication (the free, open-source browser installer).
 * - /wallpapers: ImageGallery of ImageObjects (each wallpaper, with its thumbnail).
 */

import type { PlanCatalog } from '../../scripts/plans.mjs';
import { WALLPAPERS, url as wpUrl } from '../components/wallpapers/data';
import { GUIDE } from './guide';
import { type GhostLocale, LOCALES_BUILT, localePath, tr as makeTr, type Tr } from './i18n';
import type { OgImage } from './og';
import type { Release } from './release';
import { COMPANY, SAME_AS, SITE_URL, SUPPORT_EMAIL } from './site';

export type SeoKind = 'home' | 'hub' | 'guide' | 'page';

export interface Crumb {
  name: string;
  /** Page path without the locale prefix. */
  path: string;
}

export interface SeoOptions {
  kind?: SeoKind;
  /** Breadcrumb after "GhostBee" (home); the last one is the page itself. */
  crumbs?: Crumb[];
  /** ISO date the page's facts were checked (TechArticle.dateModified, sitemap lastmod). */
  modified?: string;
  /** Also describe the app on this page (download guide). */
  app?: boolean;
  /** Kicker on the social card (default: the breadcrumb trail above the page). */
  kicker?: string;
}

export interface Plans {
  asOf: string;
  globalFromEur?: number;
  regions?: { id: string; fromEur: number }[];
  nonstopFromEurPerDay?: number;
  plans?: { gb: number; days: number; eur: number }[];
  countriesFromEur?: number;
  /** The full price list (scripts/plans.mjs `toCatalog`): llms-full.txt, facts.json, .md pages. */
  catalog?: PlanCatalog;
}

const found = import.meta.glob<Plans>('../data/plans.json', { eager: true, import: 'default' });
export const PLANS: Plans | undefined = Object.values(found)[0];

export const ORG_ID = `${SITE_URL}/#org`;
export const SITE_ID = `${SITE_URL}/#website`;
export const APP_ID = `${SITE_URL}/#app`;
const LOGO = `${SITE_URL}/brand/ghost-icon-512.png`;

/** Absolute URL of a page path in a locale (`/` → `https://ghostbee.io`, as the canonical). */
export function absUrl(tr: Pick<Tr, 'locale'>, path: string): string {
  const p = localePath(tr.locale, path);
  return `${SITE_URL}${p === '/' ? '' : p}`;
}

/**
 * og:locale of a site locale: `language_TERRITORY` as Open Graph wants it (`zh_CN`, not the
 * Intl tag `zh-Hans-CN`); Arabic (no single territory) uses Facebook's `ar_AR`.
 */
export function ogLocale(l: GhostLocale): string {
  if (l === 'ar') return 'ar_AR';
  const loc = new Intl.Locale(makeTr(l).intl.replace(/-u-.*$/, '')).maximize();
  return `${loc.language}_${loc.region}`;
}

/** Display width of a string: CJK and full-width characters count double (search snippets). */
export const textWidth = (s: string) =>
  [...s].reduce(
    (n, c) =>
      n +
      (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u.test(
        c,
      )
        ? 2
        : 1),
    0,
  );

/**
 * The <title> / og:title of a page: a title wider than `max` (search results cut at ~60–65)
 * drops its trailing " | GhostBee" or " · <section>" part, if what is left is still a title.
 */
export function seoTitle(title: string, max = 65): string {
  if (textWidth(title) <= max) return title;
  const m = /^(.*\S)\s+[|·]\s+[^|·]+$/u.exec(title);
  return m?.[1] && textWidth(m[1]) >= 20 ? m[1] : title;
}

/** Lowest real plan price in EUR, or undefined when plans.json has none (never invented). */
export function lowestPrice(p: Plans | undefined): number | undefined {
  if (!p) return undefined;
  const all = [
    p.globalFromEur,
    p.countriesFromEur,
    ...(p.regions ?? []).map((r) => r.fromEur),
    ...(p.plans ?? []).map((x) => x.eur),
  ].filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0);
  return all.length ? Math.min(...all) : undefined;
}

/** "7.0" for a minSdk: the Android versions the app can name. */
const ANDROID: Record<number, string> = {
  24: '7.0',
  25: '7.1',
  26: '8.0',
  27: '8.1',
  28: '9',
  29: '10',
  30: '11',
  31: '12',
  32: '12L',
  33: '13',
  34: '14',
  35: '15',
  36: '16',
};

function organization(tr: Tr) {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: tr.t('site.name'),
    url: SITE_URL,
    logo: { '@type': 'ImageObject', url: LOGO, width: 512, height: 512 },
    description: tr.t('footer.about'),
    email: SUPPORT_EMAIL,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: SUPPORT_EMAIL,
    },
    ...(SAME_AS.length ? { sameAs: [...SAME_AS] } : {}),
    parentOrganization: {
      '@type': 'Organization',
      name: COMPANY.name,
      legalName: COMPANY.name,
      url: COMPANY.url,
      identifier: {
        '@type': 'PropertyValue',
        propertyID: 'UK Companies House company number',
        value: COMPANY.number,
      },
      address: {
        '@type': 'PostalAddress',
        streetAddress: COMPANY.street,
        addressLocality: COMPANY.city,
        postalCode: COMPANY.postcode,
        addressCountry: COMPANY.country,
      },
    },
  };
}

function website(tr: Tr) {
  return {
    '@type': 'WebSite',
    '@id': SITE_ID,
    url: SITE_URL,
    name: tr.t('site.name'),
    alternateName: `${tr.t('site.name')}: ${tr.t('site.tagline')}`,
    inLanguage: [...LOCALES_BUILT],
    publisher: { '@id': ORG_ID },
  };
}

function mobileApp(tr: Tr, release: Release | null) {
  const app: Record<string, unknown> = {
    '@type': 'MobileApplication',
    '@id': APP_ID,
    name: tr.t('site.name'),
    description: tr.t('home.metaDescription'),
    url: absUrl(tr, '/guide/download'),
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Android (GrapheneOS)',
    image: LOGO,
    publisher: { '@id': ORG_ID },
    isAccessibleForFree: true,
    // The app itself is free; plans are bought inside it (see plansProduct).
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
  };
  if (release) {
    app.softwareVersion = release.version;
    app.downloadUrl = release.url;
    app.installUrl = absUrl(tr, '/guide/download');
    app.fileSize = `${(release.size / 1024 / 1024).toFixed(1)} MB`;
    app.datePublished = release.releasedAt;
    const android = ANDROID[release.minSdk];
    if (android) app.softwareRequirements = `Android ${android}+`;
  }
  return app;
}

/** The eSIM plans with their lowest real price; nothing without real price data. */
function plansProduct(tr: Tr, plans: Plans | undefined) {
  const low = lowestPrice(plans);
  if (low === undefined) return undefined;
  return {
    '@type': 'Product',
    '@id': `${SITE_URL}/#plans`,
    name: `${tr.t('site.name')} eSIM`,
    description: tr.t('site.tagline'),
    brand: { '@id': ORG_ID },
    image: LOGO,
    offers: {
      '@type': 'AggregateOffer',
      lowPrice: low.toFixed(2),
      priceCurrency: 'EUR',
      url: absUrl(tr, '/'),
    },
  };
}

/** The browser installer at /install (free and open source, needs WebUSB). */
function webApp(tr: Tr, url: string, description: string) {
  return {
    '@type': 'WebApplication',
    '@id': `${url}#webapp`,
    name: tr.t('installer.name'),
    description,
    url,
    applicationCategory: 'UtilitiesApplication',
    browserRequirements: 'Requires WebUSB and WebCrypto Ed25519 (a Chromium-based browser)',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    publisher: { '@id': ORG_ID },
    inLanguage: tr.locale,
  };
}

function breadcrumbs(tr: Tr, url: string, crumbs: Crumb[]) {
  const all: Crumb[] = [{ name: tr.t('site.name'), path: '/' }, ...crumbs];
  return {
    '@type': 'BreadcrumbList',
    '@id': `${url}#crumbs`,
    itemListElement: all.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: absUrl(tr, c.path),
    })),
  };
}

function howTo(tr: Tr, url: string, title: string, description: string) {
  return {
    '@type': 'HowTo',
    '@id': `${url}#howto`,
    name: title,
    description,
    inLanguage: tr.locale,
    step: GUIDE.map((s, i) => ({
      '@type': 'HowToStep',
      position: i + 1,
      name: tr.t(`guide.${s.key}.nav`),
      text: tr.t(`guide.${s.key}.summary`),
      url: absUrl(tr, s.path),
    })),
  };
}

/** One ImageObject per wallpaper (phone file + thumbnail), credited to GhostBee. */
function wallpaperImages(tr: Tr, url: string) {
  const nf = new Intl.NumberFormat(tr.intl);
  return WALLPAPERS.map((w) => ({
    '@type': 'ImageObject',
    contentUrl: `${SITE_URL}${wpUrl.phone(w.id)}`,
    thumbnailUrl: `${SITE_URL}${wpUrl.thumb(w.id)}`,
    name: `${tr.t(`wallpapers.families.${w.family}.name`)} ${nf.format(w.n)}`,
    encodingFormat: 'image/webp',
    creditText: tr.t('site.name'),
    copyrightHolder: { '@id': ORG_ID },
    // The terms ("free on your own devices, not for resale") are on the gallery page itself.
    acquireLicensePage: url,
  }));
}

/** The JSON-LD graph of one page. */
export function jsonLd(
  tr: Tr,
  page: { path: string; title: string; description: string; image?: OgImage },
  opts: SeoOptions = {},
  data: { release: Release | null; plans?: Plans } = { release: null },
) {
  const url = absUrl(tr, page.path);
  const kind = opts.kind ?? 'page';
  const gallery = page.path === '/wallpapers' && WALLPAPERS.length > 0;
  const card = page.image
    ? {
        '@type': 'ImageObject',
        '@id': `${url}#card`,
        url: page.image.url,
        contentUrl: page.image.url,
        width: page.image.width,
        height: page.image.height,
        encodingFormat: page.image.type,
        caption: page.image.alt,
        inLanguage: tr.locale,
      }
    : undefined;
  const webpage: Record<string, unknown> = {
    '@type': kind === 'hub' ? 'CollectionPage' : gallery ? 'ImageGallery' : 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    inLanguage: tr.locale,
    isPartOf: { '@id': SITE_ID },
    ...(card ? { primaryImageOfPage: { '@id': card['@id'] } } : {}),
    ...(opts.modified ? { dateModified: opts.modified } : {}),
  };
  const graph: Record<string, unknown>[] = [organization(tr), website(tr), webpage];
  if (card) graph.push(card);
  if (opts.crumbs?.length) {
    graph.push(breadcrumbs(tr, url, opts.crumbs));
    webpage.breadcrumb = { '@id': `${url}#crumbs` };
  }
  if (kind === 'home' || opts.app) {
    graph.push(mobileApp(tr, data.release));
    if (kind === 'home') webpage.about = { '@id': APP_ID };
  }
  if (kind === 'home') {
    const product = plansProduct(tr, data.plans);
    if (product) graph.push(product);
  }
  if (kind === 'hub') graph.push(howTo(tr, url, page.title, page.description));
  if (page.path === '/install') {
    graph.push(webApp(tr, url, page.description));
    webpage.mainEntity = { '@id': `${url}#webapp` };
  }
  if (gallery) webpage.associatedMedia = wallpaperImages(tr, url);
  if (kind === 'guide') {
    graph.push({
      '@type': 'TechArticle',
      '@id': `${url}#article`,
      headline: page.title,
      description: page.description,
      inLanguage: tr.locale,
      url,
      mainEntityOfPage: { '@id': `${url}#webpage` },
      isPartOf: { '@id': SITE_ID },
      author: { '@id': ORG_ID },
      publisher: { '@id': ORG_ID },
      image: page.image?.url ?? `${SITE_URL}/brand/og.png`,
      ...(opts.modified ? { dateModified: opts.modified } : {}),
      ...(opts.app ? { about: { '@id': APP_ID } } : {}),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

/** JSON for a `<script type="application/ld+json">` body: `<` escaped so text cannot close it. */
export const ldJson = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
