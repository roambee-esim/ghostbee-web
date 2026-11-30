// @ts-check
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { writeCards } from './scripts/og.mjs';

/**
 * Social cards: every page registers its card while it renders (src/lib/og.ts); once the pages
 * are written, scripts/og.mjs renders them into dist/og (cached by input hash). GHOST_OG=off
 * skips them (a quick local build only: the pages still point at the cards).
 * @returns {import('astro').AstroIntegration}
 */
const ogCards = () => ({
  name: 'ghost:og',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      const reg =
        /** @type {{ __ghostOgCards?: Map<string, import('./scripts/og.mjs').OgCard> }} */ (
          globalThis
        ).__ghostOgCards;
      const cards = [...(reg?.values() ?? [])];
      if (process.env.GHOST_OG === 'off') {
        logger.warn(`OG cards skipped (GHOST_OG=off): ${cards.length} not written`);
        return;
      }
      if (!cards.length) throw new Error('ghost:og: no page registered a social card');
      const r = await writeCards(fileURLToPath(dir), cards);
      const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
      logger.info(
        `OG cards: ${r.cards} (${r.rendered} rendered, ${r.cached} from cache${r.pruned ? `, ${r.pruned} pruned` : ''}), ` +
          `${(r.bytes / 1024 / 1024).toFixed(1)} MB, avg ${kb(r.bytes / Math.max(r.cards, 1))}, max ${kb(r.max)}, ${(r.ms / 1000).toFixed(1)} s`,
      );
    },
  },
});

/**
 * ghostbee.io: static Astro build served by a Cloudflare Worker with static assets
 * (src/worker). ADR 0135. The Worker sends a strict CSP (`script-src 'self'; style-src 'self'`),
 * so the build must not inline any script or stylesheet: `inlineStylesheets: 'never'` and
 * `assetsInlineLimit: 0` keep every one an external file; scripts/postbuild.mjs checks the output.
 */
export default defineConfig({
  site: 'https://ghostbee.io',
  output: 'static',
  trailingSlash: 'never',
  // GHOST_OUT_DIR: the build smoke test (test/build.test.ts) builds into a temp dir.
  outDir: process.env.GHOST_OUT_DIR || './dist',
  build: {
    format: 'file',
    assets: '_assets',
    inlineStylesheets: 'never',
  },
  compressHTML: true,
  prefetch: false,
  devToolbar: { enabled: false },
  integrations: [ogCards()],
  vite: {
    build: { assetsInlineLimit: 0 },
  },
});
