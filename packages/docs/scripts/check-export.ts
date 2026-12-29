import { DEVELOPER_DOCS_PUBLICATION } from '../lib/publication';
import { checkDeveloperExport } from './check-developer-export';
import { checkAgentExport } from './check-agent-export';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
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
for (const icon of manifest.icons) {
  await access(join(output, icon.src));
}
async function htmlFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isDirectory() && entry.name !== '_next') {
        return htmlFiles(join(directory, entry.name));
      } else {
        if (entry.isFile() && entry.name.endsWith('.html')) {
          return [join(directory, entry.name)];
        } else {
          return [];
        }
      }
    }),
  );
  return nested.flat();
}
let pageCount = 0;
for (const filePath of await htmlFiles(output)) {
  if (filePath.endsWith('/404.html') || filePath.includes('_not-found')) {
    continue;
  }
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
  for (const language of DOCS_LANGUAGES) {
    await access(exportedPage(language));
  }
  for (const relation of ['icon', 'apple-touch-icon', 'manifest']) {
    assert.match(html, new RegExp(`rel="${relation}"`), `Missing ${relation} link: ${filePath}`);
  }
  const pagePath = relative(output, filePath);
  if (
    DEVELOPER_DOCS_PUBLICATION === 'invitation' &&
    /^(en|es|fr|de|it|zh-CN)\/(developers(?:\/|\.html)|api\/partner(?:\/|\.html))/.test(pagePath)
  ) {
    assert.match(html, /name="robots" content="noindex, follow"/, `Invitation page is indexable: ${filePath}`);
  }
  pageCount++;
}
for (const lang of DOCS_LANGUAGES) {
  await access(join(output, `${lang}.html`));
}
await checkDeveloperExport(output, DEVELOPER_DOCS_PUBLICATION);
const originalFetch = globalThis.fetch;
const searchSizes: Record<string, number> = {};
try {
  for (const lang of DOCS_LANGUAGES) {
    const searchIndex = await readFile(join(output, 'api/search', lang), 'utf8');
    searchSizes[lang] = Buffer.byteLength(searchIndex);
    assert.doesNotMatch(
      searchIndex,
      /<\/?(?:UiLabel|Step|HelpClip|HelpWalkthrough|Screenshot|WallButtonStates|InstallLinks|SwipeDiagram)\b/,
      'Search index exposes MDX components',
    );
    // Readers download the index compressed (deploy/docs-subdomain/_headers serves it as JSON so
    // Cloudflare compresses it), so the budget is on gzip bytes; the raw cap only catches a runaway.
    const compressed = gzipSync(searchIndex).byteLength;
    assert.ok(compressed <= 448 * 1024, `${lang} search index is ${compressed} gzip bytes, over 448 KiB`);
    assert.ok(searchSizes[lang] <= 2.25 * 1024 * 1024, `${lang} search index exceeds 2.25 MiB uncompressed`);
    globalThis.fetch = async () => new Response(searchIndex, { headers: { 'Content-Type': 'application/json' } });
    const resolveQuery = () => {
      if (lang === 'zh-CN') {
        return '帮助' as const;
      }
      if (lang === 'de') {
        return 'Driving' as const;
      }
      if (lang === 'en') {
        return 'driving' as const;
      }
      return 'Boardsesh' as const;
    };
    const query = resolveQuery();
    const results = await staticClient({ from: `${DOCS_ORIGIN}/api/search/${lang}`, locale: lang }).search(query);
    assert.ok(
      results.some((result) => result.url.startsWith(`/${lang}`)),
      `${lang} static search returned no localized hit`,
    );
    assert.ok(
      results.every((result) => result.url.startsWith(`/${lang}`)),
      `${lang} search leaked another language`,
    );
    if (lang === 'en' || lang === 'de') {
      assert.ok(
        results.some((result) => result.url.includes('#driving')),
        `${lang} driving search missed its anchor`,
      );
    }
  }
} finally {
  globalThis.fetch = originalFetch;
}
for (const lang of DOCS_LANGUAGES) {
  for (const [page, anchors] of Object.entries({
    'help/board-and-bluetooth': ['driving'],
    help: ['climb-counts'],
    'help/finding-climbs': ['climb-menu', 'playlists'],
    'help/logbook': ['beta-videos'],
  })) {
    const html = await readFile(join(output, lang, `${page}.html`), 'utf8');
    for (const anchor of anchors) {
      assert.ok(html.includes(`id="${anchor}"`), `${lang}/${page} is missing #${anchor}`);
    }
  }
}
const sitemap = await readFile(join(output, 'sitemap.xml'), 'utf8');
if (DEVELOPER_DOCS_PUBLICATION !== 'open') {
  assert.doesNotMatch(sitemap, /\/(developers|api\/partner)(?:[</])/);
}
await checkAgentExport(output);
console.log(
  `Docs export verified: ${pageCount} pages, search bytes by language ${JSON.stringify(searchSizes)}, seven matching brand assets.`,
);
