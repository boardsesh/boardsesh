import { describe, expect, it } from 'vitest';
import { pageMetadata } from '../metadata';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { pageLanguageAlternates } from '../alternates';
describe('docs metadata', () => {
  it.each(DOCS_LANGUAGES)('publishes self-canonical metadata for %s', (lang) => {
    const metadata = pageMetadata(
      {
        lang,
        slugs: ['help', 'logbook'],
        title: 'Logbook',
        description: 'Record your sessions.',
      },
      { getPage: () => ({}) },
    );
    expect(metadata.alternates?.canonical).toBe(`https://docs.boardsesh.com/${lang}/help/logbook`);
    expect(Object.keys(metadata.alternates?.languages ?? {})).toHaveLength(7);
    expect(metadata.title).toBe('Logbook | Boardsesh');
    expect(metadata.openGraph).toMatchObject({ title: 'Logbook', url: metadata.alternates?.canonical });
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title: 'Logbook' });
  });
});

describe('available page alternates', () => {
  it('omits a missing translation while retaining the English default', () => {
    const languages = pageLanguageAlternates(['help', 'logbook'], {
      getPage: (_slugs, language) => (language === 'zh-CN' ? undefined : {}),
    });
    expect(languages).not.toHaveProperty('zh-CN');
    expect(languages['x-default']).toBe(languages.en);
    expect(Object.keys(languages)).toHaveLength(6);
  });

  it('does not advertise an English default when only German exists', () => {
    expect(pageLanguageAlternates([], { getPage: (_slugs, language) => (language === 'de' ? {} : undefined) })).toEqual(
      {
        de: 'https://docs.boardsesh.com/de',
      },
    );
  });
});
