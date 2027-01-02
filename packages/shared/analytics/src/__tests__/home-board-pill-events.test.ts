import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import { HOME_BOARD_PILL_ACTIONS, HOME_BOARD_PILL_EVENTS, homeBoardPillTapped } from '../home-board-pill-events';

describe('homeBoardPillTapped', () => {
  it('builds the event with what the pill offered and the type of board, and nothing else', () => {
    expect(homeBoardPillTapped({ action: 'switch', boardType: 'kilter' })).toEqual({
      name: 'Home Board Pill Tapped',
      properties: { action: 'switch', board_name: 'kilter' },
    });
  });

  it('sends null, not a missing property, without a board', () => {
    expect(homeBoardPillTapped({ action: 'find', boardType: null }).properties).toEqual({
      action: 'find',
      board_name: null,
    });
  });

  it('shares no name with the cross-platform catalog', () => {
    expect(new Set<string>(Object.values(SHARED_EVENTS)).has(HOME_BOARD_PILL_EVENTS.Tapped)).toBe(false);
  });

  it('is exported from the package index', () => {
    expect(analytics.homeBoardPillTapped).toBe(homeBoardPillTapped);
    expect(analytics.HOME_BOARD_PILL_ACTIONS).toBe(HOME_BOARD_PILL_ACTIONS);
  });
});
