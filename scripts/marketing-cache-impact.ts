import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'vite/rolldown/utils';
import { MARKETING_ROUTES } from '../packages/web/app/lib/marketing-page-cache.ts';

type Route = (typeof MARKETING_ROUTES)[number];
const app = 'packages/web/app';
const catalogs = 'packages/shared/i18n/locales/';

function pageRoot({ path, locale }: Route) {
  if (path === '/') {
    return locale === 'en-US' ? '(marketing)' : '(localized-home)/[board_name]';
  }
  if (path.startsWith('/apps/')) {
    return '(marketing)/apps/[slug]';
  }
  if (path === '/apps' || path.startsWith('/compare/')) {
    return '(marketing)' + path;
  }
  return '(site)' + path;
}

function entryPoints(route: Route) {
  let directory = join(app, pageRoot(route));
  const files = [join(directory, 'page.tsx')];
  while (directory !== app) {
    const layout = join(directory, 'layout.tsx');
    if (existsSync(layout)) {
      files.push(layout);
    }
    directory = dirname(directory);
  }
  return files;
}

// Follow the renderer rather than treating a deploy SHA as an HTML dependency.
// Workspace exports point at source files. Resolve them from the checkout:
// the asset publisher installs the root toolchain only, without the web app.
function workspaceEntries() {
  const entries = new Map<string, string>();
  for (const manifest of globSync(['packages/*/package.json', 'packages/shared/*/package.json'])) {
    const { name, main, exports } = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!name?.startsWith('@boardsesh/')) {
      continue;
    }
    if (main) {
      entries.set(name, join(dirname(manifest), main));
    }
    for (const [subpath, target] of Object.entries(exports ?? {})) {
      if (!subpath.startsWith('.') || !target) {
        continue;
      }
      const file = typeof target === 'string' ? target : (target as { default?: string }).default;
      if (file) {
        entries.set(name + subpath.slice(1), join(dirname(manifest), file));
      }
    }
  }
  return entries;
}

function buildSourceGraph() {
  const entries = workspaceEntries();
  const imports = new Map<string, string[]>();
  function resolveImport(parent: string, specifier: string) {
    let base = entries.get(specifier);
    if (specifier.startsWith('.')) {
      base = join(dirname(parent), specifier);
    }
    if (specifier.startsWith('@/')) {
      const pathname = specifier
        .slice(2)
        .replace(/^c\//, 'app/components/')
        .replace(/^lib\//, 'app/lib/');
      base = join('packages/web', pathname);
    }
    if (!base) {
      return;
    }
    const stem = base.replace(/\.js$/, '');
    return [stem + '.ts', stem + '.tsx', stem + '/index.ts', stem + '/index.tsx', base].find(existsSync);
  }

  function dependencies(file: string): string[] {
    const known = imports.get(file);
    if (known) {
      return known;
    }
    if (!/\.[cm]?[tj]sx?$/.test(file)) {
      return [];
    }
    const source = readFileSync(file, 'utf8');
    const { module, errors } = parseSync(file, source);
    if (errors.length) {
      throw new Error('Could not trace marketing dependency ' + file);
    }
    const specifiers = [
      ...module.staticImports
        .filter(({ entries }) => !entries.length || entries.some((item) => !item.isType))
        .map((item) => item.moduleRequest.value),
      ...module.staticExports.flatMap((item) =>
        item.entries.flatMap((entry) => (!entry.isType && entry.moduleRequest ? [entry.moduleRequest.value] : [])),
      ),
      ...module.dynamicImports.map(({ moduleRequest }) => source.slice(moduleRequest.start + 1, moduleRequest.end - 1)),
    ];
    const children = specifiers.map((specifier) => resolveImport(file, specifier)).filter((file) => file !== undefined);
    imports.set(file, children);
    return children;
  }

  return (route: Route) => {
    const visited = new Set(entryPoints(route));
    for (const file of visited) {
      for (const child of dependencies(file)) {
        visited.add(child);
      }
    }
    return visited;
  };
}

// A website translation can serve several pages, e.g. the spray CTA appears
// on the home, boards and gym owner pages. Unknown copy falls back to all
// website consumers until it is assigned explicitly.
export const websiteSections = new Map([
  [
    '/',
    `sprayTitle sprayLead sprayRoute photoGuide homeSprayPhotoAlt sprayNoLights
    buildPlans boardChoices wallCard appGuidesLink importTitle importBody importLink
    trust proofNote runWall gymCard gymBody claimGym forGymsTitle partnerCard
    partnerBody contact directorySearchLabel directorySearch browseDirectory`.split(/\s+/),
  ],
  [
    '/boards',
    `boardsTitle boardsLead boardsDescription findGyms sprayLabel
    browseLayoutClimbs boardLayoutAlt browseLayoutClimbsForBoard sprayGalleryAlt
    sprayGalleryCaption previousLayouts nextLayouts boardAppGuideLink sprayComparisonLink
    findSprayWall sprayRoute freeApp importLink`.split(/\s+/),
  ],
  [
    '/for-gyms',
    `forGymsTitle forGymsLead claimGym membersTitle membersBody compatibility
    staffTitle staffBody kioskTitle kioskBody privacyTitle privacyBody partnerTitle
    partnerBody contact sprayLead sprayRoute`.split(/\s+/),
  ],
  ['/bring-your-logbook', ['boardAppGuideLink']],
  ['/spraywalls/find', ['sprayDirectory', 'sprayRoute', 'compatibility']],
]);
const knownWebsiteSections = new Set([...websiteSections.values()].flat());

// Catalogs load through a template import. Use the document language and
// namespace, distinguishing the independent copy sections of shared catalogs.
function usesCopy({ path }: Route, namespace: string, section: string) {
  const guide = path.startsWith('/apps') || path.startsWith('/compare/');
  if (namespace === 'appGuides') {
    const id = path === '/apps' ? 'hub' : path.split('/').at(-1);
    return guide && (!section.startsWith('pages.') || section === 'pages.' + id);
  }
  if (namespace === 'marketing') {
    if (section === 'support' || section.startsWith('home.')) {
      // HomeSupportBlock reuses support's links. Only the three store button
      // labels in the home hero are reused by other install surfaces.
      return (
        path === '/' ||
        (section === 'home.hero' &&
          (guide || path === '/boards' || path === '/bring-your-logbook' || path.startsWith('/gyms')))
      );
    }
    // The edge keeps neither of these pages.
    if (['metadata.support', 'videoRules', 'metadata.videoRules'].includes(section)) {
      return false;
    }
    if (section === 'funding') {
      return ['/', '/about', '/legal', '/privacy'].includes(path);
    }
    if (section === 'trust' || section === 'preview') {
      return ['/', '/about'].includes(path);
    }
    for (const slug of ['about', 'legal', 'privacy']) {
      if (section === slug || section === 'metadata.' + slug) {
        return path === '/' + slug;
      }
    }
    return true;
  }
  if (namespace === 'common') {
    return section !== 'mobile';
  }
  if (namespace === 'consent') {
    return true;
  }
  if (namespace === 'aurora') {
    return path === '/bring-your-logbook';
  }
  if (namespace === 'gyms') {
    // Gym pages serialize the entire catalog via I18nProvider. The homepage
    // uses only facet chips and the spray directory sends a smaller projection.
    return (
      path.startsWith('/gyms') ||
      (path === '/' && section === 'facets') ||
      (path === '/spraywalls/find' &&
        ['breadcrumb', 'pagination', 'places', 'search', 'nearMe', 'map', 'filters'].includes(section))
    );
  }
  if (namespace === 'website') {
    const sections = websiteSections.get(path);
    return !!sections && (!knownWebsiteSections.has(section) || sections.includes(section));
  }
  return namespace === 'auth' && !guide && path !== '/';
}

function sections(source: string) {
  const result = new Map<string, string>();
  for (const [key, contents] of Object.entries(JSON.parse(source))) {
    if ((key === 'pages' || key === 'metadata' || key === 'home') && contents && typeof contents === 'object') {
      for (const [slug, section] of Object.entries(contents)) {
        result.set(key + '.' + slug, JSON.stringify(section));
      }
    } else {
      result.set(key, JSON.stringify(contents));
    }
  }
  return result;
}

export function changedMarketingTags(changedFiles: string[], previousCatalog: (file: string) => string) {
  const files = new Set(changedFiles);
  const copy = changedFiles.flatMap((file) => {
    if (!file.startsWith(catalogs) || !file.endsWith('.json')) {
      return [];
    }
    const [locale, namespace] = file.slice(catalogs.length, -5).split('/');
    const before = sections(previousCatalog(file));
    const after = sections(existsSync(file) ? readFileSync(file, 'utf8') : '{}');
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter((section) => before.get(section) !== after.get(section))
      .map((section) => ({ locale, namespace, section }));
  });
  if (files.has(app + '/lib/marketing-page-cache.ts')) {
    return MARKETING_ROUTES.map((route) => route.tag);
  }
  const trace = buildSourceGraph();
  const affected = new Set<string>();
  const roots = new Map<string, Set<string>>();
  for (const route of MARKETING_ROUTES) {
    const root = pageRoot(route);
    if (!roots.has(root)) {
      roots.set(root, trace(route));
    }
    if (
      [...files].some((file) => roots.get(root)?.has(file)) ||
      copy.some(({ locale, namespace, section }) => locale === route.locale && usesCopy(route, namespace, section))
    ) {
      affected.add(route.tag);
    }
  }
  return [...affected];
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.env.GITHUB_OUTPUT;
  const live = process.env.LIVE_WEB_RELEASE ?? '';
  if (!output || !/^[a-f0-9]{40}$/.test(live)) {
    throw new Error('Missing previous web release or output');
  }
  // A hold can leave the web release older than the workflow baseline. A failed
  // post-deploy purge can leave it newer. Cover both on a retry.
  const tags = new Set<string>();
  for (const base of new Set([live, process.env.DEPLOYMENT_BASE_SHA].filter(Boolean))) {
    if (!base || !/^[a-f0-9]{40}$/.test(base)) {
      throw new Error('Invalid marketing diff base');
    }
    git('fetch', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', base);
    const changed = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--', 'packages')
      .split('\0')
      .filter(Boolean);
    const added = new Set(
      git('diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', base, 'HEAD', '--', catalogs).split('\0'),
    );
    const impacted = changedMarketingTags(changed, (file) =>
      added.has(file) ? '{}' : git('-c', 'remote.origin.promisor=true', 'show', base + ':' + file),
    );
    for (const tag of impacted) {
      tags.add(tag);
    }
  }
  console.log('Changed marketing documents', tags.size);
  appendFileSync(output, 'tags=' + JSON.stringify([...tags]) + '\n');
}
