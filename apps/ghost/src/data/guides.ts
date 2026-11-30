/**
 * The guide library registry: all 49 planned guides (docs/plans/ghost-guides.md §1.2 and §2), with
 * their slug, category and order. This file is the plan, not the status: a guide's status comes
 * from its content file (src/lib/library.ts):
 *
 *   no `packages/i18n/locales/en/ghostGuides/<slug>.json`  → planned (hidden)
 *   the file with `meta.status: "draft"`                    → draft (built only with GHOST_DRAFTS=1)
 *   the file with `meta.status: "published"`                → published
 *
 * Writers never edit this file. Only a plan change does (a new guide, a new order, a category
 * move): categories live here and not in the URL, so moving a guide never breaks a link.
 */

/** Library categories in display order; hub anchors are `#lib-<key>` (the path uses `#cat-*`). */
export const LIBRARY_CATEGORIES = [
  'phone',
  'daily',
  'apps',
  'esim',
  'nonumber',
  'crypto',
  'account',
  'travel',
] as const;
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

export interface PlannedGuide {
  /** Plan id (§2), e.g. `D2`. */
  id: string;
  /** URL segment, English, never translated: `/guide/<slug>`, `/<lang>/guide/<slug>`. */
  slug: string;
  cat: LibraryCategory;
  /** Release wave (§7): 1 with launch, 2 the full reference, 3 needs decisions or research. */
  wave: 1 | 2 | 3;
  /** Needs the owner's review before publishing (§6 step 5: legal, sanctions, honesty pages). */
  ownerReview?: boolean;
}

/** In display order within each category (the order of §2). */
export const PLANNED_GUIDES: readonly PlannedGuide[] = [
  // 1. Pixel & install
  { id: 'P1', slug: 'buy-a-pixel', cat: 'phone', wave: 1 },
  { id: 'P2', slug: 'web-installer-explained', cat: 'phone', wave: 2 },
  { id: 'P3', slug: 'install-cli', cat: 'phone', wave: 2 },
  { id: 'P4', slug: 'verify-your-install', cat: 'phone', wave: 1 },
  { id: 'P5', slug: 'preinstalled-and-back-to-stock', cat: 'phone', wave: 2 },
  // 2. Everyday GrapheneOS
  { id: 'D1', slug: 'updates', cat: 'daily', wave: 1 },
  { id: 'D2', slug: 'network-and-sensors-permissions', cat: 'daily', wave: 1 },
  { id: 'D3', slug: 'storage-and-contact-scopes', cat: 'daily', wave: 2 },
  { id: 'D4', slug: 'profiles-and-private-space', cat: 'daily', wave: 2 },
  { id: 'D5', slug: 'locked-phone-protections', cat: 'daily', wave: 1 },
  { id: 'D6', slug: 'duress-pin', cat: 'daily', wave: 2, ownerReview: true },
  { id: 'D7', slug: 'exploit-protection', cat: 'daily', wave: 2 },
  { id: 'D8', slug: 'backups', cat: 'daily', wave: 2 },
  { id: 'D9', slug: 'vpn-and-private-dns', cat: 'daily', wave: 2 },
  // 3. Apps & verification
  { id: 'A1', slug: 'sandboxed-google-play', cat: 'apps', wave: 2 },
  { id: 'A2', slug: 'app-sources', cat: 'apps', wave: 2 },
  { id: 'A3', slug: 'move-to-grapheneos', cat: 'apps', wave: 2 },
  { id: 'A4', slug: 'verify-an-apk', cat: 'apps', wave: 1 },
  { id: 'A5', slug: 'reproducible-builds', cat: 'apps', wave: 3 },
  { id: 'A6', slug: 'what-the-app-can-access', cat: 'apps', wave: 1 },
  // 4. eSIM & mobile networks
  { id: 'E1', slug: 'how-esim-works', cat: 'esim', wave: 1 },
  { id: 'E2', slug: 'what-the-network-sees', cat: 'esim', wave: 1 },
  { id: 'E3', slug: 'roaming-and-breakout', cat: 'esim', wave: 2, ownerReview: true },
  { id: 'E4', slug: 'esim-troubleshooting', cat: 'esim', wave: 1 },
  { id: 'E5', slug: 'dual-sim', cat: 'esim', wave: 1 },
  { id: 'E6', slug: 'manage-esims', cat: 'esim', wave: 2 },
  { id: 'E7', slug: 'data-usage-and-hotspot', cat: 'esim', wave: 2 },
  // 5. Life without a number
  { id: 'N1', slug: 'messengers-without-numbers', cat: 'nonumber', wave: 2 },
  { id: 'N2', slug: 'two-factor-without-sms', cat: 'nonumber', wave: 2 },
  { id: 'N3', slug: 'keep-your-number', cat: 'nonumber', wave: 2 },
  // 6. Paying with crypto
  { id: 'C1', slug: 'how-crypto-checkout-works', cat: 'crypto', wave: 1 },
  { id: 'C2', slug: 'choose-coin-and-network', cat: 'crypto', wave: 2 },
  { id: 'C3', slug: 'send-without-mistakes', cat: 'crypto', wave: 1 },
  { id: 'C4', slug: 'exchange-or-own-wallet', cat: 'crypto', wave: 2 },
  { id: 'C5', slug: 'on-chain-privacy', cat: 'crypto', wave: 2, ownerReview: true },
  { id: 'C6', slug: 'screening-refunds-and-tax', cat: 'crypto', wave: 2, ownerReview: true },
  // 7. GhostBee account & plans
  { id: 'G1', slug: 'choose-a-handle', cat: 'account', wave: 2 },
  { id: 'G2', slug: 'store-your-recovery-phrase', cat: 'account', wave: 1 },
  { id: 'G3', slug: 'passkey-providers', cat: 'account', wave: 1 },
  { id: 'G4', slug: 'sign-in-and-sessions', cat: 'account', wave: 2 },
  { id: 'G5', slug: 'credit-and-top-ups', cat: 'account', wave: 2 },
  { id: 'G6', slug: 'nonstop-and-auto-renew', cat: 'account', wave: 2 },
  { id: 'G7', slug: 'delete-your-account', cat: 'account', wave: 2 },
  // 8. Travel & threat models
  { id: 'T1', slug: 'before-you-fly', cat: 'travel', wave: 1 },
  { id: 'T2', slug: 'on-arrival', cat: 'travel', wave: 2 },
  { id: 'T3', slug: 'border-inspections', cat: 'travel', wave: 3, ownerReview: true },
  { id: 'T4', slug: 'country-notes', cat: 'travel', wave: 3, ownerReview: true },
  { id: 'T5', slug: 'hotel-wifi-vs-esim', cat: 'travel', wave: 2 },
  { id: 'T6', slug: 'threat-models', cat: 'travel', wave: 2, ownerReview: true },
];
