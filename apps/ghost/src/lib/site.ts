/** Build-time site settings. */
export const SITE_URL = 'https://ghostbee.io';
export const MAIN_URL = 'https://roambee.io';
/** `PUBLIC_LAUNCH=true` at build: no meta noindex, canonical + sitemap. */
export const LAUNCHED = import.meta.env.PUBLIC_LAUNCH === 'true';
export const SUPPORT_EMAIL = 'support@roambee.io';
/** The company behind GhostBee (Organization.parentOrganization, footer legal line). */
export const COMPANY = {
  name: 'T&T 2026 Ltd',
  number: '17490180',
  street: '71-75 Shelton Street, Covent Garden',
  city: 'London',
  postcode: 'WC2H 9JQ',
  country: 'GB',
  url: MAIN_URL,
} as const;
export const SECURITY_EMAIL = 'security@roambee.io';
/**
 * Organization.sameAs: GhostBee's own public profiles, ONLY once they exist and are live. X is
 * @gh05tb33: the account that owns the GhostBee ads account (owner's X Ads screenshot 2026-11-30).
 * NOT @gh0stb33, an unrelated account from 2021. Add Telegram / GitHub (`ghostbee-io`) when the
 * owner has created and filled them.
 */
export const SAME_AS: readonly string[] = ['https://x.com/gh05tb33'];
/**
 * IndexNow key for ghostbee.io: the key file is public/<key>.txt; scripts/indexnow.mjs submits
 * the sitemap URLs after a launched deploy (runbook docs/runbooks/ghost.md, "SEO").
 */
export const INDEXNOW_KEY = '147456ce10b564d14d900e0c3b29af88';
/**
 * Build date (UTC, YYYY-MM-DD) for the footer status line; SOURCE_DATE_EPOCH (seconds) makes it
 * reproducible.
 */
export const BUILD_DATE = new Date(
  process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now(),
)
  .toISOString()
  .slice(0, 10);
