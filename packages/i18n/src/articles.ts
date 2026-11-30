/**
 * Definite articles before destination names in German, Dutch and Italian sentences.
 *
 * Templates such as `eSIM-Datentarife für {{name}}` read well for most countries ("für Spanien")
 * but not for the ones that take an article: "für Türkei" must be "für die Türkei", "in Türkei"
 * "in der Türkei", "voor Verenigde Staten" "voor de Verenigde Staten", "in Stati Uniti" "negli
 * Stati Uniti". The translations cannot carry the article themselves (the same template serves
 * 200 countries, and the validator allows only EN's placeholders), so the finished string is fixed
 * here: a preposition directly followed by one of the names below gets the right article and case
 * (German: accusative after für / über / ohne / durch / gegen / um, dative after in / aus / bei /
 * mit / von / zu, with im / vom / zum / beim / zur; "nach" becomes "in die / den …").
 *
 * Names are the display names those locales show (CLDR via `countryName`, regions from
 * common.json). Text that already has the article ("in der Türkei") is left alone, and so are
 * compounds ("Türkei-Reise"). Pure and dependency-free; registered as an i18next post-processor in
 * `createI18n`, so every surface (site, web app, app, emails) gets the same fix.
 */

type Forms = Readonly<Record<string, string>>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------------------------------------------------------------------------------- German */

const DE_ACC = ['für', 'über', 'ohne', 'durch', 'gegen', 'um'] as const;
const DE_DAT = ['in', 'aus', 'bei', 'mit', 'von', 'zu'] as const;
const DE_CONTRACT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  dem: { in: 'im', bei: 'beim', von: 'vom', zu: 'zum' },
  der: { zu: 'zur' },
};

/** German forms from the accusative and dative noun phrases ("die Türkei", "der Türkei"). */
function de(acc: string, dat: string, extra: Forms = {}): Forms {
  const out: Record<string, string> = {};
  for (const p of DE_ACC) out[p] = `${p} ${acc}`;
  const [art, ...rest] = dat.split(' ');
  for (const p of DE_DAT) {
    const c = art ? DE_CONTRACT[art]?.[p] : undefined;
    out[p] = c ? `${c} ${rest.join(' ')}` : `${p} ${dat}`;
  }
  // Direction: "Reise nach Spanien" but "Reise in die Türkei".
  out.nach = `in ${acc}`;
  return { ...out, ...extra };
}
const deF = (n: string, nDat = n) => de(`die ${n}`, `der ${nDat}`);
const deM = (n: string) => de(`den ${n}`, `dem ${n}`);
const dePl = (n: string, nDat = n) => de(`die ${n}`, `den ${nDat}`);

const DE: Readonly<Record<string, Forms>> = {
  Türkei: deF('Türkei'),
  Schweiz: deF('Schweiz'),
  Slowakei: deF('Slowakei'),
  Mongolei: deF('Mongolei'),
  Ukraine: deF('Ukraine'),
  Karibik: deF('Karibik'),
  'Republik Moldau': deF('Republik Moldau'),
  'Zentralafrikanische Republik': deF(
    'Zentralafrikanische Republik',
    'Zentralafrikanischen Republik',
  ),
  'Dominikanische Republik': deF('Dominikanische Republik', 'Dominikanischen Republik'),
  Iran: deM('Iran'),
  Irak: deM('Irak'),
  Libanon: deM('Libanon'),
  Jemen: deM('Jemen'),
  Sudan: deM('Sudan'),
  Südsudan: deM('Südsudan'),
  Tschad: deM('Tschad'),
  Niger: deM('Niger'),
  Kosovo: deM('Kosovo'),
  Balkan: de('den Balkan', 'dem Balkan', { in: 'auf dem Balkan', nach: 'auf den Balkan' }),
  'Vereinigtes Königreich': de('das Vereinigte Königreich', 'dem Vereinigten Königreich'),
  Bahamas: dePl('Bahamas'),
  Malediven: dePl('Malediven'),
  Seychellen: dePl('Seychellen'),
  Komoren: dePl('Komoren'),
  Salomonen: dePl('Salomonen'),
  Philippinen: dePl('Philippinen'),
  Marshallinseln: dePl('Marshallinseln'),
  Kaimaninseln: dePl('Kaimaninseln'),
  Ålandinseln: dePl('Ålandinseln'),
  'Turks- und Caicosinseln': dePl('Turks- und Caicosinseln'),
  Färöer: dePl('Färöer', 'Färöern'),
  Niederlande: dePl('Niederlande', 'Niederlanden'),
  Golfstaaten: dePl('Golfstaaten'),
  'Britische Jungferninseln': dePl('Britischen Jungferninseln'),
  'Vereinigte Staaten': dePl('Vereinigten Staaten'),
  'Vereinigte Arabische Emirate': dePl(
    'Vereinigten Arabischen Emirate',
    'Vereinigten Arabischen Emiraten',
  ),
  'Karibische Niederlande': dePl('Karibischen Niederlande', 'Karibischen Niederlanden'),
};

/* ----------------------------------------------------------------------------------- Dutch */

const NL_PREPS = ['voor', 'in', 'naar', 'uit', 'van', 'met', 'op', 'over', 'door', 'binnen'];
const nl = (art: 'de' | 'het', n: string): Forms =>
  Object.fromEntries(NL_PREPS.map((p) => [p, `${p} ${art} ${n}`]));

const NL: Readonly<Record<string, Forms>> = Object.fromEntries([
  ...[
    'Verenigde Staten',
    'Verenigde Arabische Emiraten',
    'Filipijnen',
    'Maldiven',
    'Seychellen',
    'Comoren',
    'Bahama’s',
    'Salomonseilanden',
    'Marshalleilanden',
    'Kaaimaneilanden',
    'Britse Maagdeneilanden',
    'Turks- en Caicoseilanden',
    'Faeröer',
    'Centraal-Afrikaanse Republiek',
    'Dominicaanse Republiek',
    'Caraïben',
    'Golfstaten',
    'Balkan',
  ].map((n) => [n, nl('de', n)]),
  ['Verenigd Koninkrijk', nl('het', 'Verenigd Koninkrijk')],
]);

/* --------------------------------------------------------------------------------- Italian */

/** Italian: "in" + article (negli / nel / nelle / alle…) and "per" + article. */
const it = (inForm: string, perForm: string): Forms => ({ in: inForm, per: `per ${perForm}` });
const itIsole = (n: string): Forms => it(`nelle ${n}`, `le ${n}`);

const IT: Readonly<Record<string, Forms>> = {
  'Stati Uniti': it('negli Stati Uniti', 'gli Stati Uniti'),
  'Emirati Arabi Uniti': it('negli Emirati Arabi Uniti', 'gli Emirati Arabi Uniti'),
  'Paesi Bassi': it('nei Paesi Bassi', 'i Paesi Bassi'),
  'Caraibi Olandesi': it('nei Caraibi Olandesi', 'i Caraibi Olandesi'),
  Filippine: it('nelle Filippine', 'le Filippine'),
  Maldive: it('alle Maldive', 'le Maldive'),
  Seychelles: it('alle Seychelles', 'le Seychelles'),
  Bahamas: it('alle Bahamas', 'le Bahamas'),
  Comore: it('alle Comore', 'le Comore'),
  'Regno Unito': it('nel Regno Unito', 'il Regno Unito'),
  'Repubblica Dominicana': it('nella Repubblica Dominicana', 'la Repubblica Dominicana'),
  'Repubblica Centrafricana': it('nella Repubblica Centrafricana', 'la Repubblica Centrafricana'),
  'Città del Vaticano': it('nella Città del Vaticano', 'la Città del Vaticano'),
  Caraibi: it('nei Caraibi', 'i Caraibi'),
  Balcani: it('nei Balcani', 'i Balcani'),
  'Golfo Persico': it('nel Golfo Persico', 'il Golfo Persico'),
  'Sud-est asiatico': it('nel Sud-est asiatico', 'il Sud-est asiatico'),
  ...Object.fromEntries(
    [
      'Isole Cayman',
      'Isole Marshall',
      'Isole Salomone',
      'Isole Vergini Britanniche',
      'Isole Turks e Caicos',
      'Isole Fær Øer',
      'Isole Åland',
    ].map((n) => [n, itIsole(n)]),
  ),
};

/* ------------------------------------------------------------------------------- the fixer */

const TABLES: Readonly<Record<string, Readonly<Record<string, Forms>>>> = {
  de: DE,
  nl: NL,
  it: IT,
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Compiled {
  re: RegExp;
  table: Readonly<Record<string, Forms>>;
}
const compiled = new Map<string, Compiled | null>();

function compile(lang: string): Compiled | null {
  if (compiled.has(lang)) return compiled.get(lang)!;
  const table = TABLES[lang];
  let out: Compiled | null = null;
  if (table) {
    const preps = new Set<string>();
    for (const forms of Object.values(table)) for (const p of Object.keys(forms)) preps.add(p);
    const prepAlt = [...preps].flatMap((p) => [p, cap(p)]).map(esc);
    // Longest names first so "Vereinigte Arabische Emirate" wins over a shorter overlap.
    const names = Object.keys(table)
      .sort((a, b) => b.length - a.length)
      .map(esc);
    out = {
      re: new RegExp(
        `(?<![\\p{L}\\p{N}])(${prepAlt.join('|')}) (${names.join('|')})(?![\\p{L}\\p{N}-])`,
        'gu',
      ),
      table,
    };
  }
  compiled.set(lang, out);
  return out;
}

/**
 * `text` with the article added after prepositions in `lang` (de, nl, it); other locales and
 * strings without such a name are returned unchanged.
 *
 *   withArticles('eSIM-Datentarife für Türkei', 'de')  // "eSIM-Datentarife für die Türkei"
 *   withArticles('Landen in Vereinigte Staaten', 'de')  // "Landen in den Vereinigten Staaten"
 */
export function withArticles(text: string, lang: string): string {
  const c = compile(lang.toLowerCase());
  if (!c || !text) return text;
  return text.replace(c.re, (m, prep: string, name: string) => {
    const form = c.table[name]?.[prep.toLowerCase()];
    if (!form) return m;
    return prep === prep.toLowerCase() ? form : cap(form);
  });
}
