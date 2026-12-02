import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { DocsPage, DocsBody, DocsTitle, DocsDescription } from 'fumadocs-ui/page';
import { isPagePublished } from '../../../lib/publication';
import { pageMetadata } from '../../../lib/metadata';
import { source } from '../../../lib/source';
import { getMDXComponents } from '../../../mdx-components';

export const dynamicParams = false;

/** Descriptions are plain frontmatter text; show `identifiers` as code, not as backticks. */
function inlineCode(text: string | undefined): ReactNode {
  if (!text) return text;
  return text.split(/`([^`]+)`/).map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}
export function generateStaticParams() {
  return source.generateParams().filter((page) => isPagePublished(page.slug ?? []));
}
export default async function Page({ params }: { params: Promise<{ lang: string; slug?: string[] }> }) {
  const { lang, slug } = await params;
  const page = source.getPage(slug, lang);
  if (!page) notFound();
  const MDX = page.data.body;
  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{inlineCode(page.data.description)}</DocsDescription>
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
