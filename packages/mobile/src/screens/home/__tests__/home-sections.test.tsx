// @vitest-environment jsdom
import { createElement } from 'react';
import { act, fireEvent, render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { focus, recorded, sectionOrder, lastChrome } from './home-screen-harness';
import { HomeScreen } from '../home-screen';
import { HOME_SECTIONS, focusedHomeLayout, homeSectionsStore } from '../../../lib/home-sections';

describe('Home sections', () => {
  it('draws This week, Session, Climbing now, Back to your projects, Climb later, At your level, then the feed by default', () => {
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('week session climbingNow projects climbLater newBenchmarks playlists');
    expect(recorded.railProps.at(-1)?.showStartPrompt).toBe(false);
    expect(screen.getByText('mobile.home.feedTitle')).toBeTruthy();
    expect(screen.getByTestId('home-customize')).toBeTruthy();
    expect(recorded.crewFeedEnabled.at(-1)).toBe(true);
    expect(lastChrome()?.showScopeMenu).toBe(true);
    expect(lastChrome()?.scopeActions.length).toBeGreaterThan(0);
    expect(lastChrome()?.scopeTitle).toBe('mobile.home.scope.myCrew');
  });

  it('Focused mounts your week, Session, Back to your projects, At your level and Your board, and asks for no feed and no Climbing now', () => {
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('week session projects climbLater newBenchmarks playlists board');
    expect(recorded.railProps).toEqual([]);
    expect(recorded.crewFeedEnabled.every((enabled) => !enabled)).toBe(true);
    expect(recorded.sessionFeedEnabled.every((enabled) => !enabled)).toBe(true);
    expect(screen.queryByText('mobile.home.feedTitle')).toBeNull();
    // Nothing to scope: a plain "Home" title, header buttons kept.
    expect(lastChrome()).toEqual({ showScopeMenu: false, scopeTitle: 'mobile.nav.home', scopeActions: [] });
  });

  it('draws the sections in the order the climber chose', () => {
    homeSectionsStore.apply({
      order: ['playlists', 'climbingNow', 'board', 'session', 'feed'],
      visible: { ...HOME_SECTIONS.defaults.visible, playlists: true, board: true },
    });
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('week playlists climbingNow projects climbLater newBenchmarks board session');
  });

  it('keeps Start out of Climbing now while the Session card shows', () => {
    render(createElement(HomeScreen));
    expect(recorded.railProps.at(-1)?.showStartPrompt).toBe(false);
    cleanup();
    homeSectionsStore.setVisible('session', false);
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('week climbingNow projects climbLater newBenchmarks playlists');
    expect(recorded.railProps.at(-1)?.showStartPrompt).toBe(true);
  });

  it('holds the cards back until Home is first opened', () => {
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
    focus.hasBeenFocused = false;
    const { rerender } = render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('');
    focus.hasBeenFocused = true;
    rerender(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('week session projects climbLater newBenchmarks playlists board');
  });

  it('shows the empty state with everything off, and Customize opens the sheet from there', () => {
    homeSectionsStore.setAllVisible(false);
    render(createElement(HomeScreen));
    expect(sectionOrder()).toEqual('');
    expect(screen.queryByTestId('home-customize')).toBeNull();
    expect(screen.getByText('mobile.home.sections.empty.title')).toBeTruthy();
    expect(recorded.customizeSheet).toEqual([]);
    act(() => {
      fireEvent.click(screen.getByTestId('home-empty-customize'));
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
      homeSectionsStore.setVisible('board', true);
    });
    expect(sectionOrder()).toEqual('week session climbingNow projects climbLater newBenchmarks playlists board');
  });
});
