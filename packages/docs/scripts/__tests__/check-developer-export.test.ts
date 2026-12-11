import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { GUIDE_SECTIONS, GUIDE_SLUGS } from '@boardsesh/developer-docs';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { checkDeveloperExport } from '../check-developer-export';

const directories: string[] = [];
async function fixture(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'developer-export-'));
  directories.push(directory);
  return directory;
}
async function publishedFixture(): Promise<string> {
  const directory = await fixture();
  for (const language of DOCS_LANGUAGES) {
    for (const slug of ['', ...GUIDE_SLUGS]) {
      const filePath = join(directory, language, `developers${slug ? `/${slug}` : ''}.html`);
      const anchors = slug ? GUIDE_SECTIONS[slug as keyof typeof GUIDE_SECTIONS] : [];
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(
        filePath,
        '<meta name="robots" content="noindex, follow">' + anchors.map((anchor) => `<h2 id="${anchor}"></h2>`).join(''),
      );
    }
  }
  return directory;
}
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('expected developer export', () => {
  it('requires all 36 invitation pages, including translated guides', async () => {
    const directory = await publishedFixture();
    await expect(checkDeveloperExport(directory, 'invitation')).resolves.toBeUndefined();
    await rm(join(directory, 'zh-CN/developers/sync.html'));
    await expect(checkDeveloperExport(directory, 'invitation')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects a missing contract anchor even when the page and robots tag exist', async () => {
    const directory = await publishedFixture();
    await writeFile(join(directory, 'en/developers/reference.html'), '<meta name="robots" content="noindex, follow">');
    await expect(checkDeveloperExport(directory, 'invitation')).rejects.toThrow(
      'en/developers/reference is missing #contract',
    );
  });

  it('does not leave noindex on open developer pages', async () => {
    const directory = await publishedFixture();
    await expect(checkDeveloperExport(directory, 'open')).rejects.toThrow('Open developer page is not indexable');
  });

  it('requires unavailable developer pages to be absent', async () => {
    const directory = await fixture();
    await expect(checkDeveloperExport(directory, 'unavailable')).resolves.toBeUndefined();
    await mkdir(join(directory, 'en'), { recursive: true });
    await writeFile(join(directory, 'en/developers.html'), 'stale developer page');
    await expect(checkDeveloperExport(directory, 'unavailable')).rejects.toThrow(
      'Unavailable developer page was exported',
    );
  });
});
