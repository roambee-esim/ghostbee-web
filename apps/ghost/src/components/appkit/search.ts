/**
 * App Kit search: the index is built at build time (one folded string per card, `data-q`), the
 * page filters on every keystroke without a request. Shared by the page build and the client.
 */

/** Lower case, no diacritics, single spaces: "Mullvad VPN" / "MÜLLVAD  vpn" → "mullvad vpn". */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}.+#@-]+/gu, ' ')
    .trim();
}

export interface IndexInput {
  name: string;
  developer: string;
  id: string;
  category: string;
  /** Category label in the page locale (and EN, so English words always work). */
  categoryLabels: readonly string[];
  tags?: readonly string[];
  /** Free text (the "why" line), lowest weight. */
  text?: string;
}

/**
 * The prebuilt search string of one app. Strongest fields first: a match early in the string
 * sorts higher (see `rank`).
 */
export function indexText(a: IndexInput): string {
  return fold(
    [
      a.name,
      a.developer,
      a.id,
      a.category,
      ...a.categoryLabels,
      ...(a.tags ?? []),
      a.text ?? '',
    ].join(' '),
  );
}

/** Query → tokens (folded, deduplicated). */
export const tokens = (q: string): string[] => [...new Set(fold(q).split(' ').filter(Boolean))];

/** Every token must occur in the index string (substring: "mull" finds Mullvad). */
export function matches(query: string, index: string): boolean {
  const ts = tokens(query);
  return ts.every((t) => index.includes(t));
}

/**
 * Sort key for matching apps: lower is better. Name prefix < word start < anywhere; earlier
 * position (name before tags before text) wins ties. Non-matching apps are Infinity.
 */
export function rank(query: string, index: string, name: string): number {
  const ts = tokens(query);
  if (!ts.length) return 0;
  if (!ts.every((t) => index.includes(t))) return Number.POSITIVE_INFINITY;
  const n = fold(name);
  let score = 0;
  for (const t of ts) {
    if (n.startsWith(t)) score += 0;
    else if (n.includes(` ${t}`) || n.includes(t)) score += 1;
    else if (index.includes(` ${t}`)) score += 2 + index.indexOf(` ${t}`) / 1000;
    else score += 3 + index.indexOf(t) / 1000;
  }
  return score;
}
