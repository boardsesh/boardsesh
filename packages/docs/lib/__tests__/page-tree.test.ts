import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { loader, PathUtils } from 'fumadocs-core/source';
import type { Folder, Node, Root } from 'fumadocs-core/page-tree';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { docsLoaderOptions, publishedFiles } from '../docs-loader';
import type { DeveloperDocsPublication } from '../publication';

/**
 * Builds the sidebar the site builds, from the checked-in content. A missing or stale
 * meta.<locale>.json drops pages from one language's sidebar without any build error
 * (fallbackLanguage is null), and the '../faq' and '...../api' entries rely on
 * Fumadocs resolving '..' in meta paths. Both break silently, so both are pinned here.
 */
const CONTENT_ROOT = join(import.meta.dirname, '../../content/docs');

type ContentFile =
  | { type: 'page'; path: string; data: { title: string } }
  | { type: 'meta'; path: string; data: Record<string, unknown> };

function contentFiles(directory: string): ContentFile[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry): ContentFile[] => {
    const absolutePath = join(directory, entry.name);
    // Operation pages are generated and gitignored; stand-ins below take their place.
    if (entry.isDirectory()) {
      return entry.name === 'operations' ? [] : contentFiles(absolutePath);
    }
    const path = relative(CONTENT_ROOT, absolutePath).split(sep).join('/');
    const text = readFileSync(absolutePath, 'utf8');
    if (entry.name.endsWith('.json')) {
      return [{ type: 'meta', path, data: JSON.parse(text) }];
    }
    if (!entry.name.endsWith('.mdx')) {
      return [];
    }
    const title = /^title: (".*")$/m.exec(text)?.[1];
    if (!title) {
      throw new Error(`${path} has no title`);
    }
    return [{ type: 'page', path, data: { title: JSON.parse(title) } }];
  });
}

/** One page per generated reference, named the way scripts/generate-api.ts names them. */
const GENERATED_OPERATIONS: ContentFile[] = (['rest', 'partner'] as const).flatMap((reference) =>
  DOCS_LANGUAGES.map((language): ContentFile => ({
    type: 'page',
    path: `api/${reference}/operations/get-v1-example${language === 'en' ? '' : `.${language}`}.mdx`,
    data: { title: 'Read an example (GET /v1/example)' },
  })),
);
const FILES = [...contentFiles(CONTENT_ROOT), ...GENERATED_OPERATIONS];

function buildSource(publication: DeveloperDocsPublication) {
  return loader({ ...docsLoaderOptions, source: { files: publishedFiles(FILES, publication) } });
}

const source = buildSource('open');

/** Every URL a reader could open before the sidebar was split, without the locale prefix. */
const CURRENT_PATHS = [
  '',
  'help',
  'help/board-and-bluetooth',
  'help/fix-boards-and-gyms',
  'help/finding-climbs',
  'help/logbook',
  'help/sessions',
  'help/spray-walls',
  'help/workouts',
  'help/account',
  'help/privacy',
  'help/add-a-board',
  'help/claim-your-gym',
  'help/run-your-gym',
  'help/share-your-gym',
  'help/gym-boards',
  'help/gym-wall-displays',
  'help/run-a-comp',
  'help/build-plans',
  'help/wall-devices',
  'help/wall-device-holds',
  'faq',
  'developers',
  'developers/auth',
  'developers/sync',
  'developers/webhooks',
  'developers/workouts',
  'developers/errors',
  'developers/reference',
  'developers/changelog',
  'api',
  'api/rest',
  'api/rest/operations/get-v1-example',
  'api/partner',
  'api/partner/operations/get-v1-example',
  'api/graphql',
];

function localPath(url: string, language: string): string {
  return url === `/${language}` ? '' : url.slice(`/${language}/`.length);
}

function pageUrls(nodes: Node[]): string[] {
  return nodes.flatMap((node) => {
    if (node.type === 'page') {
      return [node.url];
    }
    if (node.type === 'folder') {
      return [...(node.index ? [node.index.url] : []), ...pageUrls(node.children)];
    }
    return [];
  });
}

function folder(nodes: Node[], path: string): Folder {
  const found = nodes.find((node): node is Folder => node.type === 'folder' && node.$ref?.folder === path);
  if (!found) {
    throw new Error(`No ${path} folder`);
  }
  return found;
}

/** Pages by path, separators as '---', folders as [path]. */
function outline(nodes: Node[], language: string): string[] {
  return nodes.map((node) => {
    if (node.type === 'page') {
      return localPath(node.url, language);
    }
    if (node.type === 'separator') {
      return '---';
    }
    return `[${node.$ref?.folder}]`;
  });
}

function separators(nodes: Node[]): unknown[] {
  return nodes.filter((node) => node.type === 'separator').map((node) => node.name);
}

describe('docs sidebar tabs', () => {
  const tree = (language: string): Root => source.getPageTree(language);

  it.each(DOCS_LANGUAGES)('%s has exactly the Help and Developers root folders', (language) => {
    const { children } = tree(language);
    expect(children.map((node) => node.type === 'folder' && [node.$ref?.folder, node.root])).toEqual([
      ['help', true],
      ['developers', true],
    ]);
  });

  it.each(DOCS_LANGUAGES)('%s lists the Help pages, then the FAQ', (language) => {
    const help = folder(tree(language).children, 'help');
    expect(help.defaultOpen).toBe(true);
    expect(outline(help.children, language)).toEqual([
      'help',
      '---',
      'help/board-and-bluetooth',
      'help/fix-boards-and-gyms',
      'help/finding-climbs',
      'help/logbook',
      'help/sessions',
      'help/workouts',
      'help/account',
      'help/privacy',
      'faq',
      '---',
      '[help/(your-wall)]',
      '[help/(gyms)]',
    ]);
  });

  it.each(DOCS_LANGUAGES)(
    '%s groups owner and builder pages in collapsed, translated folders with flat URLs',
    (language) => {
      const help = folder(tree(language).children, 'help');
      const english = folder(tree('en').children, 'help');
      const groups: Array<[string, string[]]> = [
        [
          'help/(your-wall)',
          ['help/add-a-board', 'help/spray-walls', 'help/build-plans', 'help/wall-devices', 'help/wall-device-holds'],
        ],
        [
          'help/(gyms)',
          [
            'help/claim-your-gym',
            'help/run-your-gym',
            'help/share-your-gym',
            'help/gym-boards',
            'help/gym-wall-displays',
            'help/run-a-comp',
          ],
        ],
      ];
      for (const [group, pages] of groups) {
        const node = folder(help.children, group);
        expect(node.defaultOpen, group).toBe(false);
        expect(node.index, group).toBeUndefined();
        expect(pageUrls(node.children).map((url) => localPath(url, language))).toEqual(pages);
        expect(typeof node.name === 'string' && node.name.length > 0).toBe(true);
        if (language !== 'en') {
          expect(node.name).not.toBe(folder(english.children, group).name);
        }
      }
    },
  );

  it.each(DOCS_LANGUAGES)('%s lists the guides, then the API reference, under Developers', (language) => {
    const developers = folder(tree(language).children, 'developers');
    expect(outline(developers.children, language)).toEqual([
      'developers',
      'developers/auth',
      'developers/sync',
      'developers/webhooks',
      'developers/workouts',
      'developers/errors',
      'developers/reference',
      'developers/changelog',
      '---',
      'api',
      '[api/rest]',
      '[api/partner]',
      'api/graphql',
    ]);
  });

  it.each(DOCS_LANGUAGES)('%s starts both generated API references collapsed', (language) => {
    const developers = folder(tree(language).children, 'developers');
    for (const reference of ['api/rest', 'api/partner']) {
      const node = folder(developers.children, reference);
      expect(node.defaultOpen).toBe(false);
      expect(pageUrls(node.children).map((url) => localPath(url, language))).toEqual([
        reference,
        `${reference}/operations/get-v1-example`,
      ]);
    }
  });

  it.each(DOCS_LANGUAGES)('%s gives every row in a tab its own label', (language) => {
    // Two "Overview" rows (developers and api) once sat in the same Developers list.
    for (const tab of ['help', 'developers']) {
      const names = folder(tree(language).children, tab)
        .children.filter((node) => node.type !== 'separator')
        .map((node) => node.name);
      expect(names.every((name) => typeof name === 'string')).toBe(true);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it.each(DOCS_LANGUAGES)('%s keeps developer and API pages out of the Help tab', (language) => {
    const { children } = tree(language);
    const help = pageUrls(folder(children, 'help').children);
    const developers = pageUrls(folder(children, 'developers').children);
    expect(help.filter((url) => /^\/[^/]+\/(developers|api)(\/|$)/.test(url))).toEqual([]);
    expect(developers.filter((url) => /^\/[^/]+\/(help|faq)(\/|$)/.test(url))).toEqual([]);
  });

  it.each(DOCS_LANGUAGES)('%s still serves every current URL from the sidebar', (language) => {
    const { children, fallback } = tree(language);
    const sidebar = pageUrls(children);
    expect(fallback && pageUrls(fallback.children)).toEqual([`/${language}`]);
    for (const path of CURRENT_PATHS) {
      const url = path ? `/${language}/${path}` : `/${language}`;
      expect(source.getPage(path ? path.split('/') : [], language)?.url).toBe(url);
      if (path) {
        expect(sidebar).toContain(url);
      }
    }
    expect(new Set([...sidebar, `/${language}`])).toEqual(new Set(source.getPages(language).map((page) => page.url)));
  });

  it.each(DOCS_LANGUAGES.filter((language) => language !== 'en'))('%s has the same pages as English', (language) => {
    const paths = (lang: string) => {
      const { children, fallback } = tree(lang);
      return [...pageUrls(children), ...pageUrls(fallback?.children ?? [])].map((url) => localPath(url, lang)).sort();
    };
    expect(paths(language)).toEqual(paths('en'));
  });

  it.each(DOCS_LANGUAGES.filter((language) => language !== 'en'))('%s translates the tab labels', (language) => {
    const labels = (lang: string) => {
      const { children } = tree(lang);
      return [folder(children, 'help'), folder(children, 'developers')].flatMap((node) => [
        node.name,
        node.description,
        ...separators(node.children),
      ]);
    };
    const english = labels('en');
    expect(english).toEqual([
      'Help',
      'Guides for climbers, board owners, gyms and builders',
      'Climbers',
      'Owners and builders',
      'Developers',
      "Connect an app to a climber's logbook, plus the API reference",
      'API reference',
    ]);
    labels(language).forEach((label, index) => {
      expect(typeof label === 'string' && label.length > 0).toBe(true);
      expect(label).not.toBe(english[index]);
    });
  });

  it('resolves the .. entries that pull the FAQ and the API reference into their tabs', () => {
    // help/meta.json lists '../faq'; developers/meta.json lists '...../api' ('...' + '../api').
    expect(PathUtils.joinPath('help', '../faq')).toBe('faq');
    expect(PathUtils.joinPath('developers', '../api')).toBe('api');
  });

  it('falls back to a plain API folder when developer docs are unavailable', () => {
    const unavailable = buildSource('unavailable');
    for (const language of DOCS_LANGUAGES) {
      const { children, fallback } = unavailable.getPageTree(language);
      expect(children.map((node) => node.type === 'folder' && [node.$ref?.folder, node.root])).toEqual([
        ['help', true],
        ['api', true],
      ]);
      const urls = pageUrls(children).map((url) => localPath(url, language));
      expect(urls.filter((path) => /^(developers|api\/partner)(\/|$)/.test(path))).toEqual([]);
      expect(urls).toEqual(expect.arrayContaining(['faq', 'api', 'api/rest', 'api/graphql']));
      expect(fallback && pageUrls(fallback.children)).toEqual([`/${language}`]);
    }
  });
});
