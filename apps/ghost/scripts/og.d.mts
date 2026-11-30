export interface OgCard {
  locale: string;
  dir: 'ltr' | 'rtl';
  title: string;
  kicker: string;
  /** Output path inside dist, e.g. `og/de/guide/esim.jpg`. */
  file: string;
}
export const W: number;
export const H: number;
export const OG_FONTS: { family: string; src: string; sha256: string }[];
export function families(locale: string): { title: string; mono: string; tight: boolean };
export function ensureFonts(): Promise<{ sharp: unknown; files: string[] }>;
export function uncovered(text: string, files: string[]): string[];
export function renderCard(card: Omit<OgCard, 'file'>): Promise<Buffer>;
export function cardKey(card: Omit<OgCard, 'file'>): string;
export function writeCards(
  dist: string,
  cards: OgCard[],
  opts?: { concurrency?: number },
): Promise<{
  cards: number;
  rendered: number;
  cached: number;
  bytes: number;
  max: number;
  pruned: number;
  ms: number;
}>;
