import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { MOBILE_ROOT, openingTags, readMobileSources, stripComments } from './source-scan';

// On a sheet, a modal route or a flow step, the way out (Close, Cancel, Not now,
// Back) goes in the top bar's leading slot and the one primary action (Done,
// Save, Connect, Try again) in its trailing slot. Nothing that dismisses or
// commits sits in the body, where a short text leaves it floating halfway down a
// tall sheet. See docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
//
// A source scan, cheap on purpose: it reads every `<Button` in a file that
// renders a ModalSheet / Sheet, or that a modal route renders (the route file
// and the files it imports, two levels deep), and fails when the button's title
// resolves in en-US to one of the words below. A literal title and a literal
// `t('key')` are resolved; a computed title is not.

/** The labels that dismiss or commit. A title equal to one, or starting with one and a space, is a hit. */
const DISMISS_OR_COMMIT = ['done', 'cancel', 'close', 'save', 'continue', 'connect', 'not now', 'got it', 'try again'];

/**
 * Files allowed a body button with one of those labels. Shrink-only: a file
 * that no longer has one must leave the list. Each line says why.
 */
const BODY_ACTION_ALLOWLIST = new Map<string, string>([
  // An inline "Try again" right under the load error it answers, on a page or a
  // list rather than as the sheet's own action.
  ['app/boards/index.tsx', 'retry under a list load error'],
  ['app/(tabs)/record/summary.tsx', 'retry under a summary load error'],
  ['src/components/board-discovery/ExistingWallsSheet.tsx', 'retry under the wall check error'],
  ['src/components/board-discovery/InRangeSection.tsx', 'retry under a list section error'],
  ['src/components/board-discovery/NearbySearchStatus.tsx', 'retry under a list search error'],
  ['src/components/gym-directory/GymGradeComparisonPanel.tsx', 'retry under the panel and picker load errors'],
  ['src/components/integrations/SessionShareCardSheetView.tsx', 'retry under the error that replaced the card'],
  // A card on a scrolling page, not a sheet: Not now dismisses the card only.
  ['src/components/location/LocationAskCard.tsx', 'card on a scrolling page'],
  // "Cancel request" withdraws a pending access request: content, not a way out.
  ['src/components/board-discovery/FriendBoardAccessSheet.tsx', 'Cancel request is an action on the request'],
  // Dev builds only: the inline add-server prompt of the Metro server switcher.
  ['src/components/DevServerSwitcherScreen.tsx', 'dev-only inline prompt'],
]);

const LABEL_LIMIT = 200;

type Catalog = Record<string, unknown>;

const LOCALES_DIR = join(MOBILE_ROOT, '../shared/i18n/locales/en-US');
const CATALOGS = new Map<string, Catalog>(
  readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file.replace(/\.json$/, ''), JSON.parse(readFileSync(join(LOCALES_DIR, file), 'utf8')) as Catalog]),
);

function lookup(namespace: string, key: string): string | null {
  let node: unknown = CATALOGS.get(namespace);
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') {
      return null;
    }
    node = (node as Catalog)[part];
  }
  return typeof node === 'string' ? node : null;
}

/** The namespaces a file's `t` can read: every `useTranslation('ns')` / `useTranslation(['ns'])` in it. */
function namespacesOf(code: string): string[] {
  const found = [...code.matchAll(/useTranslation\(\s*\[?\s*['"]([\w-]+)['"]/g)].map((match) => match[1]);
  return found.length > 0 ? found : ['common'];
}

/** What a `<Button` reads, in en-US, or null when the scan can't tell. */
function buttonLabel(tag: string, namespaces: readonly string[]): string | null {
  const literal = /\stitle\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*['"]([^'"]*)['"]\s*\})/.exec(tag);
  if (literal) {
    return literal[1] ?? literal[2] ?? literal[3] ?? null;
  }
  const translated = /\stitle\s*=\s*\{\s*t\(\s*['"]([^'"]+)['"]/.exec(tag);
  if (!translated) {
    return null;
  }
  const [prefix, rest] = translated[1].split(':');
  if (rest !== undefined) {
    return lookup(prefix, rest);
  }
  for (const namespace of namespaces) {
    const label = lookup(namespace, translated[1]);
    if (label !== null) {
      return label;
    }
  }
  return null;
}

function isDismissOrCommit(label: string): boolean {
  const normalised = label.trim().toLowerCase();
  return DISMISS_OR_COMMIT.some((word) => normalised === word || normalised.startsWith(`${word} `));
}

/**
 * CardActionRow takes its buttons as objects, often built above the JSX, so in
 * a file that renders one every `title: …` property counts, as a `title=` would.
 */
function cardActionTitles(code: string): string[] {
  if (openingTags(code, ['CardActionRow']).length === 0) {
    return [];
  }
  return [...code.matchAll(/\btitle:\s*(t\(\s*['"][^'"]+['"]|['"][^'"]*['"])/g)].map((match) => ` title={${match[1]}}`);
}

/** The dismiss-or-commit labels on body buttons in one file. */
function bodyActionLabels(source: string): string[] {
  const code = stripComments(source);
  const namespaces = namespacesOf(code);
  return [...openingTags(code, ['Button']), ...cardActionTitles(code)]
    .map((tag) => buttonLabel(tag.slice(0, LABEL_LIMIT * 4), namespaces))
    .filter((label): label is string => label !== null && isDismissOrCommit(label));
}

const SOURCES = readMobileSources();

/** `app/` route files the app presents modally, read from every `<Stack.Screen name=… presentation: 'modal'>`. */
function modalRouteFiles(): string[] {
  const routes = new Set<string>();
  for (const [path, source] of SOURCES) {
    const code = stripComments(source);
    for (const tag of openingTags(code, ['Stack\\.Screen'])) {
      const name = /\sname="([^"]+)"/.exec(tag)?.[1];
      const isModal =
        /presentation:\s*'(modal|transparentModal|fullScreenModal|formSheet|containedModal)'/.test(tag) ||
        // A modal or a form sheet, decided in src/lib/boards/board-picker-sheet.ts.
        tag.includes('options={boardPickerRouteOptions}');
      if (!name || !isModal) {
        continue;
      }
      const base = path === 'src/application-root.tsx' ? 'app' : dirname(path);
      for (const candidate of [`${base}/${name}.tsx`, `${base}/${name}/index.tsx`]) {
        if (SOURCES.has(candidate)) {
          routes.add(candidate);
        }
      }
    }
  }
  return [...routes];
}

/** The files a source imports with a relative path, resolved to `.tsx` sources that exist. */
function relativeImports(path: string): string[] {
  const code = stripComments(SOURCES.get(path) ?? '');
  const imports: string[] = [];
  for (const match of code.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
    const resolved = normalize(join(dirname(path), match[1]))
      .split('\\')
      .join('/');
    for (const candidate of [`${resolved}.tsx`, `${resolved}/index.tsx`]) {
      if (SOURCES.has(candidate)) {
        imports.push(candidate);
      }
    }
  }
  return imports;
}

/** Every file that renders a sheet body, or that a modal route renders within two imports. */
function filesInScope(): Set<string> {
  const scope = new Set<string>();
  for (const [path, source] of SOURCES) {
    if (openingTags(stripComments(source), ['ModalSheet', 'Sheet']).length > 0) {
      scope.add(path);
    }
  }
  let frontier = modalRouteFiles();
  for (let depth = 0; depth <= 2 && frontier.length > 0; depth += 1) {
    frontier.forEach((path) => scope.add(path));
    frontier = frontier.flatMap(relativeImports).filter((path) => !scope.has(path));
  }
  return scope;
}

const SCOPE = filesInScope();

describe('sheet and modal actions live in the top bar', () => {
  it('reads the modal routes it guards', () => {
    expect(SCOPE.has('app/join/[sessionId].tsx')).toBe(true);
    expect(SCOPE.has('src/components/integrations/MoonBoardImportView.tsx')).toBe(true);
    expect(SCOPE.has('src/components/offline/SendRecoveryScreen.tsx')).toBe(true);
  });

  it('no sheet or modal body has a Done, Cancel, Close, Save, Continue, Connect, Not now, Got it or Try again button', () => {
    const offenders = [...SCOPE]
      .filter((path) => !BODY_ACTION_ALLOWLIST.has(path))
      .flatMap((path) => bodyActionLabels(SOURCES.get(path) ?? '').map((label) => `${path}: ${label}`));
    // Way out in the top bar's leading slot, the one primary action trailing:
    // SheetTopBar (a sheet's `header`, or the top of a headerShown:false route)
    // or useHeaderActions on a route with a native header.
    expect(offenders).toEqual([]);
  });

  it.each([...BODY_ACTION_ALLOWLIST.keys()])('%s still has a body action (delete it from the list if not)', (path) => {
    const source = SOURCES.get(path);
    expect(source, `${path} no longer exists`).toBeDefined();
    expect(SCOPE.has(path)).toBe(true);
    expect(bodyActionLabels(source ?? '')).not.toEqual([]);
  });
});

describe('the body action scanner', () => {
  it('resolves a literal title and a translated one', () => {
    expect(bodyActionLabels(`<Button title="Done" onPress={close} />`)).toEqual(['Done']);
    expect(
      bodyActionLabels(`const { t } = useTranslation('common');\n<Button title={t('actions.cancel')} onPress={x} />`),
    ).toEqual(['Cancel']);
  });

  it('resolves a namespaced key and a label that starts with a commit word', () => {
    expect(bodyActionLabels(`<Button title={t('settings:aurora.moonboard.logbookImport.relink.submit')} />`)).toEqual([
      'Connect and copy',
    ]);
  });

  it("reads a CardActionRow's button objects", () => {
    expect(bodyActionLabels(`const notNow = { title: 'Not now' };\n<CardActionRow primary={notNow} />`)).toEqual([
      'Not now',
    ]);
    expect(bodyActionLabels(`const row = { title: 'Not now' };\n<List rows={[row]} />`)).toEqual([]);
  });

  it('ignores other labels, computed titles and comments', () => {
    expect(bodyActionLabels(`<Button title="Open on GitHub" onPress={x} />`)).toEqual([]);
    expect(bodyActionLabels(`<Button title={action.title} onPress={x} />`)).toEqual([]);
    expect(bodyActionLabels(`// <Button title="Done" />`)).toEqual([]);
  });
});
