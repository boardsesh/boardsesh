import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
vi.mock('expo-router', () => ({ router: undefined, useRouter: vi.fn() }));
import { publishNavigationScope } from '../scoped-navigation';
import { sessionDetailHref } from '../session-detail-href';

const appRoot = fileURLToPath(new URL('../../../../app', import.meta.url));
const publicHref = { pathname: '/session/[sessionId]', params: { sessionId: 'abc' } };

describe('sessionDetailHref', () => {
  it.each(['home', 'climbs', 'record', 'discover', 'profile'])('stays in the %s tab stack', (tab) => {
    publishNavigationScope(['(tabs)', tab, 'users', '[userId]', 'logbook']);
    expect(sessionDetailHref('abc')).toEqual({
      pathname: `/(tabs)/${tab}/session/[sessionId]`,
      params: { sessionId: 'abc' },
    });
    expect(existsSync(`${appRoot}/(tabs)/${tab}/session/[sessionId].tsx`)).toBe(true);
  });

  it('stays in the Wall display stack', () => {
    publishNavigationScope(['wall-display', 'users', '[userId]', 'logbook']);
    expect(sessionDetailHref('abc')).toEqual({
      pathname: '/wall-display/session/[sessionId]',
      params: { sessionId: 'abc' },
    });
    expect(existsSync(`${appRoot}/wall-display/session/[sessionId].tsx`)).toBe(true);
  });

  it('uses the tab behind the user drawer, and the public link under other root routes', () => {
    publishNavigationScope(['(tabs)', 'discover']);
    publishNavigationScope(['user-drawer']);
    expect(sessionDetailHref('abc')).toEqual({
      pathname: '/(tabs)/discover/session/[sessionId]',
      params: { sessionId: 'abc' },
    });
    publishNavigationScope(['play']);
    expect(sessionDetailHref('abc')).toEqual(publicHref);
  });

  it('falls back to the public session link outside a stack', () => {
    publishNavigationScope(['account']);
    expect(sessionDetailHref('abc')).toEqual(publicHref);
    expect(sessionDetailHref('abc', null)).toEqual(publicHref);
  });
});
