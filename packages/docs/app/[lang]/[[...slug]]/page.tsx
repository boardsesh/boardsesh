import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { findNeighbour } from 'fumadocs-core/page-tree';
import type { Item } from 'fumadocs-core/page-tree';
import { DocsPage, DocsBody, DocsTitle, DocsDescription } from 'fumadocs-ui/page';
import { isPagePublished } from '../../../lib/publication';
import { pageMetadata } from '../../../lib/metadata';
import { source } from '../../../lib/source';
import { getMDXComponents } from '../../../mdx-components';

export const dynamicParams = false;

/** Descriptions are plain frontmatter text; show `identifiers` as code, not as backticks. */
function inlineCode(text: string | undefined): ReactNode {
  if (!text) {
    return text;
  }
  return text.split(/`([^`]+)`/).map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}
/** The sidebar shortens some labels ("Overview", method badges); the previous/next
 * cards sit outside that context, so they show the full page title. */
function footerItem(node: Item | undefined, lang: string) {
  if (!node) {
    return undefined;
  }
  const title = source.getNodePage(node, lang)?.data.title;
  return { name: title ?? node.name, url: node.url };
}
export function generateStaticParams() {
  return source.generateParams().filter((page) => isPagePublished(page.slug ?? []));
}
export default async function Page({ params }: { params: Promise<{ lang: string; slug?: string[] }> }) {
  const { lang, slug } = await params;
  const page = source.getPage(slug, lang);
  if (!page) {
    notFound();
  }
  const MDX = page.data.body;
  const { previous, next } = findNeighbour(source.getPageTree(lang), page.url);
  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      footer={{ items: { previous: footerItem(previous, lang), next: footerItem(next, lang) } }}
    >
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
  if (!page) {
    notFound();
  }
  return pageMetadata({ lang, slugs: page.slugs, title: page.data.title, description: page.data.description }, source);
}
