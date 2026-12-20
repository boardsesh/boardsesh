import { createElement } from 'react';
import { describe, expect, it } from 'vite-plus/test';
import { renderToMarkdown } from 'fumadocs-core/server';
import { CODE_SAMPLES, GUIDE_SLUGS } from '@boardsesh/developer-docs';
import { CodeSample } from '../../components/code-sample';
import { DeveloperAccess } from '../../components/developer-access';
import { DEVELOPER_DOCS_PUBLICATION } from '../publication';
import { agentHeaders, agentPageUrl, guideFromDocument } from '../agent-headers';

describe('agent document compatibility', () => {
  it('recognizes exactly the five public Markdown guide names', () => {
    for (const slug of GUIDE_SLUGS) {
      expect(guideFromDocument(`${slug}.md`)).toBe(slug);
    }
    for (const document of ['auth', 'apps.md', '../auth.md', 'auth.md?lang=de', 'AUTH.md']) {
      expect(guideFromDocument(document)).toBeUndefined();
    }
  });

  it('links every guide to its built Markdown twin in either Fumadocs index mode', () => {
    for (const slug of GUIDE_SLUGS) {
      const target = `https://docs.boardsesh.com/developers/${slug}.md`;
      expect(agentPageUrl(`/en/developers/${slug}`)).toBe(target);
      expect(agentPageUrl(`/en/developers/${slug}.md`)).toBe(target);
    }
    expect(agentPageUrl('/en/help.mdx')).toBe('https://docs.boardsesh.com/en/help.mdx');
    expect(agentPageUrl('/en/help.md')).toBe('https://docs.boardsesh.com/en/help');
  });

  it('gives Markdown files a canonical English HTML URL and noindex', () => {
    for (const slug of GUIDE_SLUGS) {
      const headers = new Headers(agentHeaders(slug));
      expect(headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(headers.get('x-robots-tag')).toBe('noindex, follow');
      expect(headers.get('link')).toBe(`<https://docs.boardsesh.com/en/developers/${slug}>; rel="canonical"`);
    }
    expect(new Headers(agentHeaders()).get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('renders the actual shared requests rather than MDX component placeholders', async () => {
    for (const id of Object.keys(CODE_SAMPLES) as (keyof typeof CODE_SAMPLES)[]) {
      const markdown = await renderToMarkdown(createElement(CodeSample, { id }));
      expect(markdown).toContain(CODE_SAMPLES[id]);
      expect(markdown).not.toContain('<CodeSample');
    }
  });

  it('keeps the current publication notice in agent text', async () => {
    const markdown = await renderToMarkdown(
      createElement(DeveloperAccess, { invitation: 'Registration is invite-only.', open: 'Register an app.' }),
    );
    expect(markdown).toBe(
      DEVELOPER_DOCS_PUBLICATION === 'invitation' ? 'Registration is invite-only.' : 'Register an app.',
    );
  });
});
