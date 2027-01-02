// @vitest-environment jsdom
//
// When Home's read of the logbook on this phone counts as loading. Climb later
// (#6002) waits on it, so it must end.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  readTicks: vi.fn(),
  viewer: { userId: 'viewer' as string | undefined, isLoading: false },
  localReads: true,
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/queries/get-activity-ticks-local', () => ({ readActivityTicksLocal: mocks.readTicks }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => mocks.viewer }));
vi.mock('../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => mocks.localReads }));

import { NO_PROJECTS, useLatestProjects, useShownProjects } from '../use-shown-projects';

const show = (enabled = true) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useShownProjects(enabled), {
    wrapper: ({ children }: { children?: ReactNode }) => createElement(QueryClientProvider, { client }, children),
  }).result;
};

beforeEach(() => {
  mocks.readTicks.mockReset();
  mocks.viewer = { userId: 'viewer', isLoading: false };
  mocks.localReads = true;
});
afterEach(cleanup);

it('says nothing about the projects while the logbook is read, then names them', async () => {
  const attempt = {
    boardType: 'kilter',
    climbUuid: 'tried',
    status: 'attempt',
    climbedAt: '2026-12-01T10:00:00.000Z',
    attemptCount: 2,
    angle: 40,
  };
  let answer = (_ticks: unknown[]) => {};
  mocks.readTicks.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const shown = show();
  expect(shown.current).toBeUndefined();
  await waitFor(() => expect(mocks.readTicks).toHaveBeenCalled());
  answer([attempt]);
  await waitFor(() => expect(shown.current?.map(({ latest }) => latest.climbUuid)).toEqual(['tried']));
});

it.each([
  ['declines, as in a first sync', () => mocks.readTicks.mockResolvedValue(null)],
  ['fails', () => mocks.readTicks.mockRejectedValue(new Error('disk'))],
])('settles on no projects when the read %s', async (_name, arrange) => {
  arrange();
  const shown = show();
  expect(shown.current).toBeUndefined();
  await waitFor(() => expect(shown.current).toBe(NO_PROJECTS));
});

it('does not wait for a read that will never run', () => {
  expect(show(false).current).toBe(NO_PROJECTS);
  mocks.localReads = false;
  expect(show().current).toBe(NO_PROJECTS);
  mocks.localReads = true;
  mocks.viewer = { userId: undefined, isLoading: false };
  expect(show().current).toBe(NO_PROJECTS);
  // Who is signed in is still being read: that ends.
  mocks.viewer = { userId: undefined, isLoading: true };
  expect(show().current).toBeUndefined();
  expect(mocks.readTicks).not.toHaveBeenCalled();
});

it('refreshes both project lists when a merge becomes known after the ticks load', async () => {
  const attempt = {
    boardType: 'kilter',
    climbUuid: 'old',
    status: 'attempt',
    climbedAt: '2026-12-01T10:00:00Z',
    attemptCount: 2,
    angle: 40,
  };
  mocks.readTicks.mockResolvedValue([attempt, { ...attempt, climbUuid: 'current', status: 'send' }]);
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => [useShownProjects(true), useLatestProjects(true, 10)], {
    wrapper: ({ children }: { children?: ReactNode }) => createElement(QueryClientProvider, { client }, children),
  });
  try {
    await waitFor(() => expect(result.current.map((list) => list?.length)).toEqual([1, 1]));
    act(() =>
      climbLaterStore.replaceAll(
        [
          {
            boardType: 'kilter',
            climbUuid: 'old',
            canonicalUuid: 'current',
            angle: 40,
            isMirror: false,
            savedAt: attempt.climbedAt,
          },
        ],
        climbLaterStore.getWriteStamp(),
      ),
    );
    expect(result.current).toEqual([[], []]);
    expect(mocks.readTicks).toHaveBeenCalledTimes(1);
  } finally {
    unmount();
    climbLaterStore.reset();
  }
});
