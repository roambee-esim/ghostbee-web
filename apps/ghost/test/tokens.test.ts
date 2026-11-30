import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** WCAG contrast of the design tokens in src/styles/ghost.css (text must be >= 4.5:1). */
const css = readFileSync(new URL('../src/styles/ghost.css', import.meta.url), 'utf8');
const token = (name: string) => {
  const m = new RegExp(`--gh-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css);
  if (!m) throw new Error(`token --gh-${name} not found`);
  return m[1]!;
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('design tokens: contrast', () => {
  const surfaces = ['bg', 'panel', 'panel-2'];
  for (const text of ['fg', 'muted', 'dim', 'red'])
    for (const s of surfaces)
      it(`--gh-${text} on --gh-${s} >= 4.5:1`, () => {
        expect(ratio(token(text), token(s))).toBeGreaterThanOrEqual(4.5);
      });
  it('dark text on the red button >= 4.5:1', () => {
    expect(ratio(token('on-red'), token('red'))).toBeGreaterThanOrEqual(4.5);
  });
});
