import { DOCS_ORIGIN } from '@boardsesh/docs-links';
import { GUIDE_SLUGS, type GuideSlug } from '@boardsesh/developer-docs';

export function guideFromDocument(document: string): GuideSlug | undefined {
  return GUIDE_SLUGS.find((slug) => document === `${slug}.md`);
}

export function agentHeaders(path = ''): HeadersInit {
  return {
    'Content-Type': path ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
    'X-Robots-Tag': 'noindex, follow',
    Link: `<${DOCS_ORIGIN}/en${path ? `/developers/${path}` : ''}>; rel="canonical"`,
  };
}

const guidePagePattern = new RegExp(`^/en/developers/(${GUIDE_SLUGS.join('|')})(?:\\.md)?$`);

export function agentPageUrl(path: string): string {
  const guide = guidePagePattern.exec(path);
  return `${DOCS_ORIGIN}${guide ? `/developers/${guide[1]}.md` : path.replace(/\.md$/, '')}`;
}
