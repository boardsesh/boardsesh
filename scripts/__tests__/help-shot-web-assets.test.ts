import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps help images used by website guides available without the CDN', () => {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const guideAssets = readFileSync(
    resolve(repoRoot, 'packages/web/app/components/app-guides/app-guide-assets.ts'),
    'utf8',
  );
  const helpImages = [...guideAssets.matchAll(/src:\s*['"](?<path>\/images\/help\/[^'"]+)['"]/g)];
  expect(helpImages.length).toBeGreaterThan(0);
  for (const helpImage of helpImages) {
    const logicalPath = helpImage.groups?.path;
    expect(logicalPath).toBeDefined();
    expect(existsSync(resolve(repoRoot, `packages/web/public${logicalPath}`)), logicalPath).toBe(true);
  }
});
