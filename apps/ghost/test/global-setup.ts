import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * One temp root per test run for the shared site builds (test/helpers/dist.ts). Nothing is built
 * here: a build only happens when a test file asks for it, so unit-only runs stay fast.
 */
export default function setup(project: TestProject) {
  const base = mkdtempSync(join(tmpdir(), 'ghost-dist-'));
  project.provide('ghostDistRoot', base);
  return () => rmSync(base, { recursive: true, force: true });
}

declare module 'vitest' {
  export interface ProvidedContext {
    ghostDistRoot: string;
  }
}
