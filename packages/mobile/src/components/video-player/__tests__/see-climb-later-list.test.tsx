// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { app, resetApp } from './fake-app';
import { resetSaves } from './fake-climb-later';
import { list } from './fake-list';
import './player-harness';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { NO_PAGES, withFeedPage } from '../../../lib/climb-videos/feed-pages';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { resetNative } from '../../video-post/__tests__/fake-native';

// The way from a video to the list, with everything on it that is ours: the page, See list, and the two ways out of
// what is under the player.

const phone = { went: [] as unknown[], stack: ['(tabs)'] };
const go =
  (what: string) =>
  (...to: unknown[]) =>
    void phone.went.push([what, ...to.slice(0, 1)]);
const LIST = { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'video' } };

/** Opens the feed, goes on to its second video, saves that climb and opens the list. */
async function seeList(leaveClimb: (push: () => void) => void) {
  const { openVideo } = await import('../open-video');
  const { VideoScreen } = await import('../VideoScreen');
  const items = ['one', 'two'].map((id) => ({
    reason: 'TRIED' as const,
    video: row({ id, climbUuid: `climb ${id}` }),
  }));
  const first = { items, endCursor: null, hasMore: false, openForHome: true };
  const { videos, ...feed } = withFeedPage(NO_PAGES, first, goneVideos.get());
  const board = { boardName: 'kilter', layoutId: 1, angle: 40 };
  openVideo({ video: videos[0], list: { videos, from: { kind: 'feed', feed: { ...feed, board } } }, leaveClimb });
  render(<VideoScreen id="one" onClose={() => {}} />);
  await act(async () => {});
  await list.dragsTo(1);
  const page = within(screen.getByTestId('page 1'));
  fireEvent.click(page.getByRole('button', { name: 'Climb later' }));
  phone.went = [];
  await act(async () => void fireEvent.click(page.getByRole('button', { name: 'See list' })));
}

beforeEach(() => {
  resetApp();
  resetNative();
  resetSaves();
  Object.assign(phone, { went: [], stack: ['(tabs)'] });
  vi.doUnmock('../use-open-climb-later-list');
  vi.doMock('../../create-climb/use-player-dismiss-and-wait', () => ({
    usePlayerDismissAndWait: () => async () => {
      phone.went.push('the video closed');
      return { status: 'dismissed' };
    },
  }));
  vi.doMock('expo-router', () => {
    const router = {
      push: go('push'),
      dismissTo: go('back to the tabs'),
      dismiss: () => {
        phone.went.push('the player of the climb closed');
        phone.stack = phone.stack.slice(0, -1);
      },
    };
    const navigation = {
      isReady: () => true,
      getCurrentRoute: () => ({ name: phone.stack.at(-1) }),
      getRootState: () => ({
        key: 'app',
        index: phone.stack.length - 1,
        routes: phone.stack.map((name) => ({ name })),
      }),
    };
    return {
      router,
      useRouter: () => router,
      useNavigationContainerRef: () => navigation,
      useIsFocused: () => app.focused,
    };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('closes the feed that Home opened, and then opens the list in its tab', async () => {
  // As `HomeBetaSection` opens it: nothing else is over the tabs.
  await seeList((push) => push());
  expect(phone.went).toEqual(['the video closed', ['push', LIST]]);
});

it.each([
  ['the inbox', ['(tabs)', 'notifications'], ['the video closed', ['back to the tabs', LIST]]],
  ['a push over the tabs', ['(tabs)'], ['the video closed', ['push', LIST]]],
  [
    'a push over the player of a climb',
    ['(tabs)', 'play'],
    ['the video closed', 'the player of the climb closed', ['push', LIST]],
  ],
])('leaves what a notice opened it over: %s', async (_where, stack, went) => {
  phone.stack = stack;
  const { useLeavePlayerBelow } = await import('../../notifications/use-leave-player-below');
  const { result } = renderHook(useLeavePlayerBelow);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await seeList(result.current);
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  expect(phone.went).toEqual(went);
});
