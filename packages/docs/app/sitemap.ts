import type { MetadataRoute } from 'next';
import { DOCS_ORIGIN, DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { source } from '../lib/source';
import { pageLanguageAlternates } from '../lib/alternates';
export const dynamic = 'force-static';
export default function sitemap(): MetadataRoute.Sitemap {
  return DOCS_LANGUAGES.flatMap((lang) =>
    source.getPages(lang).map((page) => {
      return {
        url: `${DOCS_ORIGIN}${page.url}`,
        lastModified: page.data.lastModified,
        alternates: {
          languages: pageLanguageAlternates(page.slugs, source),
        },
      };
    }),
  );
}
