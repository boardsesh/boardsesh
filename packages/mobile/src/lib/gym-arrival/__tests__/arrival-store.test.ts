import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../analytics', () => analytics);
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));

import type { ArrivalDecision } from '../arrival-decision';
import { placeOfBoard } from '../arrival-place';
import {
  ARRIVAL_MAX_AGE_MS,
  beginArrivalOpening,
  clearArrival,
  dismissArrival,
  getArrival,
  getArrivalVisit,
  hasPickedThisOpening,
  noteExplicitBoardPick,
  publishArrival,
  resetArrivalStoreForTests,
  withdrawArrival,
} from '../arrival-store';
import { VISIT_MAX_GAP_MS } from '../arrival-visit';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

const boardAtA = testBoard('a1', GYM_A);
const boardAtB = testBoard('b1', GYM_B);
const switchToB: ArrivalDecision = {
  outcome: 'switch',
  board: boardAtB,
  evidence: 'serial',
  place: placeOfBoard(boardAtB),
};
const stayedAtA: ArrivalDecision = {
  outcome: 'none',
  reason: 'active_board_heard',
  place: placeOfBoard(boardAtA),
};
const nothingFound: ArrivalDecision = { outcome: 'none', reason: 'nothing_found', place: null };
const START = 1_800_000_000_000;

function fakeStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getString: (key: string) => values.get(key),
    set: (key: string, stored: unknown) => void values.set(key, typeof stored === 'string' ? stored : ''),
    remove: (key: string) => values.delete(key),
  };
}

let storage = fakeStorage();
const coldStart = () => resetArrivalStoreForTests(storage);

beforeEach(() => {
  analytics.track.mockClear();
  storage = fakeStorage();
  coldStart();
});

describe('what was found', () => {
  it('is there to read until nothing is', () => {
    publishArrival(switchToB, START);
    expect(getArrival()).toEqual({ ...switchToB, detectedAt: START });
    publishArrival(nothingFound, START + 1_000);
    expect(getArrival()).toBeNull();
  });

  it('keeps one object while the finding stays the same, so the card does not redraw', () => {
    publishArrival(switchToB, START);
    const first = getArrival();
    publishArrival({ ...switchToB }, START + 1_000);
    expect(getArrival()).toBe(first);
  });

  it('outlives a quick hop out of the app, not a long one', () => {
    publishArrival(switchToB, START);
    beginArrivalOpening(START + ARRIVAL_MAX_AGE_MS);
    expect(getArrival()).not.toBeNull();
    beginArrivalOpening(START + ARRIVAL_MAX_AGE_MS + 1);
    expect(getArrival()).toBeNull();
  });

  it('comes down for a connect or a session without ending the visit', () => {
    publishArrival(switchToB, START);
    withdrawArrival();
    expect(getArrival()).toBeNull();
    expect(getArrivalVisit(START)).toMatchObject({ silencedBy: null, place: { gymUuid: 'gym-b' } });
  });

  it('is not kept for the next launch', () => {
    publishArrival(switchToB, START);
    coldStart();
    expect(getArrival()).toBeNull();
  });
});

describe('the visit', () => {
  it('remembers a ✕ across launches until 4 hours after the gym was last detected', () => {
    publishArrival(switchToB, START);
    dismissArrival(START);
    expect(getArrival()).toBeNull();

    coldStart();
    const threeHoursOn = START + 3 * 60 * 60 * 1000;
    expect(getArrivalVisit(threeHoursOn)).toMatchObject({ silencedBy: 'dismissed' });
    // Detected again: the 4 hours count from here.
    publishArrival({ outcome: 'none', reason: 'silenced', place: switchToB.place }, threeHoursOn);
    expect(getArrivalVisit(threeHoursOn + VISIT_MAX_GAP_MS - 1)).toMatchObject({ silencedBy: 'dismissed' });
    expect(getArrivalVisit(threeHoursOn + VISIT_MAX_GAP_MS)).toBeNull();
  });

  it('ends when another gym is detected', () => {
    publishArrival(switchToB, START);
    dismissArrival(START);
    publishArrival(stayedAtA, START + 1_000);
    expect(getArrivalVisit(START + 1_000)).toMatchObject({ silencedBy: null, place: { gymUuid: 'gym-a' } });
    expect(getArrivalVisit(START + 1_000)?.place.gymUuid).not.toBe('gym-b');
  });

  it('is settled by a pick, before or after the gym is found', () => {
    publishArrival(switchToB, START);
    noteExplicitBoardPick(START);
    expect(getArrival()).toBeNull();
    expect(getArrivalVisit(START)).toMatchObject({ silencedBy: 'picked' });

    clearArrival();
    noteExplicitBoardPick(START);
    expect(hasPickedThisOpening()).toBe(true);
    expect(getArrivalVisit(START)).toBeNull();
    publishArrival({ outcome: 'none', reason: 'picked', place: switchToB.place }, START + 2_000);
    expect(getArrivalVisit(START + 2_000)).toMatchObject({ silencedBy: 'picked', place: { gymUuid: 'gym-b' } });
  });

  it('forgets a pick’s hold on the scan at the next opening, not what it said of the gym', () => {
    publishArrival(switchToB, START);
    noteExplicitBoardPick(START);
    beginArrivalOpening(START + 60_000);
    expect(hasPickedThisOpening()).toBe(false);
    expect(getArrivalVisit(START + 60_000)).toMatchObject({ silencedBy: 'picked' });
  });

  it('goes at sign-out, with everything else', () => {
    publishArrival(switchToB, START);
    noteExplicitBoardPick(START);
    clearArrival();
    expect(getArrival()).toBeNull();
    expect(getArrivalVisit(START)).toBeNull();
    expect(hasPickedThisOpening()).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it('stores the gym’s id and listed position, and no name', () => {
    publishArrival(switchToB, START);
    dismissArrival(START);
    coldStart();
    expect(getArrivalVisit(START)?.place).toEqual({
      gymUuid: 'gym-b',
      gymName: null,
      boardUuid: null,
      latitude: GYM_B.latitude,
      longitude: GYM_B.longitude,
    });
    expect([...storage.values.values()].join()).not.toContain('Bravo');
  });

  it.each(['not json', '{}', '{"place":{}, "lastDetectedAt": 1}', '[]', 'null'])('reads %s as no visit', (stored) => {
    storage.values.set('visit', stored);
    expect(getArrivalVisit(START)).toBeNull();
  });

  it('works for one launch without storage', () => {
    resetArrivalStoreForTests();
    publishArrival(switchToB, START);
    dismissArrival(START);
    expect(getArrivalVisit(START)).toMatchObject({ silencedBy: 'dismissed' });
  });
});

describe('the event', () => {
  it('goes once a visit and finding, across launches, with two words and nothing else', () => {
    publishArrival(switchToB, START);
    publishArrival(switchToB, START + 1_000);
    coldStart();
    publishArrival(switchToB, START + 60_000);
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Gym Arrival Found', {
      evidence: 'serial',
      outcome: 'switch',
    });
  });

  it('goes again for a different finding, and for the next visit', () => {
    publishArrival(switchToB, START);
    publishArrival({ ...switchToB, outcome: 'ask', boards: [boardAtB, boardAtB] }, START + 1_000);
    publishArrival(switchToB, START + 1_000 + VISIT_MAX_GAP_MS);
    expect(analytics.track).toHaveBeenCalledTimes(3);
  });

  it('never goes when nothing was found', () => {
    publishArrival(stayedAtA, START);
    publishArrival(nothingFound, START);
    expect(analytics.track).not.toHaveBeenCalled();
  });
});
