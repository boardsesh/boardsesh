import { createFromSource } from 'fumadocs-core/search/server';
import type { DocsLanguage } from '@boardsesh/docs-links';
import { searchableText } from './search-text';
import { source } from './source';
import { i18n } from './i18n';

/** Download only the reader's language rather than the complete multilingual index. */
export function createLocaleSearch(lang: DocsLanguage) {
  const localizedSource = {
    ...source,
    getPages: () => source.getPages(lang),
    _i18n: { ...i18n, defaultLanguage: lang, languages: [lang] },
  };
  return createFromSource(localizedSource, {
    localeMap: { [lang]: { language: 'multilingual' } },
    buildIndex(page) {
      const originalStructure = page.data.structuredData;
      const structuredData = {
        ...originalStructure,
        contents: originalStructure.contents
          .map((section) => ({ ...section, content: searchableText(section.content) }))
          .filter((section) => section.content.length > 0),
      };
      return {
        title: page.data.title,
        description: page.data.description,
        id: page.url,
        url: page.url,
        structuredData: {
          ...structuredData,
          // Old links and app copy call this section "driving" in every language.
          contents: structuredData.headings.some((heading) => heading.id === 'driving')
            ? [...structuredData.contents, { heading: 'driving', content: 'driving' }]
            : structuredData.contents,
        },
      };
    },
  });
}
