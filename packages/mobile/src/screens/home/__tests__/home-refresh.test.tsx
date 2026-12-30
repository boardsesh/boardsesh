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
      { queryKey: ['sessionSummary'] },
      { queryKey: ['mySmartPlaylistCounts'] },
      { queryKey: ['newBenchmarksForMe'] },
    ]);
    unmount();

    refresh.invalidateQueries.mockClear();
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    expect(refresh.invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ['sessionSummary'] },
      { queryKey: ['mySmartPlaylistCounts'] },
      { queryKey: ['newBenchmarksForMe'] },
    ]);
  });

  it('keeps the spinner up while the cards refetch when the feed is hidden', async () => {
    let settle: () => void = () => {};
    refresh.invalidateQueries.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    showWithoutRequests({ session: true });
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    expect(refresh.refreshing).toBe(true);
    await act(async () => {
      settle();
    });
    expect(refresh.refreshing).toBe(false);
  });

  it('shows no spinner when nothing on screen has anything to fetch', () => {
    showWithoutRequests({ board: true, session: false });
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    expect(refresh.invalidateQueries).not.toHaveBeenCalled();
    expect(refresh.refreshing).toBe(false);
  });

  it('keeps the spinner up until the latest of two pulls settles', async () => {
    const settles: Array<() => void> = [];
    refresh.invalidateQueries.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settles.push(resolve);
        }),
    );
    showWithoutRequests({ session: true });
    render(createElement(HomeScreen));
    act(() => refresh.onRefresh?.());
    act(() => refresh.onRefresh?.());
    expect(settles).toHaveLength(2);
    expect(refresh.refreshing).toBe(true);
    await act(async () => {
      settles[0]();
    });
    // The first pull is done, the second is still out.
    expect(refresh.refreshing).toBe(true);
    await act(async () => {
      settles[1]();
    });
    expect(refresh.refreshing).toBe(false);
  });
});
