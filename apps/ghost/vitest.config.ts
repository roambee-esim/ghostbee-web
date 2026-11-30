import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 2,
    // A temp root for the shared site builds (test/helpers/dist.ts): one build per kind per run,
    // never two `astro build`s at the same time.
    globalSetup: ['test/global-setup.ts'],
  },
});
