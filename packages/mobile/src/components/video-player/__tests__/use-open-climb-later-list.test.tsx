// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ went: [] as unknown[], under: ['(tabs)'], dismissed: 'dismissed', page: {} }));

vi.mock('expo-router', () => {
  const router = {
    push: (...how: unknown[]) => app.went.push(['push', ...how]),
    dismissTo: (...how: unknown[]) => app.went.push(['back to the tabs', ...how]),
  };
  const routes = () => app.under.map((name) => ({ name }));
  const navigation = {
    isReady: () => true,
    getCurrentRoute: () => app.page,
    getRootState: () => ({ key: 'app', index: app.under.length - 1, routes: routes() }),
  };
  return { useRouter: () => router, useNavigationContainerRef: () => navigation };
});
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => app.went.push('an error') }));

import { useOpenClimbLaterList } from '../use-open-climb-later-list';

const LIST = [
  { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'video' } },
  { withAnchor: true },
];
const dismiss = async () => {
  app.went.push('leave the video');
  return { status: app.dismissed } as { status: 'dismissed' } | { status: 'aborted' };
};
const see = async (leaveClimb?: (push: () => void) => void) => {
  const { result } = renderHook(() => useOpenClimbLaterList(dismiss, leaveClimb));
  await act(async () => {
    result.current();
    result.current();
  });
};

beforeEach(() => {
  Object.assign(app, { went: [], under: ['(tabs)'], dismissed: 'dismissed', page: { name: 'index' } });
});

it('leaves the video first, and only once for a double tap', async () => {
  await see();
  expect(app.went).toEqual(['leave the video', ['push', ...LIST]]);
});

it('leaves the player of the climb as well, where the video was opened from it', async () => {
  await see((push) => {
    app.went.push('leave the climb');
    push();
  });
  expect(app.went).toEqual(['leave the video', 'leave the climb', ['push', ...LIST]]);
});

it('goes back to the tabs from a page that lies over them, so there is never a second set', async () => {
  app.under = ['(tabs)', 'users/[userId]'];
  await see();
  expect(app.went).toEqual(['leave the video', ['back to the tabs', ...LIST]]);
});

it('is there already when the player was opened from that list, and not when it was another one', async () => {
  const leaveClimb = (push: () => void) => push();
  app.page = { name: 'smart/[type]', params: { type: 'CLIMB_LATER' } };
  await see(leaveClimb);
  expect(app.went).toEqual(['leave the video']);
  app.page = { name: 'smart/[type]', params: { type: 'LIKED_CLIMBS' } };
  await see(leaveClimb);
  expect(app.went.at(-1)).toEqual(['push', ...LIST]);
});

it('goes nowhere when the video did not go away', async () => {
  app.dismissed = 'aborted';
  await see();
  expect(app.went).toEqual(['leave the video']);
});
