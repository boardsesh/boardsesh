import { describe, expect, it } from 'vitest';
import { GYM_FINDER_COPY_KEYS, GYM_FINDER_PLURAL_KEYS } from '@boardsesh/gym-finder';
import gymFinderDe from '@boardsesh/i18n/locales/de/gymFinder.json';
import gymFinderEn from '@boardsesh/i18n/locales/en-US/gymFinder.json';
import gymFinderEs from '@boardsesh/i18n/locales/es/gymFinder.json';
import gymFinderFr from '@boardsesh/i18n/locales/fr/gymFinder.json';
import gymFinderIt from '@boardsesh/i18n/locales/it/gymFinder.json';
import gymFinderZh from '@boardsesh/i18n/locales/zh-CN/gymFinder.json';

// The `gymFinder` catalog is owned here (slice 4a of #8961): every key the
// shared model can hand back has copy in every locale, so web and app read the
// same strings and a new key cannot ship as its raw name.

const CATALOGS: Record<string, unknown> = {
  'en-US': gymFinderEn,
  es: gymFinderEs,
  fr: gymFinderFr,
  de: gymFinderDe,
  it: gymFinderIt,
  'zh-CN': gymFinderZh,
};

function lookup(catalog: unknown, dottedKey: string): unknown {
  return dottedKey
    .split('.')
    .reduce<unknown>(
      (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
      catalog,
    );
}

function hasCopy(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

const PLURAL_KEYS: ReadonlySet<string> = new Set(GYM_FINDER_PLURAL_KEYS);

describe('gymFinder catalogs', () => {
  it.each(Object.keys(CATALOGS))('%s has copy for every gymFinder key', (locale) => {
    const catalog = CATALOGS[locale];
    const missing = GYM_FINDER_COPY_KEYS.filter((key) =>
      PLURAL_KEYS.has(key)
        ? !(hasCopy(lookup(catalog, `${key}_one`)) && hasCopy(lookup(catalog, `${key}_other`)))
        : !hasCopy(lookup(catalog, key)),
    );
    expect(missing).toEqual([]);
  });

  it.each(Object.keys(CATALOGS))('%s keeps each placeholder its English copy uses', (locale) => {
    const catalog = CATALOGS[locale];
    for (const key of GYM_FINDER_COPY_KEYS) {
      const forms = PLURAL_KEYS.has(key) ? [`${key}_one`, `${key}_other`] : [key];
      for (const form of forms) {
        const english = String(lookup(gymFinderEn, form));
        const translated = String(lookup(catalog, form));
        const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
        // `_one` may spell out the number instead of {{count}}.
        const expected = placeholders(english).filter((name) => !(form.endsWith('_one') && name === 'count'));
        expect(placeholders(translated), `${locale} ${form}`).toEqual(expect.arrayContaining(expected));
      }
    }
  });
});
