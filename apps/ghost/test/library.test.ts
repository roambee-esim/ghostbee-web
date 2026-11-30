import { execFileSync } from 'node:child_process';
import { ghostGuideFiles } from '@ghostbee/i18n/ghost-guides';
import { describe, expect, it } from 'vitest';
import { LIBRARY_CATEGORIES, PLANNED_GUIDES } from '../src/data/guides';
import { DEFAULT, LOCALES_BUILT } from '../src/lib/i18n';
import {
  ALLOWED_TAGS,
  BANNED,
  type Block,
  builtGuides,
  type EnGuideFile,
  type GuideText,
  guideIndexing,
  guideStrings,
  guideText,
  LEVELS,
  LIBRARY,
  type LibraryGuide,
  libraryPaths,
  minutes,
  neighbours,
  PATH_SLUGS,
  plain,
  relatedOf,
  rich,
  searchIndex,
  ui,
} from '../src/lib/library';
import { score, tokensOf } from '../src/lib/search';

/**
 * The guide library (docs/plans/ghost-guides.md): registry, content schema of every guide file in
 * `@ghostbee/i18n` ghostGuides, routes, the EN fallback and the search index. Writers run this
 * (`pnpm --filter @ghostbee/ghost test library`) before they flip a guide to published.
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BLOCK_TYPES = ['p', 'h3', 'steps', 'list', 'note', 'warn', 'tip', 'code', 'shot', 'table'];
const withContent = LIBRARY.filter((g) => g.en);
const files = ghostGuideFiles as Record<string, Record<string, unknown>>;
const today = new Date().toISOString().slice(0, 10);

describe('registry (src/data/guides.ts)', () => {
  it('lists the 49 planned guides in 8 categories with the planned counts', () => {
    expect(PLANNED_GUIDES).toHaveLength(49);
    const count = (c: string) => PLANNED_GUIDES.filter((g) => g.cat === c).length;
    expect(LIBRARY_CATEGORIES.map(count)).toEqual([5, 9, 6, 7, 3, 6, 7, 6]);
  });

  it('has unique, URL-safe slugs and ids that never collide with the 8-step path', () => {
    const slugs = PLANNED_GUIDES.map((g) => g.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(PLANNED_GUIDES.map((g) => g.id)).size).toBe(49);
    for (const s of slugs) {
      expect(s).toMatch(SLUG);
      expect(PATH_SLUGS, s).not.toContain(s);
      expect(s).not.toBe('index');
    }
  });

  it('derives order per category and status from the content files only', () => {
    for (const c of LIBRARY_CATEGORIES) {
      const orders = LIBRARY.filter((g) => g.cat === c).map((g) => g.order);
      expect(orders).toEqual(orders.map((_, i) => i + 1));
    }
    for (const g of LIBRARY) {
      expect(g.status).toBe(g.en ? g.en.meta.status : 'planned');
      if (!g.en) expect(g.translated).toEqual([]);
    }
  });

  it('has no content file without a registry entry (in any locale)', () => {
    const known = new Set(PLANNED_GUIDES.map((g) => g.slug));
    for (const [locale, byName] of Object.entries(files))
      for (const name of Object.keys(byName))
        if (!name.startsWith('_'))
          expect(known.has(name), `${locale}/ghostGuides/${name}.json`).toBe(true);
  });
});

/** Every block of a guide text with its section id. */
const blocksOf = (t: GuideText) => t.sections.flatMap((s) => s.blocks.map((b) => ({ s: s.id, b })));
const tagsOf = (s: string) => s.match(/<[^>]+>/g) ?? [];

describe.each(withContent.map((g) => [g.slug, g] as const))('guide %s (EN schema)', (slug, g) => {
  const en = g.en as EnGuideFile;

  it('has valid meta', () => {
    expect(['draft', 'published']).toContain(en.meta.status);
    expect(LEVELS).toContain(en.meta.level);
    expect(en.meta.factsChecked).toMatch(DATE);
    expect(en.meta.factsChecked <= today, 'factsChecked in the future').toBe(true);
    if (en.meta.grapheneosBuild !== undefined) expect(en.meta.grapheneosBuild).toMatch(/^\d{10}$/);
    expect(Array.isArray(en.meta.related)).toBe(true);
  });

  it('has every text field', () => {
    for (const k of ['title', 'summary', 'lede', 'keywords'] as const)
      expect(plain(en[k]).length, k).toBeGreaterThan(3);
    expect(
      plain(en.summary).length,
      'summary ≤ 200 chars (cards, meta description)',
    ).toBeLessThanOrEqual(200);
    expect(en.sections.length).toBeGreaterThan(0);
    const ids = en.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of en.sections) {
      expect(s.id).toMatch(SLUG);
      expect(plain(s.h2).length).toBeGreaterThan(0);
      expect(s.blocks.length, s.id).toBeGreaterThan(0);
    }
  });

  it('uses only known block types with their fields', () => {
    for (const { s, b } of blocksOf(en)) {
      const where = `${s}: ${JSON.stringify(b).slice(0, 80)}`;
      expect(BLOCK_TYPES, where).toContain(b.type);
      const x = b as Block & Record<string, unknown>;
      if (['p', 'h3', 'note', 'warn', 'tip'].includes(b.type))
        expect(typeof x.text, where).toBe('string');
      if (['steps', 'list'].includes(b.type))
        expect((x.items as string[]).length, where).toBeGreaterThan(0);
      if (b.type === 'code') expect(typeof x.code, where).toBe('string');
      if (b.type === 'shot') {
        expect(x.shot as string, where).toMatch(SLUG);
        expect(typeof x.caption, where).toBe('string');
        if (x.kind !== undefined) expect(['screen', 'photo', 'diagram'], where).toContain(x.kind);
      }
      if (b.type === 'table') {
        const head = x.head as string[];
        for (const row of x.rows as string[][]) expect(row.length, where).toBe(head.length);
      }
    }
  });

  it('has https sources with unique ids, each cited, and every citation known', () => {
    expect(en.sources.length).toBeGreaterThan(0);
    const ids = en.sources.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of en.sources) {
      expect(s.url, s.id).toMatch(/^https:\/\/[^\s]+$/);
      expect(() => new URL(s.url)).not.toThrow();
      expect(s.title.length, s.id).toBeGreaterThan(3);
    }
    const cited = new Set(blocksOf(en).flatMap(({ b }) => ('src' in b && b.src ? b.src : [])));
    for (const c of cited) expect(ids, `src "${c}"`).toContain(c);
    for (const id of ids) expect(cited.has(id), `source "${id}" is never cited`).toBe(true);
  });

  it('links related guides and internal pages that exist', () => {
    const known = new Set([...PLANNED_GUIDES.map((p) => p.slug), ...PATH_SLUGS]);
    expect(new Set(en.meta.related).size).toBe(en.meta.related.length);
    for (const r of en.meta.related) {
      expect(known.has(r), `related "${r}"`).toBe(true);
      expect(r).not.toBe(slug);
    }
    for (const s of guideStrings(en))
      for (const m of s.matchAll(/<a href="\/guide\/([^"#]+)/g))
        expect(known.has(m[1]!), `link /guide/${m[1]}`).toBe(true);
  });

  it('uses only the allowed inline tags and no banned words (style guide §5.2)', () => {
    for (const s of guideStrings(en)) {
      for (const tag of tagsOf(s)) expect(tag, s).toMatch(ALLOWED_TAGS);
      for (const re of BANNED) expect(s, `${re}`).not.toMatch(re);
    }
    for (const src of en.sources)
      for (const re of BANNED.slice(0, 3)) expect(src.title).not.toMatch(re);
  });

  it.each(LOCALES_BUILT.filter((l) => l !== DEFAULT))(
    '%s: translation keeps code, tags and never says "x GrapheneOS"',
    (l) => {
      const tr = files[l]?.[slug] as (GuideText & { meta: { status: string } }) | undefined;
      if (!tr) return; // untranslated: EN fallback
      for (const s of guideStrings(tr)) {
        for (const tag of tagsOf(s)) expect(tag, `${l}: ${s}`).toMatch(ALLOWED_TAGS);
        expect(s).not.toMatch(/\bx GrapheneOS\b|GrapheneOS ×/i);
      }
      const codes = (t: GuideText) =>
        blocksOf(t).flatMap(({ b }) => (b.type === 'code' ? [`${b.code}|${b.command ?? ''}`] : []));
      expect(codes(tr)).toEqual(codes(en));
    },
  );

  it('has a reading time from the EN word count', () => {
    expect(minutes(g)).toBeGreaterThanOrEqual(1);
    expect(minutes(g)).toBeLessThan(40);
  });
});

describe('i18n', () => {
  it('pnpm i18n:validate passes for ghostGuides (0 errors)', () => {
    const root = new URL('../../../', import.meta.url).pathname;
    expect(() =>
      execFileSync(process.execPath, ['scripts/i18n-validate.mjs', '--ns', 'ghostGuides'], {
        cwd: root,
        stdio: 'pipe',
      }),
    ).not.toThrow();
  });

  it('has every library label in every site locale, with plurals', () => {
    for (const l of LOCALES_BUILT) {
      const u = ui(l);
      for (const c of LIBRARY_CATEGORIES)
        expect(u(`categories.${c}.name`)).not.toBe(`categories.${c}.name`);
      expect(u('page.minutes', { count: 5 })).toMatch(/5|٥/);
      expect(u('hub.results', { count: 3 })).toMatch(/3|٣/);
    }
  });
});

describe('routes, fallback and navigation', () => {
  it('builds every published guide in all 10 locales (EN at the root), drafts only on request', () => {
    const published = LIBRARY.filter((g) => g.status === 'published');
    const paths = libraryPaths(false);
    expect(paths).toHaveLength(published.length * LOCALES_BUILT.length);
    for (const g of published) {
      expect(paths).toContainEqual({
        params: { lang: undefined, slug: g.slug },
        props: { locale: 'en', slug: g.slug },
      });
      expect(paths).toContainEqual({
        params: { lang: 'ar', slug: g.slug },
        props: { locale: 'ar', slug: g.slug },
      });
    }
    const drafts = LIBRARY.filter((g) => g.status === 'draft');
    expect(libraryPaths(true)).toHaveLength(
      (published.length + drafts.length) * LOCALES_BUILT.length,
    );
    expect(
      LIBRARY.filter((g) => g.status === 'planned').every((g) => !builtGuides(true).includes(g)),
    ).toBe(true);
  });

  it('falls back to the EN text (badge) where a guide is not translated', () => {
    const g = withContent[0] as LibraryGuide;
    const untranslated: LibraryGuide = { ...g, translated: ['en'] };
    const de = guideText(untranslated, 'de');
    expect(de.fallback).toBe(true);
    expect(de.text).toBe(g.en);
    expect(guideText(untranslated, 'en').fallback).toBe(false);
    for (const l of g.translated) expect(guideText(g, l).fallback).toBe(false);
    expect(ui('de')('hub.english')).toBeTruthy();
    expect(ui('de')('page.inEnglish')).not.toBe(ui('en')('page.inEnglish'));
  });

  it('marks EN-fallback pages noindex and keeps them out of hreflang', () => {
    const g = withContent[0] as LibraryGuide;
    const partly: LibraryGuide = { ...g, translated: ['en', 'fr'] };
    expect(guideIndexing(partly, 'en')).toEqual({
      noindex: false,
      hreflangLocales: ['en', 'fr'],
    });
    expect(guideIndexing(partly, 'fr').noindex).toBe(false);
    expect(guideIndexing(partly, 'de')).toEqual({
      noindex: true,
      hreflangLocales: ['en', 'fr'],
    });
    for (const l of g.translated) expect(guideIndexing(g, l).noindex).toBe(false);
  });

  it('localises internal links, marks external ones and keeps inline code LTR', () => {
    expect(rich('<a href="/guide/esim">x</a>', 'de')).toBe('<a href="/de/guide/esim">x</a>');
    expect(rich('<a href="/guide/esim">x</a>', 'en')).toBe('<a href="/guide/esim">x</a>');
    // A link to a library guide that is not built is plain text (no 404 link); built ones link.
    const planned = LIBRARY.find((g) => g.status === 'planned');
    if (planned)
      expect(rich(`see <a href="/guide/${planned.slug}#a">the guide</a>.`, 'de')).toBe(
        'see the guide.',
      );
    const pub = LIBRARY.find((g) => g.status === 'published');
    if (pub)
      expect(rich(`<a href="/guide/${pub.slug}">x</a>`, 'de')).toBe(
        `<a href="/de/guide/${pub.slug}">x</a>`,
      );
    const draft = LIBRARY.find((g) => g.status === 'draft');
    if (draft) {
      expect(rich(`<a href="/guide/${draft.slug}">x</a>`, 'en', 'ltr', false)).toBe('x');
      expect(rich(`<a href="/guide/${draft.slug}">x</a>`, 'en', 'ltr', true)).toBe(
        `<a href="/guide/${draft.slug}">x</a>`,
      );
    }
    expect(rich('<a href="https://grapheneos.org/faq">x</a>', 'fr')).toContain(
      'rel="noopener noreferrer"',
    );
    expect(rich('<code>*#*#4636#*#*</code>', 'ar', 'rtl')).toBe(
      '<code dir="ltr" translate="no">*#*#4636#*#*</code>',
    );
    expect(() => rich('{{nope}}', 'en')).toThrow(/unknown placeholder/);
  });

  it('orders prev / next by category and keeps related links to built pages only', () => {
    const built = builtGuides(false);
    for (const [i, g] of built.entries()) {
      const { prev, next } = neighbours(g.slug, false);
      expect(prev?.slug).toBe(built[i - 1]?.slug);
      expect(next?.slug).toBe(built[i + 1]?.slug);
      for (const r of relatedOf(g, false))
        if (r.kind === 'library') expect(r.guide.status).toBe('published');
    }
  });
});

describe('search index', () => {
  it.each([...LOCALES_BUILT])('%s: one plain-text entry per built guide, small', (l) => {
    const idx = searchIndex(l, false);
    expect(idx.map((e) => e.slug)).toEqual(builtGuides(false).map((g) => g.slug));
    for (const e of idx) {
      for (const s of [e.title, e.summary, ...e.headings]) expect(s).not.toMatch(/<|\{\{/);
      expect(e.headings.length).toBeGreaterThan(0);
      expect(e.keywords.length).toBeGreaterThan(0);
      expect(LEVELS).toContain(e.level);
      expect(!!e.en).toBe(
        l !== 'en' && !LIBRARY.find((g) => g.slug === e.slug)?.translated.includes(l),
      );
    }
    expect(JSON.stringify(idx).length).toBeLessThan(80_000);
  });

  it('scores title > keywords > headings > summary, folds case and accents, matches CJK substrings', () => {
    const e = {
      slug: 'x',
      title: 'Réseau mobile',
      summary: 'plain words',
      headings: ['The parts'],
      keywords: ['QR code', 'EID'],
    };
    expect(score(e, tokensOf('reseau'))).toBe(5);
    expect(score(e, tokensOf('QR'))).toBe(3);
    expect(score(e, tokensOf('parts'))).toBe(2);
    expect(score(e, tokensOf('plain'))).toBe(1);
    expect(score(e, tokensOf('reseau missing'))).toBe(0);
    expect(score({ ...e, title: 'eSIM 如何进入你的手机' }, tokensOf('手机'))).toBe(5);
    const en = searchIndex('en', false);
    const hit = en.filter((x) => score(x, tokensOf('activation code')) > 0).map((x) => x.slug);
    if (en.some((x) => x.slug === 'how-esim-works')) expect(hit).toContain('how-esim-works');
  });
});
