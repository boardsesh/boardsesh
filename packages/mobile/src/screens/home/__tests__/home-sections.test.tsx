// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { account, focus, navigation, recorded, sectionOrder } from './home-screen-harness';
import { HomeScreen } from '../home-screen';
import { HOME_SECTIONS, focusedHomeLayout, homeSectionsStore } from '../../../lib/home-sections';

describe('Home sections', () => {
  it('draws the crew rings, Jump back in, New beta for your projects, This week, the week on your board, At your gym, Back to your projects, Climb later, New benchmarks, At your level, then the feed by default', () => {
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual(
      'rings jumpBackIn projectBeta week boardWeek gym projects climbLater newBenchmarks playlists',
    );
    expect(screen.getByText('mobile.home.feedTitle')).toBeTruthy();
    expect(screen.getByTestId('home-customize')).toBeTruthy();
    expect(recorded.crewFeedEnabled.at(-1)).toBe(true);
  });

  it('Focused mounts Jump back in, new beta for your projects, your week and the feed, and no crew rings', () => {
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('jumpBackIn projectBeta week');
    expect(recorded.crewFeedEnabled.at(-1)).toBe(true);
    expect(screen.getByText('mobile.home.feedTitle')).toBeTruthy();
  });

  it('offers Find climbers where the crew feed is empty', () => {
    render(createElement(HomeScreen));
    fireEvent.click(screen.getByTestId('home-find-climbers'));
    expect(navigation.push.mock.calls).toEqual([['/users/search']]);
  });

  it('asks for no feed while it is hidden', () => {
    homeSectionsStore.setVisible('feed', false);
    render(createElement(HomeScreen));
    expect(recorded.crewFeedEnabled.every((enabled) => !enabled)).toBe(true);
    expect(screen.queryByText('mobile.home.feedTitle')).toBeNull();
    // The bar and its buttons stay.
    expect(recorded.chromeRenders).toBeGreaterThan(0);
  });

  it('draws the sections in the order the climber chose', () => {
    homeSectionsStore.apply({
      order: ['jumpBackIn', 'playlists', 'rings', 'week', 'feed'],
      visible: { ...HOME_SECTIONS.defaults.visible, projects: false },
    });
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual(
      'jumpBackIn projectBeta playlists rings week boardWeek gym climbLater newBenchmarks',
    );
  });

  it('keeps Jump back in where it is when the climber switches Session on', () => {
    homeSectionsStore.setVisible('session', true);
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual(
      'rings jumpBackIn projectBeta week boardWeek gym projects climbLater newBenchmarks playlists session',
    );
  });

  it('has boxes for the cards, and no feed or Customize yet, until Home is first opened', () => {
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    focus.hasBeenFocused = false;
    const { rerender } = render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('places');
    expect(screen.queryByTestId('home-customize')).toBeNull();
    focus.hasBeenFocused = true;
    rerender(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('jumpBackIn projectBeta week');
    expect(screen.getByTestId('home-customize')).toBeTruthy();
  });

  it('keeps Jump back in with everything else off, and Customize opens the sheet from there', () => {
    homeSectionsStore.setAllVisible(false);
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('jumpBackIn');
    act(() => {
      fireEvent.click(screen.getByTestId('home-customize'));
    });
    expect(recorded.customizeSheet.at(-1)).toBe(true);
  });

  it('redraws as soon as the layout changes', () => {
    render(createElement(HomeScreen));
    act(() => {
      fireEvent.click(screen.getByTestId('home-customize'));
    });
    expect(recorded.customizeSheet.at(-1)).toBe(true);
    act(() => {
      homeSectionsStore.setVisible('beta', true);
    });
    expect(sectionOrder()).toEqual(
      'rings jumpBackIn projectBeta beta week boardWeek gym projects climbLater newBenchmarks playlists',
    );
  });

  it('mounts no section and asks for no feed when signed out', () => {
    account.isAuthenticated = false;
    render(createElement(HomeScreen));
    expect(screen.getByText('mobile.home.signInTitle')).toBeTruthy();
    expect(sectionOrder()).toBe('');
    expect(recorded.crewFeedEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it('keeps the board in reach when signed out, as there is no top bar then', () => {
    account.isAuthenticated = false;
    render(createElement(HomeScreen));
    expect(screen.getByTestId('board-pill')).toBeTruthy();
    expect(screen.getByTestId('board-switcher')).toBeTruthy();
    cleanup();
    account.isAuthenticated = true;
    render(createElement(HomeScreen));
    // The bar has it.
    expect(screen.queryByTestId('board-pill')).toBeNull();
  });
});
