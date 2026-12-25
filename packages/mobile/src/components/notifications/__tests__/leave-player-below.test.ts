// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ happened: [] as string[], over: ['play'], isReady: true }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-router', () => ({
  router: { dismiss: (count: number) => app.happened.push(`${count} closed`) },
  useNavigationContainerRef: () => ({
    isReady: () => app.isReady,
    getRootState: () => ({
      key: 'root',
      index: app.over.length,
      routes: ['(tabs)', ...app.over].map((name) => ({ name })),
    }),
  }),
}));

import { PLAYER_DISMISS_CEILING_MS } from '../../../lib/player-dismiss-timing';
import { useLeavePlayerBelow } from '../use-leave-player-below';

const goesToProfile = () => renderHook(useLeavePlayerBelow).result.current(() => app.happened.push('profile'));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(app, { happened: [], over: ['play'], isReady: true });
});
afterEach(() => vi.useRealTimers());

it('closes the climb’s player that a push opened its video over, and only then goes on', () => {
  goesToProfile();
  expect(app.happened).toEqual(['1 closed']);
  vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
  expect(app.happened).toEqual(['1 closed', 'profile']);
});

it.each<[string, string[], number]>([
  ['the feed', ['video'], 1],
  ['a comparison', ['compare'], 1],
  ['the recap', ['profile-recap'], 1],
  ['the feed over the Post screen, which stays', ['post-video', 'video'], 1],
  ['the feed over the climb’s player', ['play', 'video'], 2],
  ['the climb’s player over a page over another one', ['play', 'users/[userId]/index', 'play'], 1],
  ['the feed over New climb, which stays', ['create-climb', 'video'], 1],
])('closes every cover down to the first page: %s', (_what, over, closed) => {
  Object.assign(app, { over });
  goesToProfile();
  expect(app.happened).toEqual([`${closed} closed`]);
  vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
  expect(app.happened).toEqual([`${closed} closed`, 'profile']);
});

it.each([
  ['anywhere else', { over: ['users/[userId]/index'] }],
  ['a page over a cover', { over: ['play', 'users/[userId]/index'] }],
  ['the Post screen, with what is on it', { over: ['post-video'] }],
  ['the Post screen over “Which climb?”', { over: ['share-video', 'post-video'] }],
  ['the Post screen over the climb’s player', { over: ['play', 'post-video'] }],
  ['before there is any navigation', { isReady: false }],
])('goes on at once from %s', (_where, how) => {
  Object.assign(app, how);
  goesToProfile();
  expect(app.happened).toEqual(['profile']);
});
