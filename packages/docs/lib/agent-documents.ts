import { buildAgentIndex } from './agent-index';
import { DOCS_ORIGIN } from '@boardsesh/docs-links';
import type { GuideSlug } from '@boardsesh/developer-docs';
import { llms } from 'fumadocs-core/source';
import { source } from './source';
import { agentHeaders, agentPageUrl } from './agent-headers';
export { agentHeaders, guideFromDocument } from './agent-headers';
import { DEVELOPER_DOCS_PUBLICATION, isPagePublished } from './publication';
import { CodeSample } from '../components/code-sample';
import { DeveloperAccess, PublishedDeveloperLink } from '../components/developer-access';
import { ApiChangelog } from '../components/api-changelog';
import { helpComponents } from '../components/help';
import { homeComponents } from '../components/home';

const markdownComponents = {
  ...helpComponents,
  ...homeComponents,
  CodeSample,
  DeveloperAccess,
  ApiChangelog,
  PublishedDeveloperLink,
};

export const docsLlms = llms(source, {
  section: () => false,
  filter: (page) => isPagePublished(page.slugs),
  renderUrl: (item) => agentPageUrl(item.url),
  renderPage: async (page) => {
    return `# ${page.data.title}\n\nSource: ${DOCS_ORIGIN}${page.url}\n\n${await page.data.getText('processed', { components: markdownComponents })}\n`;
  },
});

export async function guideMarkdownResponse(slug: GuideSlug): Promise<Response> {
  const page = source.getPage(['developers', slug], 'en');
  if (!page || !isPagePublished(page.slugs)) {
    return new Response(null, { status: 404, headers: agentHeaders(slug) });
  }
  return new Response(await docsLlms.page(page), { headers: agentHeaders(slug) });
}

export async function agentIndex(): Promise<string> {
  return buildAgentIndex(docsLlms.index('en'), DEVELOPER_DOCS_PUBLICATION);
}
