// @vitest-environment jsdom
import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
// First, so its mocks are in place before the screen loads.
import { recorded } from './home-screen-harness';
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
});
