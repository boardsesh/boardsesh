import { describe, expect, it } from 'vitest';
import { gymPickNavigation, gymPickOpenPlan } from '../open-gym-pick-plan';

describe('gymPickOpenPlan', () => {
  it('opens the list straight away on the pick’s own board', () => {
    expect(gymPickOpenPlan('board-a', 'board-a')).toEqual({ bind: 'same', needsBind: false, announceSwitch: false });
  });

  it('binds and says "Switched to" when the climber is on another board', () => {
    expect(gymPickOpenPlan('board-b', 'board-a')).toEqual({ bind: 'switched', needsBind: true, announceSwitch: true });
  });

  it('binds without the toast when no board was bound', () => {
    expect(gymPickOpenPlan(null, 'board-a')).toEqual({ bind: 'bound', needsBind: true, announceSwitch: false });
    expect(gymPickOpenPlan(undefined, 'board-a')).toEqual({ bind: 'bound', needsBind: true, announceSwitch: false });
  });
});

describe('gymPickNavigation', () => {
  it('closes the board picker onto the list, and pushes everywhere else', () => {
    expect(gymPickNavigation('boards')).toBe('dismissTo');
    expect(gymPickNavigation('root')).toBe('push');
  });
});
