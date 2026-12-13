import { describe, it, expect } from 'vitest';
import {
  ABOVE_FOLD_CHROME,
  CREATE_ACTION_BAR_HEIGHT,
  MIN_BOARD_HEIGHT,
  PLAYBACK_TRANSPORT_RESERVE,
  MY_CLIMBS_ROW_HEIGHT,
  MY_CLIMBS_SHELF_PADDING,
  computeBoardMaxHeight,
  myClimbsRowFits,
  myClimbsShelfReserve,
} from '../create-drawer-layout';

// The board is the surface: every dp reserved by the drawer's chrome is a dp of
// climb the setter cannot see. Both constants were wrong before #5189 and the
// code gave no sign of it — the strip reserved 52dp while rendering 69, and the
// chrome constant over-reserved by 46. Neither is visible without doing the
// arithmetic, so the arithmetic is pinned here.

/** iPhone SE 3 — the smallest phone we support, and the one that binds. */
const SE = { windowHeight: 667, insetTop: 20, insetBottom: 0 };

describe('create drawer board budget', () => {
  it('charges a boulder no route strip, only Put on board', () => {
    // #4761 charged every boulder 52dp for a strip advertising routes, taking
    // the SE from 323 to 271. #5189 gave that back (357). Put on board, the
    // creator's one wall control, now costs its 52dp row less the 12dp form
    // hint the Details step took away: 667 - 20 - 330.
    const boulder = computeBoardMaxHeight({ ...SE, showRouteTransport: false });

    expect(boulder).toBe(317);
  });

  it('charges a route exactly one transport card and nothing else', () => {
    const boulder = computeBoardMaxHeight({ ...SE, showRouteTransport: false });
    const route = computeBoardMaxHeight({ ...SE, showRouteTransport: true });

    expect(boulder - route).toBe(PLAYBACK_TRANSPORT_RESERVE);
    // Pinned as a number too, not only as the difference: the difference is
    // computed FROM the reserve, so on its own it stays green no matter what the
    // reserve becomes. This is the assertion that notices the card changing
    // height. 667 - 20 - 330 - 116.
    expect(route).toBe(201);
  });

  it('keeps the smallest phone off the board-height floor in both states', () => {
    // Reaching the floor means the reserves are lying about what fits, which
    // drops the draft-status line and part of the tool rows below the fold. A
    // route on an SE did exactly that before this change (it computed 187).
    for (const showRouteTransport of [false, true]) {
      expect(computeBoardMaxHeight({ ...SE, showRouteTransport })).toBeGreaterThan(MIN_BOARD_HEIGHT);
    }
  });

  it('still floors the board on a window small enough to run out of room', () => {
    expect(computeBoardMaxHeight({ windowHeight: 300, insetTop: 44, insetBottom: 34, showRouteTransport: true })).toBe(
      MIN_BOARD_HEIGHT,
    );
  });

  it('subtracts both safe-area insets', () => {
    const withInsets = computeBoardMaxHeight({
      windowHeight: 874,
      insetTop: 59,
      insetBottom: 34,
      showRouteTransport: false,
    });
    expect(withInsets).toBe(874 - 59 - 34 - ABOVE_FOLD_CHROME);
  });
});

describe('primary editor controls', () => {
  it('reserves actual translated and large-text controls while keeping the board floor', () => {
    const budget = { windowHeight: 900, insetTop: 24, insetBottom: 34, showRouteTransport: false };
    const compact = computeBoardMaxHeight(budget);
    expect(computeBoardMaxHeight({ ...budget, actionBarHeight: CREATE_ACTION_BAR_HEIGHT })).toBe(compact);
    expect(computeBoardMaxHeight({ ...budget, actionBarHeight: CREATE_ACTION_BAR_HEIGHT + 80 })).toBe(compact - 80);
    expect(computeBoardMaxHeight({ ...budget, actionBarHeight: 1000 })).toBe(MIN_BOARD_HEIGHT);
  });

  it('reserves only the save-blocking missing-hold notice', () => {
    const budget = { windowHeight: 900, insetTop: 24, insetBottom: 34, showRouteTransport: false };
    expect(computeBoardMaxHeight({ ...budget, missingHoldsHeight: 92 })).toBe(computeBoardMaxHeight(budget) - 92);
    expect(computeBoardMaxHeight({ ...budget, missingHoldsHeight: 180 })).toBe(computeBoardMaxHeight(budget) - 180);
  });
});

describe('the closed My climbs row', () => {
  it('reserves the row and its padding while it shows, and nothing signed out', () => {
    expect(myClimbsShelfReserve(true, undefined)).toBe(MY_CLIMBS_ROW_HEIGHT + MY_CLIMBS_SHELF_PADDING);
    expect(myClimbsShelfReserve(true, 60)).toBe(60 + MY_CLIMBS_SHELF_PADDING);
    expect(myClimbsShelfReserve(false, 60)).toBe(0);
  });

  it('keeps step 1 whole on an iPhone 17 Pro: the board gives up exactly the closed row', () => {
    const budget = { windowHeight: 874, insetTop: 62, insetBottom: 34, showRouteTransport: false };
    const withRow = computeBoardMaxHeight({ ...budget, myClimbsHeight: myClimbsShelfReserve(true, undefined) });
    // 874 - 62 - 34 - 330 - 52.
    expect(withRow).toBe(396);
    expect(computeBoardMaxHeight(budget) - withRow).toBe(52);
  });

  it('keeps a boulder on the smallest phone off the floor with the row closed', () => {
    // 667 - 20 - 330 - 52.
    expect(computeBoardMaxHeight({ ...SE, showRouteTransport: false, myClimbsHeight: 52 })).toBe(265);
  });

  it('fits under the tools on a boulder on the smallest phone and on a Pro phone', () => {
    expect(myClimbsRowFits({ ...SE, showRouteTransport: false }, 52)).toBe(true);
    expect(myClimbsRowFits({ windowHeight: 874, insetTop: 62, insetBottom: 34, showRouteTransport: false }, 52)).toBe(
      true,
    );
  });

  it('moves to the status line on a route on the smallest phone, so the board stays off its floor', () => {
    // 667 - 20 - 330 - 116 - 52 = 149: the row would push the board onto the floor.
    expect(myClimbsRowFits({ ...SE, showRouteTransport: true }, 52)).toBe(false);
    // Without the row the board keeps 201.
    expect(computeBoardMaxHeight({ ...SE, showRouteTransport: true, myClimbsHeight: 0 })).toBe(201);
  });

  it('never asks the status line for a row that is not there', () => {
    expect(myClimbsRowFits({ ...SE, showRouteTransport: true }, 0)).toBe(true);
  });
});
