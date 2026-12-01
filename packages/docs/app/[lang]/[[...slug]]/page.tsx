import { notFound } from 'next/navigation';
import { DocsPage, DocsBody, DocsTitle, DocsDescription } from 'fumadocs-ui/page';
import { isPagePublished } from '../../../lib/publication';
import { pageMetadata } from '../../../lib/metadata';
import { source } from '../../../lib/source';
import { getMDXComponents } from '../../../mdx-components';

export const dynamicParams = false;
export function generateStaticParams() {
  return source.generateParams().filter((page) => isPagePublished(page.slug ?? []));
}
export default async function Page({ params }: { params: Promise<{ lang: string; slug?: string[] }> }) {
  const { lang, slug } = await params;
  const page = source.getPage(slug, lang);
  if (!page) notFound();
  const MDX = page.data.body;
  return (
    <DocsPage toc={page.data.toc}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string; slug?: string[] }> }) {
  const { lang, slug } = await params;
  const page = source.getPage(slug, lang);
  if (!page) notFound();
  return pageMetadata({ lang, slugs: page.slugs, title: page.data.title, description: page.data.description }, source);
}
