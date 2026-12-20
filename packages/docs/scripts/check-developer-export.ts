import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { GUIDE_SECTIONS, GUIDE_SLUGS } from '@boardsesh/developer-docs';
import type { DeveloperDocsPublication } from '../lib/publication';

/** Check expected pages, not just whichever files happened to be generated. */
export async function checkDeveloperExport(output: string, publication: DeveloperDocsPublication): Promise<void> {
  const pages: { slug: string; anchors: readonly string[] }[] = [
    { slug: '', anchors: [] },
    ...GUIDE_SLUGS.map((slug) => ({ slug, anchors: GUIDE_SECTIONS[slug] })),
  ];
  for (const language of DOCS_LANGUAGES) {
    for (const { slug, anchors } of pages) {
      const route = `${language}/developers${slug ? `/${slug}` : ''}`;
      const filePath = join(output, `${route}.html`);
      if (publication === 'unavailable') {
        await assert.rejects(access(filePath), { code: 'ENOENT' }, `Unavailable developer page was exported: ${route}`);
        continue;
      }
      const html = await readFile(filePath, 'utf8');
      for (const anchor of anchors) {
        assert.ok(html.includes(`id="${anchor}"`), `${route} is missing #${anchor}`);
      }
      if (publication === 'invitation') {
        assert.match(html, /name="robots" content="noindex, follow"/, `Invitation page is indexable: ${route}`);
      } else {
        assert.doesNotMatch(
          html,
          /name="robots" content="[^"]*noindex/,
          `Open developer page is not indexable: ${route}`,
        );
      }
    }
  }
}
