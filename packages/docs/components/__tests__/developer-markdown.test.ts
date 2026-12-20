import { createElement } from 'react';
import { renderToMarkdown } from 'fumadocs-core/server';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

const publication = vi.hoisted(() => ({ mode: 'invitation' as 'unavailable' | 'invitation' | 'open' }));
vi.mock('../../lib/publication', () => ({
  get DEVELOPER_DOCS_PUBLICATION() {
    return publication.mode;
  },
  isPagePublished: () => publication.mode !== 'unavailable',
}));

import { DeveloperAccess, PublishedDeveloperLink } from '../developer-access';

afterEach(() => {
  publication.mode = 'invitation';
});

describe('developer components with the real Markdown renderer', () => {
  it.each(['invitation', 'open'] as const)('renders the published introduction and link in %s mode', async (mode) => {
    publication.mode = mode;
    const markdown = await renderToMarkdown(
      createElement(PublishedDeveloperLink, {
        href: '/en/developers',
        introduction: 'Check the developer guide for current access.',
        children: 'Read the developer docs',
      }),
    );
    expect(markdown).toContain('Check the developer guide for current access.');
    expect(markdown).toContain('[Read the developer docs](/en/developers)');
    expect(markdown).not.toContain('<PublishedDeveloperLink');
  });

  it('omits unavailable link props instead of serializing raw JSX', async () => {
    publication.mode = 'unavailable';
    const markdown = await renderToMarkdown(
      createElement(PublishedDeveloperLink, {
        href: '/en/developers',
        introduction: 'Check the developer guide for current access.',
        children: 'Read the developer docs',
      }),
    );
    expect(markdown.trim()).toBe('');
  });

  it('opts into Markdown before either access-notice early return', async () => {
    publication.mode = 'unavailable';
    const unavailable = await renderToMarkdown(
      createElement(DeveloperAccess, {
        invitation: 'Invitation details that must remain unavailable.',
        open: 'Registration details that must remain unavailable.',
      }),
    );
    expect(unavailable.trim()).toBe('');
    publication.mode = 'invitation';
    const noBody = await renderToMarkdown(createElement(DeveloperAccess, { invitation: '' }));
    expect(noBody.trim()).toBe('');
  });
});
