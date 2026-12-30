// Nothing of the wizard is loaded with `video-import-wizard` off: the only ways in are the lazy imports of its route and
// of Home's card for a run.
import { expect, it } from 'vitest';
import { readMobileSources, stripComments } from '../../__tests__/source-scan';

const isWizard = (path: string) => /^src\/(components|lib\/attempts)\/import-wizard\//.test(path);

it('is imported from nowhere else', () => {
  const importers = [...readMobileSources()].flatMap(([path, source]) => {
    if (isWizard(path) || path.endsWith('.stories.tsx')) {
      return [];
    }
    const found =
      stripComments(source).match(/(?:from|import|import\(|require\()\s*'[^']*\/import-wizard\/[^']*'/g) ?? [];
    const types = stripComments(source).match(/import type [^;]*?from '[^']*\/import-wizard\/[^']*'/g) ?? [];
    return found.length > types.length ? [[path, found]] : [];
  });
  expect(importers.sort(([one], [other]) => (one < other ? -1 : 1))).toEqual([
    ['app/review-videos.tsx', [expect.stringMatching(/^import\('.*\/import-wizard\/ImportWizard'$/)]],
    [
      'src/components/home/jump-back-in/HomeImportHero.tsx',
      [expect.stringMatching(/^import\('.*\/import-wizard\/HomeRunHero'$/)],
    ],
  ]);
});
