#!/usr/bin/env node
/**
 * The guide library's shot list, read from the EN guide files (packages/i18n/locales/en/ghostGuides),
 * so writers never edit a shared list: `node apps/ghost/scripts/library-shots.mjs` prints a Markdown
 * table (id, type, guide, caption, delivered?). Deliver a shot as apps/ghost/public/shots/<id>.webp
 * (screens, photos: portrait, 1080 px wide; rules in SHOTLIST.md) or <id>.svg (diagrams).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(app, '../../packages/i18n/locales/en/ghostGuides');
const rows = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  const g = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  for (const s of g.sections ?? [])
    for (const b of s.blocks ?? []) {
      if (b.type !== 'shot') continue;
      const kind = b.kind ?? 'screen';
      const file = `public/shots/${b.shot}.${kind === 'diagram' ? 'svg' : 'webp'}`;
      rows.push(
        `| \`${b.shot}\` | ${kind} | ${f.slice(0, -5)} (${g.meta?.status}) | ${b.caption} | ${existsSync(join(app, file)) ? 'yes' : 'no'} |`,
      );
    }
}
console.log('| id | Type | Guide | Caption | Delivered |\n|---|---|---|---|---|');
console.log(rows.join('\n'));
