import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { pageLanguageAlternates } from '../lib/alternates';
import { staticClient } from 'fumadocs-core/search/client/orama-static';
import { DOCS_ORIGIN, DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { STATIC_SHELL_ASSET_OBJECT_KEYS } from '@boardsesh/static-assets/shell';

const output = resolve('out');
await access(join(output, '404.html'));
for (const assetPath of Object.keys(STATIC_SHELL_ASSET_OBJECT_KEYS)) {
  const sourceDirectory = assetPath === '/favicon.ico' || assetPath === '/icon.png' ? '../web/app' : '../web/public';
  assert.deepEqual(
    await readFile(join(output, assetPath)),
    await readFile(join(sourceDirectory, assetPath)),
    `Brand bytes differ: ${assetPath}`,
  );
}
const manifest = JSON.parse(await readFile(join(output, 'manifest.webmanifest'), 'utf8')) as {
  icons: { src: string }[];
};
for (const icon of manifest.icons) await access(join(output, icon.src));
async function htmlFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) =>
      entry.isDirectory() && entry.name !== '_next'
        ? htmlFiles(join(directory, entry.name))
        : entry.isFile() && entry.name.endsWith('.html')
          ? [join(directory, entry.name)]
          : [],
    ),
  );
  return nested.flat();
}
let pageCount = 0;
for (const filePath of await htmlFiles(output)) {
  if (filePath.endsWith('/404.html') || filePath.includes('_not-found')) continue;
  const html = await readFile(filePath, 'utf8');
  assert.match(html, /<h1\b/, `Missing h1: ${filePath}`);
  assert.match(html, /rel="canonical" href="https:\/\/docs\.boardsesh\.com\//, `Missing canonical: ${filePath}`);
  const [, ...slugs] = relative(output, filePath)
    .split(sep)
    .join('/')
    .replace(/\.html$/, '')
    .split('/');
  const exportedPage = (language: string) => join(output, `${[language, ...slugs].join('/')}.html`);
  const expectedAlternates = pageLanguageAlternates(slugs, {
    getPage: (_slugs, language) => existsSync(exportedPage(language)),
  });
  const alternateLinks = [
    ...html.matchAll(/<link\b(?=[^>]*\brel="alternate")(?=[^>]*\bhrefLang="([^"]+)")(?=[^>]*\bhref="([^"]+)")[^>]*>/g),
  ];
  assert.equal(
    alternateLinks.length,
    Object.keys(expectedAlternates).length,
    `Duplicate or missing alternate: ${filePath}`,
  );
  assert.deepEqual(
    Object.fromEntries(alternateLinks.map((match) => [match[1], match[2]])),
    expectedAlternates,
    `Alternates do not match exported translations: ${filePath}`,
  );
  for (const [, , href] of alternateLinks) {
    const alternate = new URL(href);
    assert.equal(alternate.origin, DOCS_ORIGIN, `Alternate has another origin: ${href}`);
    await access(join(output, `${alternate.pathname.slice(1)}.html`));
  }
  // Content releases still require translation parity independently of hreflang correctness.
  for (const language of DOCS_LANGUAGES) await access(exportedPage(language));
  for (const relation of ['icon', 'apple-touch-icon', 'manifest'])
    assert.match(html, new RegExp(`rel="${relation}"`), `Missing ${relation} link: ${filePath}`);
  pageCount++;
}
for (const lang of DOCS_LANGUAGES) await access(join(output, `${lang}.html`));
const searchIndex = await readFile(join(output, 'api/search'), 'utf8');
const exportedIndex: unknown = JSON.parse(searchIndex);
assert.ok(exportedIndex && typeof exportedIndex === 'object');
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => new Response(searchIndex, { headers: { 'Content-Type': 'application/json' } });
  const results = await staticClient({ from: `${DOCS_ORIGIN}/api/search`, locale: 'zh-CN' }).search('帮助');
  assert.ok(
    results.some((result) => result.url.startsWith('/zh-CN')),
    'Chinese search did not return a Chinese page',
  );
} finally {
  globalThis.fetch = originalFetch;
}
console.log(
  `Docs export verified: ${pageCount} pages, ${Buffer.byteLength(searchIndex)} search bytes, seven matching brand assets.`,
);
