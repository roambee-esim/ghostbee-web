import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inject } from 'vitest';
import { writeMarkdown } from '../../scripts/markdown.mjs';
import { writeSitemaps } from '../../scripts/sitemap.mjs';

/**
 * Shared `astro build`s for the tests that read the built site (build, visualizer, links).
 *
 * Two `astro build`s of the same project must never run at the same time: they share Vite's and
 * Astro's caches in the project root, and a parallel build can silently drop a CSS chunk from the
 * other one's output (seen as a flaky "no .vzs__laptop in any stylesheet" in visualizer.test.ts).
 * So every build goes through one lock (a directory under the run's temp root, provided by
 * test/global-setup.ts), and each kind is built once per test run and reused by every file.
 *
 * - `preview`: the "coming soon" site (PUBLIC_LAUNCH unset, no release.json / plans.json).
 * - `launched`: the same site built for launch (PUBLIC_LAUNCH=true), with the sitemaps that
 *   scripts/postbuild.mjs writes for a launch build.
 * Both get the Markdown alternates and the filled llms-full.txt (scripts/markdown.mjs).
 */
export type DistKind = 'preview' | 'launched';

const root = new URL('../..', import.meta.url).pathname;
const LAUNCH: Record<DistKind, string> = { preview: '', launched: 'true' };

function build(dir: string, kind: DistKind) {
  // The test builds show the placeholders: drop a release.json left by a release build
  // (GHOSTBEE_APK_PATH) and the prices of a real build (scripts/plans.mjs); `pnpm build` writes
  // them again.
  rmSync(join(root, 'src/data/release.json'), { force: true });
  rmSync(join(root, 'src/data/plans.json'), { force: true });
  const cli = join(
    createRequire(import.meta.url).resolve('astro/package.json'),
    '../bin/astro.mjs',
  );
  execFileSync(process.execPath, [cli, 'build', '--silent'], {
    cwd: root,
    env: { ...process.env, GHOST_OUT_DIR: dir, PUBLIC_LAUNCH: LAUNCH[kind] },
    stdio: 'pipe',
  });
  // As scripts/postbuild.mjs: the .md alternates + llms-full.txt, then (launch) the sitemaps.
  const md = writeMarkdown(dir);
  if (md.problems.length) throw new Error(md.problems.join('\n'));
  if (kind === 'launched') writeSitemaps(dir);
}

/** The dist dir of a `kind` build, building it first if no test file has yet (waits its turn). */
export async function dist(kind: DistKind): Promise<string> {
  const base = inject('ghostDistRoot');
  const dir = join(base, kind);
  const done = join(base, `${kind}.done`);
  const lock = join(base, 'build.lock');
  for (;;) {
    if (existsSync(done)) return dir;
    try {
      mkdirSync(lock);
    } catch {
      await sleep(100);
      continue;
    }
    try {
      if (!existsSync(done)) {
        rmSync(dir, { recursive: true, force: true });
        build(dir, kind);
        writeFileSync(done, '');
      }
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }
}
