// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ happened: [] as string[], onTop: 'play', isReady: true }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-router', () => ({
  router: { dismiss: () => app.happened.push('player closed') },
  useNavigationContainerRef: () => ({
    isReady: () => app.isReady,
    getRootState: () => ({ key: 'root', index: 1, routes: [{ name: '(tabs)' }, { name: app.onTop }] }),
  }),
}));

import { PLAYER_DISMISS_CEILING_MS } from '../../../lib/player-dismiss-timing';
import { useLeavePlayerBelow } from '../use-leave-player-below';

const goesToProfile = () => renderHook(useLeavePlayerBelow).result.current(() => app.happened.push('profile'));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(app, { happened: [], onTop: 'play', isReady: true });
});
afterEach(() => vi.useRealTimers());

it('closes the climb’s player that a push opened its video over, and only then goes on', () => {
  goesToProfile();
  expect(app.happened).toEqual(['player closed']);
  vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
  expect(app.happened).toEqual(['player closed', 'profile']);
});

it.each([
  ['anywhere else', { onTop: 'users/[userId]/index' }],
  ['before there is any navigation', { isReady: false }],
])('goes on at once from %s', (_where, how) => {
  Object.assign(app, how);
  goesToProfile();
  expect(app.happened).toEqual(['profile']);
});
