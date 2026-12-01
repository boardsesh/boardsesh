import { isPageIndexable } from './publication';
import type { Metadata } from 'next';
import { DOCS_ORIGIN } from '@boardsesh/docs-links';
import { pageLanguageAlternates, type PageLookup } from './alternates';

export function pageMetadata(
  {
    lang,
    slugs,
    title,
    description,
  }: {
    lang: string;
    slugs: string[];
    title: string;
    description?: string;
  },
  lookup: PageLookup,
): Metadata {
  const suffix = slugs.length ? `/${slugs.join('/')}` : '';
  const url = `${DOCS_ORIGIN}/${lang}${suffix}`;
  return {
    title: `${title} | Boardsesh`,
    description,
    alternates: {
      canonical: url,
      languages: pageLanguageAlternates(slugs, lookup),
    },
    robots: { index: isPageIndexable(slugs), follow: true },
    openGraph: {
      type: 'website',
      siteName: 'Boardsesh Docs',
      title,
      description,
      url,
      images: [{ url: `${DOCS_ORIGIN}/${lang}/opengraph-image`, width: 1200, height: 630 }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [`${DOCS_ORIGIN}/${lang}/opengraph-image`] },
  };
}
