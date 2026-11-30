/**
 * Bidi helpers for right-to-left locales (ar, ur, fa, he).
 *
 * A Latin data amount inside RTL text ("5 GB · 30 دن") is reordered by the Unicode bidi
 * algorithm: the number before "GB" stays right-to-left while "GB · 30" forms a left-to-right
 * run, so readers see "GB · 305 دن". Wrapping each amount in LEFT-TO-RIGHT ISOLATE … POP
 * DIRECTIONAL ISOLATE (invisible) keeps it in one piece and leaves the sentence order intact.
 */
const LRI = '\u2066';
const PDI = '\u2069';

/** A number followed by a Latin data or speed unit, not already isolated. */
const LTR_AMOUNT =
  /(?<![\u2066\d.,])([+\-\u2212]?\d[\d.,\u066B\u066C]*[\s\u00A0\u202F]?(?:GB|MB|KB|TB|Mbps|Gbps)(?![A-Za-z]))(?!\u2069)/g;

/**
 * A Roambee reference ("RB-048213", "#RB-048213", "RB-PAYOUT-000012"), not already isolated. In RTL
 * text the `#` would otherwise jump to the far side of the number.
 */
const LTR_REFERENCE = /(?<![\u2066\w#-])(#?RB-[A-Z0-9]+(?:-[A-Z0-9]+)*)(?![\w\u2069-])/g;

/**
 * Isolate Latin data amounts ("5 GB", "500 MB") and order / payout references ("#RB-048213") for
 * display inside RTL text (ar, ur, fa, he).
 */
export function isolateLtrRuns(text: string): string {
  return text.replace(LTR_AMOUNT, `${LRI}$1${PDI}`).replace(LTR_REFERENCE, `${LRI}$1${PDI}`);
}
