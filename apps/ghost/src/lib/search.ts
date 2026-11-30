/**
 * Guide search scoring (pure; used by src/scripts/guide-search.ts in the browser and by
 * test/library.test.ts). Weights: title 5 > keywords 3 > headings 2 > summary 1; every query
 * token must match a field as a substring (prefix matching for Latin, substring for zh / hi / bn / ar).
 */
export interface Entry {
  slug: string;
  title: string;
  summary: string;
  headings: string[];
  keywords: string[];
}

/** Lowercase, without diacritics (Latin, Cyrillic); other scripts match as substrings. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Score of one entry for the query tokens (0 = no match; every token must match somewhere). */
export function score(e: Entry, tokens: string[]): number {
  if (!tokens.length) return 1;
  const fields: [string, number][] = [
    [fold(e.title), 5],
    [fold(e.keywords.join(' · ')), 3],
    [fold(e.headings.join(' · ')), 2],
    [fold(e.summary), 1],
  ];
  let total = 0;
  for (const t of tokens) {
    let best = 0;
    for (const [f, w] of fields) if (f.includes(t)) best = Math.max(best, w);
    if (!best) return 0;
    total += best;
  }
  return total;
}

export const tokensOf = (q: string) =>
  fold(q)
    .split(/[\s,.;:!?()"'«»“”]+/u)
    .filter(Boolean);
