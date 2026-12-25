import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { publishSheetVisibility } from '../sheet-visibility-store';
import { isSessionSummaryOpen, isToastInSight } from '../toast-in-sight';

type Route = { name: string; state?: unknown };
const stack = (...routes: Route[]) => ({ key: routes[0]?.name ?? 'none', index: routes.length - 1, routes });
/** The app's stack inside expo-router's own, as on a device. */
const app = (...routes: Route[]) => stack({ name: '__root', state: stack(...routes) });
const tab = (name: string, ...pages: string[]) => ({
  name: '(tabs)',
  state: stack({ name, state: stack(...pages.map((page) => ({ name: page }))) }),
});

afterEach(() => publishSheetVisibility(false));

describe('isToastInSight', () => {
  it.each([
    ['a tab', app(tab('climbs', 'index'))],
    ['a page inside a tab', app(tab('profile', 'index', 'session/[sessionId]'))],
    ['a profile over the tabs', app({ name: '(tabs)' }, { name: 'users/[userId]/index' })],
    ['Settings', app({ name: '(tabs)' }, { name: 'settings' })],
  ])('sees one on %s', (_name, state) => expect(isToastInSight(state)).toBe(true));

  it.each([
    ['the player', app({ name: '(tabs)' }, { name: 'play' })],
    ['the Wall display', app({ name: '(tabs)' }, { name: 'wall-display' })],
    // Presented as a modal, because what is under it is one.
    ['a profile pushed over the Wall display', app({ name: '(tabs)' }, { name: 'wall-display' }, { name: 'settings' })],
    ['a page this list does not know', app({ name: '(tabs)' }, { name: 'something-new' })],
    ['the summary after a session', app(tab('record', 'index', 'summary'))],
    ['a session opened from that summary', app(tab('record', 'index', 'summary', 'session/[sessionId]'))],
    [
      'a profile over the tabs, with that summary under it',
      app(tab('record', 'summary'), { name: 'users/[userId]/index' }),
    ],
    ['an app that has not opened yet', undefined],
  ])('does not see one behind %s', (_name, state) => expect(isToastInSight(state)).toBe(false));

  it('does not see one behind a sheet', () => {
    publishSheetVisibility(true);
    expect(isToastInSight(app(tab('climbs', 'index')))).toBe(false);
  });
});

describe('isSessionSummaryOpen', () => {
  it.each([
    ['the summary', app(tab('record', 'index', 'summary')), true],
    ['a profile opened from it', app(tab('record', 'index', 'summary', 'users/[userId]/index')), true],
    ['a profile over the tabs', app(tab('record', 'summary'), { name: 'users/[userId]/index' }), true],
    ['a profile in a tab', app(tab('home', 'index', 'users/[userId]/index')), false],
    // Not plain for `isToastInSight`, but a toast is seen there.
    ['a setter', app({ name: '(tabs)' }, { name: 'setter/[username]' }), false],
    ['an app that has not opened yet', undefined, false],
  ])('on %s', (_name, state, isOpen) => expect(isSessionSummaryOpen(state)).toBe(isOpen));
});

// The rule above names pages. These fail when a page changes how it is shown.
describe('the pages it names', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  /** Every `<Stack.Screen>` that says how it is presented. */
  const modals = (file: string) =>
    readFileSync(`${root}${file}`, 'utf8')
      .split('<Stack.Screen')
      .slice(1)
      .filter((screen) => /\bpresentation:/.test(screen.split('/>')[0] ?? ''))
      .map((screen) => /\bname="([^"]+)"/.exec(screen)?.[1]);

  it('are plain pages of the root stack', () => {
    const names = modals('src/application-root.tsx');
    expect(names).toContain('play');
    for (const name of names) {
      expect(isToastInSight(app({ name: '(tabs)' }, { name: name ?? '' })), name).toBe(false);
    }
  });

  it('leave out the only modal inside a tab', () => {
    const layouts = globSync('app/(tabs)/**/_layout.tsx', { cwd: root });
    expect(layouts.length).toBeGreaterThan(4);
    expect(layouts.flatMap(modals)).toEqual(['summary']);
  });
});
