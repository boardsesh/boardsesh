// @vitest-environment jsdom
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { recorded } from './home-screen-harness';
import type { CrewFeedItem } from '@boardsesh/shared-schema';
import { getItemType } from '../../../components/home/HomeView';
import { HomeScreen } from '../home-screen';

describe('Home feed rows', () => {
  it('exposes a rendered new-climb card to the smoke without requiring a session', () => {
    recorded.crewFeedItems = [{ id: 'new-climb', __typename: 'CrewClimbItem' }];
    render(createElement(HomeScreen));
    expect(screen.getByTestId('home-feed-item')).toBeTruthy();
    expect(screen.queryByTestId('session-feed-card')).toBeNull();
  });

  it('does not pass the feed smoke while empty or only measuring a row', () => {
    const { unmount } = render(createElement(HomeScreen));
    expect(screen.queryByTestId('home-feed-item')).toBeNull();
    unmount();
    recorded.crewFeedItems = [{ id: 'measured-climb', __typename: 'CrewClimbItem' }];
    recorded.renderTarget = 'Measurement';
    render(createElement(HomeScreen));
    expect(screen.queryByTestId('home-feed-item')).toBeNull();
  });

  it('only gives the cell of a card with videos to another one', () => {
    const typeOf = (item: object) => getItemType(item as CrewFeedItem);
    const session = (videos?: unknown[]) => typeOf({ __typename: 'CrewSessionItem', session: { videos } });
    expect(session([{ id: 'video' }])).not.toBe(session([]));
    expect(session()).toBe(session([]));
    expect(typeOf({ __typename: 'CrewClimbItem' })).toBe('CrewClimbItem');
  });
});
