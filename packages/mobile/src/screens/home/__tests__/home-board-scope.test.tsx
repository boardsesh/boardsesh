// @vitest-environment jsdom
import { createElement } from 'react';
import { act, render, cleanup } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { focus, homeBoardState, recorded, refresh, sectionOrder, lastChrome } from './home-screen-harness';
import { HomeScreen } from '../home-screen';
import { homeSectionsStore } from '../../../lib/home-sections';

describe('Home board scope', () => {
  it('scopes New benchmarks to every board in crew mode, once the scope settles', () => {
    render(createElement(HomeScreen));
    expect(sectionOrder()).toContain('newBenchmarks');
    expect(recorded.newBenchmarksProps.at(-1)).toEqual({ boardUuid: null, enabled: true });
  });

  it('mounts Fresh beta only when it is switched on, scoped to the selected board', () => {
    render(createElement(HomeScreen));
    expect(recorded.betaProps).toEqual([]);
    cleanup();
    homeSectionsStore.setVisible('beta', true);
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual(
      'rings jumpBackIn projectBeta beta week boardWeek gym projects climbLater newBenchmarks playlists',
    );
    // No home board resolved in this test, so the shelf is every board.
    expect(recorded.betaProps.at(-1)).toEqual({ boardType: null, layoutId: null, enabled: true });
    act(() => refresh.onRefresh?.());
    expect(refresh.invalidateQueries.mock.calls.map(([filters]) => filters)).toContainEqual({
      queryKey: ['recentBetaLinks'],
    });
  });

  it('asks about the feed for the board and the angle Home is on, whether or not Fresh beta shows', () => {
    const board = { uuid: 'board-1', boardType: 'kilter', layoutId: 8, angle: 40, name: 'Home wall', gymName: null };
    homeBoardState.board = board;
    focus.hasBeenFocused = false;
    const { rerender } = render(createElement(HomeScreen));
    expect(recorded.gateProps).toEqual([]);
    focus.hasBeenFocused = true;
    rerender(createElement(HomeScreen));
    const asked = { boardType: 'kilter', layoutId: 8, angle: 40, enabled: true };
    expect([recorded.gateProps.at(-1), recorded.betaProps]).toEqual([asked, []]);
    homeBoardState.board = { ...board, angle: 55 };
    rerender(createElement(HomeScreen));
    expect(recorded.gateProps.at(-1)).toEqual({ ...asked, angle: 55 });
    homeBoardState.isResolving = true;
    rerender(createElement(HomeScreen));
    expect(recorded.gateProps.at(-1)).toMatchObject({ enabled: false });
  });

  it('asks Fresh beta once, for the home board, on a cold start that opens on Home', () => {
    homeBoardState.board = { uuid: 'board-1', boardType: 'kilter', layoutId: 8, name: 'Home wall', gymName: null };
    homeBoardState.isResolving = true;
    homeSectionsStore.setVisible('beta', true);
    const { rerender } = render(createElement(HomeScreen));
    homeBoardState.isResolving = false;
    rerender(createElement(HomeScreen));
    const asked = recorded.betaProps.filter((props) => props.enabled);
    expect(asked.length).toBeGreaterThan(0);
    // Never once for every board first: the board is set before the shelf may ask.
    expect(asked.every((props) => props.boardType === 'kilter' && props.layoutId === 8)).toBe(true);
  });

  it('keeps Fresh beta on the board card’s board, whatever the scope menu picks', () => {
    const kilter = { uuid: 'board-1', boardType: 'kilter', layoutId: 8, name: 'Home wall', gymName: null };
    const tension = { uuid: 'board-2', boardType: 'tension', layoutId: 10, name: 'Gym wall', gymName: null };
    const moon = { uuid: 'board-3', boardType: 'moonboard', layoutId: 4, name: 'Garage', gymName: null };
    homeBoardState.board = kilter;
    homeSectionsStore.setVisible('beta', true);
    const { rerender } = render(createElement(HomeScreen));
    expect(recorded.betaProps.at(-1)).toEqual({ boardType: 'kilter', layoutId: 8, enabled: true });

    // A switch on the board card moves the home board, and Fresh beta with it.
    homeBoardState.board = tension;
    rerender(createElement(HomeScreen));
    expect(recorded.betaProps.at(-1)).toEqual({ boardType: 'tension', layoutId: 10, enabled: true });

    // Everyone, picked from the scope menu, is about whose sessions show.
    const actions = lastChrome()?.scopeActions as Array<{ label: string }>;
    const everyone = actions.findIndex((action) => action.label === 'mobile.home.scope.everyone');
    act(() => recorded.selectScopeIndex?.(everyone));
    expect(recorded.betaProps.at(-1)).toEqual({ boardType: 'tension', layoutId: 10, enabled: true });
    homeBoardState.board = moon;
    rerender(createElement(HomeScreen));
    expect(recorded.betaProps.at(-1)).toEqual({ boardType: 'moonboard', layoutId: 4, enabled: true });
  });

  it('goes back to the crew when the feed is hidden, as the scope menu goes with it', () => {
    const board = { uuid: 'board-1', boardType: 'kilter', layoutId: 8, name: 'Gym wall', gymName: null };
    homeBoardState.board = board;
    homeBoardState.boards = [board];
    render(createElement(HomeScreen));
    const actions = lastChrome()?.scopeActions as Array<{ label: string }>;
    act(() => recorded.selectScopeIndex?.(actions.findIndex(({ label }) => label.includes('Gym wall'))));
    expect(recorded.newBenchmarksProps.at(-1)?.boardUuid).toBe('board-1');
    act(() => homeSectionsStore.setVisible('feed', false));
    expect(recorded.newBenchmarksProps.at(-1)?.boardUuid).toBeNull();
    act(() => homeSectionsStore.setVisible('feed', true));
    expect(lastChrome()?.scopeTitle).toBe('mobile.home.scope.myCrew');
    homeBoardState.boards = [];
  });
});
