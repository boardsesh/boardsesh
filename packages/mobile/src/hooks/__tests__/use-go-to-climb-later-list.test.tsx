// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

type Route = { name: string; params?: Record<string, unknown> };
const nav = vi.hoisted(() => ({
  isReady: true,
  shown: { name: 'index' } as Route,
  /** The app's own stack, bottom first. */
  stack: ['(tabs)'],
  push: vi.fn(),
  dismissTo: vi.fn(),
}));
vi.mock('expo-router', () => {
  const router = { push: nav.push, dismissTo: nav.dismissTo };
  const navigationRef = {
    isReady: () => nav.isReady,
    getCurrentRoute: () => nav.shown,
    // Under expo-router's wrapper stack, as on a device.
    getRootState: () => ({
      key: 'root',
      index: 0,
      routes: [
        {
          name: '__root',
          state: { key: 'app', index: nav.stack.length - 1, routes: nav.stack.map((name) => ({ name })) },
        },
      ],
    }),
  };
  return { useRouter: () => router, useNavigationContainerRef: () => navigationRef };
});

import { useGoToClimbLaterList } from '../use-go-to-climb-later-list';

const LIST = { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'climb_menu' } };
const go = () => renderHook(() => useGoToClimbLaterList()).result.current('climb_menu');

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(nav, { isReady: true, shown: { name: 'index' }, stack: ['(tabs)'] });
});

it('opens the list over Discover from anywhere in the tabs', () => {
  go();
  expect(nav.push).toHaveBeenCalledExactlyOnceWith(LIST, { withAnchor: true });
  expect(nav.dismissTo).not.toHaveBeenCalled();
});

it.each([
  ['a profile over the tabs', ['(tabs)', 'users/[userId]/index']],
  ['the page under a page', ['(tabs)', 'users/[userId]/index', 'users/[userId]/beta']],
  ['a link that opened no tabs', ['users/[userId]/index']],
])('goes back to the tabs from %s, so there is never a second set of them', (_name, stack) => {
  nav.stack = stack;
  go();
  expect(nav.dismissTo).toHaveBeenCalledExactlyOnceWith(LIST, { withAnchor: true });
  expect(nav.push).not.toHaveBeenCalled();
});

it('stays put on the list itself, and leaves any other smart list for it', () => {
  nav.shown = { name: 'smart/[type]', params: { type: 'CLIMB_LATER' } };
  go();
  expect(nav.push).not.toHaveBeenCalled();
  nav.shown = { name: 'smart/[type]', params: { type: 'LIKED_CLIMBS' } };
  go();
  expect(nav.push).toHaveBeenCalledOnce();
});

it('never pushes before it can tell what is on screen', () => {
  nav.isReady = false;
  go();
  expect(nav.push).not.toHaveBeenCalled();
  expect(nav.dismissTo).toHaveBeenCalledOnce();
});
