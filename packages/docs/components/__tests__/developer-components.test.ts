import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PUBLIC_API_CHANGELOG } from '@boardsesh/public-api';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

const rendering = vi.hoisted(() => ({ markdown: false, published: true }));
vi.mock('fumadocs-core/server', () => ({ asMarkdown: () => rendering.markdown }));
vi.mock('../../lib/publication', () => ({
  DEVELOPER_DOCS_PUBLICATION: 'invitation',
  isPagePublished: () => rendering.published,
}));

import { ApiChangelog } from '../api-changelog';
import { PublishedDeveloperLink } from '../developer-access';

afterEach(() => {
  rendering.markdown = false;
  rendering.published = true;
});

describe('developer documentation components', () => {
  it('gives same-day contract changes distinct anchors below the parent section', () => {
    const html = renderToStaticMarkup(createElement(ApiChangelog));
    const identifiers = [...html.matchAll(/<h3 id="([^"]+)">/g)].map((match) => match[1]);
    expect(identifiers).toHaveLength(PUBLIC_API_CHANGELOG.length);
    expect(new Set(identifiers).size).toBe(identifiers.length);
    expect(html).not.toContain('<h2');
  });

  it('keeps Markdown dates at the same nested heading level', () => {
    rendering.markdown = true;
    const markdown = ApiChangelog();
    expect(typeof markdown).toBe('string');
    expect(String(markdown).match(/^### /gm)).toHaveLength(PUBLIC_API_CHANGELOG.length);
    expect(String(markdown)).not.toMatch(/^## /m);
  });

  it('hides developer access prose together with an unavailable link', () => {
    const renderLink = () =>
      renderToStaticMarkup(
        createElement(PublishedDeveloperLink, {
          href: '/en/developers',
          introduction: 'Check the developer guide for current access.',
          children: 'Read the developer docs',
        }),
      );
    expect(renderLink()).toContain('<p>Check the developer guide for current access.</p>');
    expect(renderLink()).toContain('href="/en/developers"');
    rendering.published = false;
    expect(renderLink()).toBe('');
  });
});
