#!/usr/bin/env node
/**
 * Validates translations against EN (the source of truth). For every locale and namespace:
 *
 * - the file exists and is valid JSON (a missing file is one error per namespace). Namespaces in
 *   `NAMESPACE_LOCALES` (packages/i18n/src/locales.ts) are checked only in their listed locales;
 * - no missing and no extra keys. Plural-aware: for each EN plural group (`key_one`, `key_other`…)
 *   the translation must have exactly the categories its language needs, from
 *   `new Intl.PluralRules(intl).resolvedOptions().pluralCategories` (ar: zero/one/two/few/many/other,
 *   ru/sr: one/few/many/other, ja/zh/ko/id/vi…: other). `_zero` is always allowed (i18next uses
 *   it for count 0 when present), and Hebrew may add `_many` for older ICU builds;
 * - value types match EN (string / object / array) and arrays have the same length;
 * - no empty strings;
 * - every `{{placeholder}}` (incl. its format, e.g. `{{v, price}}`), every `$t(…)` nesting, every
 *   HTML-ish tag (`<b>`, `</b>`, `<0>`, `<a href="…">`) and the number of `**bold**` markers in the
 *   EN string are present in the translation. `{{count}}` may be dropped in zero/one/two forms
 *   ("one day", "يوم واحد");
 * - the generated loader maps (packages/i18n/src/generated) are up to date.
 *
 * Split namespaces (`SPLIT_NAMESPACES` in locales.ts, e.g. `ghostGuides`: a directory
 * `locales/<locale>/<ns>/` of small files instead of one `<ns>.json`):
 * - shared files (name starts with `_`) are required in every listed locale and fully checked;
 * - a guide file is optional outside EN (the site falls back to EN). When present it must have
 *   `meta: { status: 'translated' | 'draft', basedOn: 'YYYY-MM-DD' }`; it is compared with EN like
 *   any catalog (`meta` excluded), and the structural fields (`id`, `type`, `url`, `src`, `shot`,
 *   `kind`, `code`, `command`) must equal EN exactly. Problems in a `draft` translation, and a
 *   `basedOn` older than EN's `meta.factsChecked` (stale), are warnings, not errors;
 * - the EN guide file needs `meta.status` `draft` or `published` (the full schema is checked by
 *   apps/ghost/test/library.test.ts); a non-EN file without an EN file is an error.
 *
 *   node scripts/i18n-validate.mjs                 # every locale (en excluded)
 *   node scripts/i18n-validate.mjs --locale fr     # one locale (repeatable / comma-separated)
 *   node scripts/i18n-validate.mjs --ns web        # one namespace
 *   node scripts/i18n-validate.mjs --summary       # counts only
 *   node scripts/i18n-validate.mjs --json          # machine-readable
 *
 * Exit code 1 when any error is found.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'packages/i18n');
const dir = join(pkg, 'locales');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opts = (n) =>
  args.flatMap((a, i) => (a === n && args[i + 1] ? args[i + 1].split(',') : [])).filter(Boolean);

/* ---- registry (read from source: this script has no TS build step) ---------------------------- */

const registrySrc = readFileSync(join(pkg, 'src/locales.ts'), 'utf8');
const REGISTRY = new Map(
  [...registrySrc.matchAll(/^ {2}'?([\w-]+)'?: \{\n([\s\S]*?)\n {2}\},?$/gm)].map((m) => {
    const body = m[2];
    const field = (f) => new RegExp(`${f}: '([^']*)'`).exec(body)?.[1];
    return [m[1], { intl: field('intl'), published: /published: true/.test(body) }];
  }),
);

/**
 * `NAMESPACE_LOCALES` in locales.ts: namespaces translated only for the listed locales. Other
 * locales are not checked for them.
 */
const NS_LOCALES = new Map(
  [
    ...(/NAMESPACE_LOCALES = \{([\s\S]*?)\} as const/.exec(registrySrc)?.[1] ?? '').matchAll(
      /([\w-]+): \[([^\]]*)\]/g,
    ),
  ].map((m) => [m[1], new Set([...m[2].matchAll(/'([\w-]+)'/g)].map((x) => x[1]))]),
);
const nsSkipped = (ns, loc) => NS_LOCALES.has(ns) && !NS_LOCALES.get(ns).has(loc);
/** `SPLIT_NAMESPACES` in locales.ts: one directory of files per locale (see the header). */
const SPLIT_NS = [
  ...(/SPLIT_NAMESPACES = \[([^\]]*)\]/.exec(registrySrc)?.[1] ?? '').matchAll(/'([\w-]+)'/g),
].map((m) => m[1]);

const wantLocales = opts('--locale');
const wantNs = opts('--ns');
for (const l of wantLocales) {
  if (!REGISTRY.has(l)) {
    console.error(`i18n-validate: unknown locale "${l}" (see packages/i18n/src/locales.ts)`);
    process.exit(2);
  }
}
const locales = [...REGISTRY.keys()].filter(
  (l) => l !== 'en' && (!wantLocales.length || wantLocales.includes(l)),
);
const namespaces = readdirSync(join(dir, 'en'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5))
  .filter((ns) => !wantNs.length || wantNs.includes(ns));
const splitNamespaces = SPLIT_NS.filter(
  (ns) => existsSync(join(dir, 'en', ns)) && (!wantNs.length || wantNs.includes(ns)),
);

/* ---- helpers ----------------------------------------------------------------------------------- */

const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;
const CATEGORY_ORDER = ['zero', 'one', 'two', 'few', 'many', 'other'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (Array.isArray(v) ? 'array' : isObj(v) ? 'object' : typeof v);

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;
const NESTING = /\$t\(([^()]*)\)/g;
const TAG = /<\/?[A-Za-z0-9][\w-]*(?:\s[^<>]*?)?\s*\/?>/g;
const norm = (s) => s.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');

function multiset(re, s, map = (x) => x) {
  const out = new Map();
  for (const m of s.matchAll(re)) {
    const k = map(m[1] ?? m[0]);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/**
 * Categories a translation may add although current CLDR no longer uses them, because older ICU
 * builds (old Android / Hermes, older browsers) still select them: Hebrew `many` (20, 30, 40…) was
 * dropped in CLDR 42. Without the form those engines show the English string.
 */
const LEGACY_OPTIONAL = { he: ['many'] };
const optionalCategories = (intl) => ['zero', ...(LEGACY_OPTIONAL[intl.split('-')[0]] ?? [])];

function pluralCategories(intl) {
  try {
    return new Intl.PluralRules(intl).resolvedOptions().pluralCategories;
  } catch {
    return ['one', 'other'];
  }
}

/** Compare the tokens of one EN string against its translation. */
function compareTokens(en, tr, { pluralCategory } = {}) {
  const errs = [];
  const enPh = multiset(PLACEHOLDER, en, norm);
  const trPh = multiset(PLACEHOLDER, tr, norm);
  for (const [k, n] of enPh) {
    const optionalCount =
      k === 'count' && ['zero', 'one', 'two'].includes(pluralCategory ?? '') && !trPh.has(k);
    if (optionalCount) continue;
    if ((trPh.get(k) ?? 0) < 1) errs.push(`missing placeholder {{${k}}}`);
    else if ((trPh.get(k) ?? 0) < n && n > 1) errs.push(`placeholder {{${k}}} used fewer times`);
  }
  for (const k of trPh.keys()) {
    // i18next always passes `count` to plural forms; languages whose `one` also covers 21, 31…
    // (ru, sr…) need it even where the EN `_one` spells out "1".
    if (k === 'count' && pluralCategory) continue;
    if (!enPh.has(k)) errs.push(`unknown placeholder {{${k}}}`);
  }
  const enNest = multiset(NESTING, en, (x) => x.trim());
  const trNest = multiset(NESTING, tr, (x) => x.trim());
  for (const [k, n] of enNest) {
    if ((trNest.get(k) ?? 0) < n) errs.push(`missing nesting $t(${k})`);
  }
  const enTags = multiset(TAG, en, norm);
  const trTags = multiset(TAG, tr, norm);
  for (const [k, n] of enTags) {
    if ((trTags.get(k) ?? 0) < n) errs.push(`missing tag ${k}`);
  }
  for (const k of trTags.keys()) if (!enTags.has(k)) errs.push(`unknown tag ${k}`);
  const bold = (s) => (s.match(/\*\*/g) ?? []).length;
  if (bold(en) !== bold(tr)) errs.push(`**bold** markers: en has ${bold(en)}, found ${bold(tr)}`);
  return errs;
}

/* ---- comparison -------------------------------------------------------------------------------- */

function compare(en, tr, path, categories, errors) {
  const push = (p, msg) => errors.push({ key: p || '(root)', msg });
  if (kind(en) !== kind(tr)) {
    push(path, `expected ${kind(en)}, found ${kind(tr)}`);
    return;
  }
  if (typeof en === 'string') {
    if (tr.trim() === '' && en.trim() !== '') push(path, 'empty string');
    else for (const m of compareTokens(en, tr)) push(path, m);
    return;
  }
  if (Array.isArray(en)) {
    if (en.length !== tr.length) push(path, `array length ${tr.length}, expected ${en.length}`);
    en.forEach((v, i) => {
      if (i < tr.length) compare(v, tr[i], `${path}[${i}]`, categories, errors);
    });
    return;
  }
  if (!isObj(en)) return;
  const join_ = (k) => (path ? `${path}.${k}` : k);

  // Plural groups in this object: base → EN categories.
  const enGroups = new Map();
  for (const k of Object.keys(en)) {
    const m = PLURAL.exec(k);
    if (m && typeof en[k] === 'string') {
      if (!enGroups.has(m[1])) enGroups.set(m[1], new Set());
      enGroups.get(m[1]).add(m[2]);
    }
  }
  const handled = new Set();
  for (const [base, enCats] of enGroups) {
    const enOther = en[`${base}_other`] ?? en[`${base}_${[...enCats].pop()}`];
    const present = CATEGORY_ORDER.filter((c) => Object.hasOwn(tr, `${base}_${c}`));
    for (const c of CATEGORY_ORDER) handled.add(`${base}_${c}`);
    if (!present.length && !Object.hasOwn(tr, base)) {
      push(join_(base), `missing plural group (needs _${categories.join(', _')})`);
      continue;
    }
    for (const c of categories) {
      if (!present.includes(c)) push(join_(`${base}_${c}`), 'missing plural form');
    }
    for (const c of present) {
      const p = join_(`${base}_${c}`);
      if (!categories.includes(c) && !categories.optional.includes(c)) {
        push(p, `extra plural form (language uses _${categories.join(', _')})`);
        continue;
      }
      const v = tr[`${base}_${c}`];
      if (typeof v !== 'string') push(p, `expected string, found ${kind(v)}`);
      else if (v.trim() === '') push(p, 'empty string');
      else {
        const src = en[`${base}_${c}`] ?? enOther;
        for (const m of compareTokens(src, v, { pluralCategory: c })) push(p, m);
      }
    }
    if (Object.hasOwn(tr, base) && !Object.hasOwn(en, base)) {
      push(join_(base), 'use plural suffixes instead of the bare key');
      handled.add(base);
    }
  }

  for (const k of Object.keys(en)) {
    if (handled.has(k)) continue;
    if (!Object.hasOwn(tr, k)) {
      push(join_(k), 'missing');
      continue;
    }
    compare(en[k], tr[k], join_(k), categories, errors);
  }
  for (const k of Object.keys(tr)) {
    if (handled.has(k) || Object.hasOwn(en, k)) continue;
    push(join_(k), 'extra key (not in en)');
  }
}

function readJson(file) {
  try {
    return { data: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/* ---- split namespaces -------------------------------------------------------------------------- */

const STRUCTURAL = new Set(['id', 'type', 'url', 'src', 'shot', 'kind', 'code', 'command']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const jsonFiles = (d) =>
  existsSync(d)
    ? readdirSync(d)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
    : [];
const withoutMeta = (o) => {
  const { meta: _meta, ...rest } = o;
  return rest;
};

/** Structural fields must be copied from EN unchanged (they drive rendering, not wording). */
function compareStructure(en, tr, path, push) {
  if (Array.isArray(en) && Array.isArray(tr)) {
    en.forEach((v, i) => {
      if (i < tr.length) compareStructure(v, tr[i], `${path}[${i}]`, push);
    });
    return;
  }
  if (!isObj(en) || !isObj(tr)) return;
  for (const k of Object.keys(en)) {
    const p = path ? `${path}.${k}` : k;
    if (STRUCTURAL.has(k) && JSON.stringify(en[k]) !== JSON.stringify(tr[k]))
      push(p, `structural field must equal en (${JSON.stringify(en[k])})`);
    else compareStructure(en[k], tr[k], p, push);
  }
}

/** Errors (`<ns>/<file>` → errors) and warnings of one locale in one split namespace. */
function checkSplit(ns, loc, categories) {
  const out = { errors: {}, warnings: [] };
  const enDir = join(dir, 'en', ns);
  const locDir = join(dir, loc, ns);
  const enNames = jsonFiles(enDir);
  for (const name of enNames) {
    const key = `${ns}/${name}`;
    const errors = [];
    const push = (k, msg) => errors.push({ key: k || '(root)', msg });
    const en = readJson(join(enDir, `${name}.json`));
    if (en.error) {
      push('(file)', `en: invalid JSON: ${en.error}`);
      out.errors[key] = errors;
      continue;
    }
    const shared = name.startsWith('_');
    const file = join(locDir, `${name}.json`);
    if (shared) {
      if (!existsSync(file)) push('(file)', `locales/${loc}/${ns}/${name}.json does not exist yet`);
      else {
        const tr = readJson(file);
        if (tr.error) push('(file)', `invalid JSON: ${tr.error}`);
        else compare(en.data, tr.data, '', categories, errors);
      }
      out.errors[key] = errors;
      continue;
    }
    const enStatus = en.data?.meta?.status;
    if (!['draft', 'published'].includes(enStatus))
      push('meta.status', `en: must be "draft" or "published", found ${JSON.stringify(enStatus)}`);
    if (!existsSync(file)) {
      out.errors[key] = errors; // untranslated: the site shows EN
      continue;
    }
    const tr = readJson(file);
    if (tr.error) {
      push('(file)', `invalid JSON: ${tr.error}`);
      out.errors[key] = errors;
      continue;
    }
    const meta = tr.data?.meta;
    const status = meta?.status;
    if (!['translated', 'draft'].includes(status))
      push('meta.status', `must be "translated" or "draft", found ${JSON.stringify(status)}`);
    if (!DATE.test(meta?.basedOn ?? '')) push('meta.basedOn', 'must be a YYYY-MM-DD date');
    else if (
      DATE.test(en.data?.meta?.factsChecked ?? '') &&
      meta.basedOn < en.data.meta.factsChecked
    )
      out.warnings.push(
        `${key}: stale translation (basedOn ${meta.basedOn}, en factsChecked ${en.data.meta.factsChecked})`,
      );
    const body = [];
    compare(withoutMeta(en.data), withoutMeta(tr.data), '', categories, body);
    compareStructure(withoutMeta(en.data), withoutMeta(tr.data), '', (k, msg) =>
      body.push({ key: k, msg }),
    );
    if (status === 'draft')
      for (const e of body) out.warnings.push(`${key} (draft): ${e.key}: ${e.msg}`);
    else errors.push(...body);
    out.errors[key] = errors;
  }
  for (const name of jsonFiles(locDir)) {
    if (!enNames.includes(name))
      out.errors[`${ns}/${name}`] = [
        { key: '(file)', msg: `locales/${loc}/${ns}/${name}.json has no en file` },
      ];
  }
  return out;
}

/* ---- run --------------------------------------------------------------------------------------- */

const report = {};
let total = 0;
for (const loc of locales) {
  const meta = REGISTRY.get(loc);
  const categories = Object.assign([...pluralCategories(meta.intl)], {
    optional: optionalCategories(meta.intl),
  });
  const r = { published: meta.published, intl: meta.intl, plural: categories, namespaces: {} };
  for (const ns of namespaces) {
    const enFile = readJson(join(dir, 'en', `${ns}.json`));
    const file = join(dir, loc, `${ns}.json`);
    const errors = [];
    if (nsSkipped(ns, loc)) continue;
    if (!existsSync(file)) {
      errors.push({ key: '(file)', msg: `locales/${loc}/${ns}.json does not exist yet` });
    } else {
      const tr = readJson(file);
      if (tr.error) errors.push({ key: '(file)', msg: `invalid JSON: ${tr.error}` });
      else compare(enFile.data, tr.data, '', categories, errors);
    }
    r.namespaces[ns] = errors;
    total += errors.length;
  }
  for (const ns of splitNamespaces) {
    if (nsSkipped(ns, loc)) continue;
    const { errors, warnings } = checkSplit(ns, loc, categories);
    for (const [k, e] of Object.entries(errors)) {
      r.namespaces[k] = e;
      total += e.length;
    }
    if (warnings.length) r.warnings = [...(r.warnings ?? []), ...warnings];
  }
  report[loc] = r;
}

// The generator of src/generated stays upstream; check it only where it exists.
const genScript = join(root, 'scripts/i18n-gen.mjs');
const gen = existsSync(genScript)
  ? spawnSync(process.execPath, [genScript, '--check'], { encoding: 'utf8' })
  : { status: 0 };
const genError = gen.status === 0 ? null : (gen.stderr || gen.stdout).trim();
if (genError) total += 1;

if (flag('--json')) {
  console.log(JSON.stringify({ errors: total, generated: genError, locales: report }, null, 2));
} else {
  for (const [loc, r] of Object.entries(report)) {
    const count = Object.values(r.namespaces).reduce((n, e) => n + e.length, 0);
    console.log(
      `\n${loc} (${r.intl}, ${r.published ? 'published' : 'unpublished'}, plural: ${r.plural.join('/')}) — ${count ? `${count} error(s)` : 'OK'}`,
    );
    for (const [ns, errors] of Object.entries(r.namespaces)) {
      if (!errors.length) continue;
      console.log(`  ${ns}: ${errors.length}`);
      if (flag('--summary')) continue;
      for (const e of errors) console.log(`    ${e.key}: ${e.msg}`);
    }
    for (const w of r.warnings ?? []) console.log(`  warning: ${w}`);
  }
  if (genError) console.log(`\n${genError}`);
  console.log(`\ni18n-validate: ${total ? `${total} error(s)` : 'all good'}.`);
}
process.exit(total ? 1 : 0);
