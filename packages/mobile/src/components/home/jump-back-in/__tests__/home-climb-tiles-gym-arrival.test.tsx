// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HOME_WALL, HomeClimbTiles, KILTER, phone, setUpHomeClimbTiles, tap, taps } from './home-climb-tiles-harness';

setUpHomeClimbTiles();

// docs/product/gym-arrival.md
describe('at another gym', () => {
  it('changes the board first, and only then opens Climbs, so the old list never shows', async () => {
    let done = (_acted: object): void => {};
    phone.arriving = new Promise((resolve) => (done = resolve));
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    await tap('home-board-climb');
    expect(taps.arrive.mock.calls).toEqual([['home']]);
    expect(taps.navigate).not.toHaveBeenCalled();
    await act(async () => done({ kind: 'switched', board: { ...HOME_WALL, boardType: 'tension' } }));
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.activate).not.toHaveBeenCalled();
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'tension', has_session: false }]]);
  });

  it('stays on Home while the sheet asks which board', async () => {
    phone.arriving = Promise.resolve({ kind: 'asked' });
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    expect(taps.navigate).not.toHaveBeenCalled();
    expect(taps.track).not.toHaveBeenCalled();
  });

  it('opens the board they were on when the switch came to nothing', async () => {
    phone.activeBoard = null;
    phone.arriving = Promise.resolve({ kind: 'nothing' });
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    expect(taps.activate.mock.calls).toEqual([[KILTER]]);
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
  });

  it('never counts Home’s own board, put in place by a tile, as a pick by the climber', () => {
    render(createElement(HomeClimbTiles));
    expect(taps.isPick).toBe(false);
  });

  it('fills Climb less under the card, whose Switch is the one filled button', () => {
    const fill = () => screen.getByTestId('home-board-climb').getAttribute('data-fill');
    render(createElement(HomeClimbTiles));
    const before = fill();
    cleanup();
    phone.hasArrivalCard = true;
    render(createElement(HomeClimbTiles));
    expect(before).toBe('#5B22F2');
    expect(fill()).not.toBe(before);
  });
});
