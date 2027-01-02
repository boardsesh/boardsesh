// @vitest-environment jsdom
import { createElement } from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { refresh, showWithoutRequests } from './home-screen-harness';
import { HomeScreen } from '../home-screen';
import { focusedHomeLayout, homeSectionsStore } from '../../../lib/home-sections';

describe('Home pull to refresh', () => {
  it('pull to refresh asks again only for what is on screen', () => {
    const { unmount } = render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    expect(refresh.invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ['followed'] },
      { queryKey: ['crewVideoRings'] },
      { queryKey: ['sessionSummary'] },
      { queryKey: ['mySmartPlaylistCounts'] },
      { queryKey: ['climbVideoCounts'] },
      { queryKey: ['newBenchmarksForMe'] },
      { queryKey: ['weekOnBoard'] },
      { queryKey: ['homeGym'] },
    ]);
    unmount();

    refresh.invalidateQueries.mockClear();
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    expect(refresh.invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ['sessionSummary'] },
      { queryKey: ['climbVideoCounts'] },
    ]);
  });

  it('keeps the spinner up while the cards refetch when the feed is hidden', async () => {
    // The Session tile's sends.
    const settles: Array<() => void> = [];
    refresh.invalidateQueries.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settles.push(resolve);
        }),
    );
    showWithoutRequests({});
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    // Nothing for the quick tiles: they ask for nothing.
    expect(refresh.invalidateQueries.mock.calls).toEqual([[{ queryKey: ['sessionSummary'] }]]);
    expect(refresh.refreshing).toBe(true);
    await act(async () => {
      settles.forEach((settle) => settle());
    });
    expect(refresh.refreshing).toBe(false);
  });

  it('shows no spinner while the feed asks again on its own', () => {
    refresh.isFeedRefetching = true;
    render(createElement(HomeScreen));
    expect(refresh.refreshing).toBe(false);
  });

  it('keeps the spinner up after a pull until the feed is in, and takes one pull at a time', async () => {
    let settle: () => void = () => {};
    refresh.refetchFeed.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    act(() => refresh.onRefresh?.());
    expect(refresh.refetchFeed).toHaveBeenCalledTimes(1);
    expect(refresh.refreshing).toBe(true);
    await act(async () => {
      settle();
    });
    expect(refresh.refreshing).toBe(false);
  });

  it.each([{}, { feed: true }])('drops the spinner without a connection, with %j', async (shown) => {
    const never = () => new Promise<void>(() => {});
    refresh.isOnline = false;
    refresh.refetchFeed.mockImplementation(never);
    refresh.invalidateQueries.mockImplementation(never);
    showWithoutRequests(shown);
    render(createElement(HomeScreen));
    await act(async () => refresh.onRefresh?.());
    expect(refresh.refreshing).toBe(false);
  });
});
