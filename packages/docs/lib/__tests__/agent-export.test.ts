import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { GUIDE_SLUGS } from '@boardsesh/developer-docs';
import { pruneUnavailableGuideExports } from '../agent-export';
import { generateStaticParams } from '../../app/developers/[document]/route';

vi.mock('../publication', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../publication')>();
  return {
    ...actual,
    DEVELOPER_DOCS_PUBLICATION: 'unavailable',
    isPagePublished: (slugs: readonly string[], publication: 'unavailable' | 'invitation' | 'open' = 'unavailable') =>
      actual.isPagePublished(slugs, publication),
  };
});

vi.mock('../agent-documents', () => ({
  agentHeaders: () => ({}),
  guideFromDocument: () => undefined,
  guideMarkdownResponse: async () => new Response(null, { status: 404 }),
}));

describe('static Markdown compatibility rollback', () => {
  it('always supplies every compatibility param to Next static export', () => {
    expect(generateStaticParams()).toEqual(GUIDE_SLUGS.map((slug) => ({ document: `${slug}.md` })));
  });
  it.each(['unavailable', 'invitation', 'open'] as const)('finalizes files safely in %s', async (publication) => {
    const output = await mkdtemp(join(tmpdir(), 'boardsesh-agent-export-'));
    try {
      await mkdir(join(output, 'developers'));
      for (const slug of GUIDE_SLUGS) {
        await writeFile(join(output, 'developers', `${slug}.md`), slug);
      }
      await writeFile(join(output, 'llms.txt'), 'Help remains public');
      await pruneUnavailableGuideExports(output, publication);
      for (const slug of GUIDE_SLUGS) {
        const file = readFile(join(output, 'developers', `${slug}.md`), 'utf8');
        if (publication === 'unavailable') {
          await expect(file).rejects.toMatchObject({ code: 'ENOENT' });
        } else {
          expect(await file).toBe(slug);
        }
      }
      expect(await readFile(join(output, 'llms.txt'), 'utf8')).toBe('Help remains public');
      await pruneUnavailableGuideExports(output, publication);
    } finally {
      await rm(output, { recursive: true, force: true });
    }
  });
});
