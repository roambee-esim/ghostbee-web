/**
 * The guides registry: order, slugs, categories and catalog keys (`guide.<key>.*` in ghost.json).
 * Everything that lists guides reads it (step list, hub, footer, sitemap via the built pages,
 * JSON-LD), so a new guide added here appears everywhere on the next build.
 */

/** Guide categories, in display order: `guide.categories.<id>` in ghost.json, `/guide#cat-<id>`. */
export const GUIDE_CATEGORIES = ['phone', 'install', 'esim', 'app'] as const;
export type GuideCategory = (typeof GUIDE_CATEGORIES)[number];

export interface GuideStep {
  key: 'pixel' | 'before' | 'install' | 'setup' | 'esim' | 'account' | 'privacy' | 'download';
  path: string;
  category: GuideCategory;
  /** Official grapheneos.org page for this step (none for our own account / privacy pages). */
  official?: string;
}

export const GUIDE: readonly GuideStep[] = [
  {
    key: 'pixel',
    path: '/guide/pixel',
    category: 'phone',
    official: 'https://grapheneos.org/faq#supported-devices',
  },
  {
    key: 'before',
    path: '/guide/before-you-start',
    category: 'phone',
    official: 'https://grapheneos.org/install/web',
  },
  {
    key: 'install',
    path: '/guide/install',
    category: 'install',
    official: 'https://grapheneos.org/install/web',
  },
  {
    key: 'setup',
    path: '/guide/setup',
    category: 'install',
    official: 'https://grapheneos.org/usage',
  },
  {
    key: 'esim',
    path: '/guide/esim',
    category: 'esim',
    official: 'https://grapheneos.org/usage#esim-support',
  },
  { key: 'account', path: '/guide/account', category: 'app' },
  { key: 'privacy', path: '/guide/privacy', category: 'app' },
  { key: 'download', path: '/guide/download', category: 'app' },
];

/** Categories with their guides (global step number `n` kept), empty categories dropped. */
export const guidesByCategory = () =>
  GUIDE_CATEGORIES.map((id) => ({
    id,
    anchor: `cat-${id}`,
    steps: GUIDE.map((s, i) => ({ ...s, n: i + 1 })).filter((s) => s.category === id),
  })).filter((c) => c.steps.length > 0);

export const stepOf = (key: GuideStep['key']) => {
  const i = GUIDE.findIndex((s) => s.key === key);
  return { i, n: i + 1, step: GUIDE[i]!, prev: GUIDE[i - 1], next: GUIDE[i + 1] };
};

/** "grapheneos.org/install/web" from the full URL (link text). */
export const shortUrl = (u: string) => u.replace(/^https:\/\//, '');
