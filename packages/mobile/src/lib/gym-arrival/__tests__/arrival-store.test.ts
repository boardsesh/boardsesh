// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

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
  getUndoneSwitches,
  isBoundByArrival,
  hasPickedThisOpening,
  isShownToBeAt,
  markBoundByArrival,
  noteArrivalUndone,
  noteExplicitBoardPick,
  notePresence,
  noteStillAtVisit,
  openArrivalsFor,
  publishArrival,
  resetArrivalStoreForTests,
  unsettleArrival,
  useArrival,
  withdrawArrival,
} from '../arrival-store';
import { MAX_UNDONE_PAIRS } from '../arrival-record';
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
const ME = 'me';

/** As the runtime does it: settled, from a scan that ended just now. */
function publish(
  decision: ArrivalDecision,
  nowMs: number,
  overrides: Partial<Parameters<typeof publishArrival>[1]> = {},
) {
  publishArrival(decision, { userId: ME, detectedAt: nowMs, settled: true, ...overrides }, nowMs);
}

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
const coldStart = () => {
  resetArrivalStoreForTests(storage);
  openArrivalsFor(ME);
};

beforeEach(() => {
  analytics.track.mockClear();
  storage = fakeStorage();
  coldStart();
});

describe('what was found', () => {
  it('is there to read until nothing is', () => {
    publish(switchToB, START);
    expect(getArrival(ME, START)).toEqual({ ...switchToB, userId: ME, detectedAt: START, settled: true });
    publish(nothingFound, START + 1_000);
    expect(getArrival(ME, START)).toBeNull();
  });

  it('keeps one object while the finding stays the same, so the card does not redraw', () => {
    publish(switchToB, START);
    const first = getArrival(ME, START);
    publish({ ...switchToB }, START + 1_000, { detectedAt: START });
    expect(getArrival(ME, START)).toBe(first);
  });

  it('outlives a quick hop out of the app, unsettled, and not a long one', () => {
    publish(switchToB, START);
    beginArrivalOpening(START + ARRIVAL_MAX_AGE_MS);
    expect(getArrival(ME, START)).toMatchObject({ outcome: 'switch', settled: false });
    beginArrivalOpening(START + ARRIVAL_MAX_AGE_MS + 1);
    expect(getArrival(ME, START)).toBeNull();
  });

  it('is nothing once it is 5 minutes old, with no new opening to say so', () => {
    publish(switchToB, START);
    expect(getArrival(ME, START + ARRIVAL_MAX_AGE_MS)).not.toBeNull();
    expect(getArrival(ME, START + ARRIVAL_MAX_AGE_MS + 1)).toBeNull();
    expect(getArrival(ME, START - 1)).toBeNull();
  });

  it('counts those 5 minutes from the scan, however late the answer came', () => {
    publish(switchToB, START, { detectedAt: START - 60_000 });
    expect(getArrival(ME, START + ARRIVAL_MAX_AGE_MS - 60_000)).not.toBeNull();
    expect(getArrival(ME, START + ARRIVAL_MAX_AGE_MS - 59_999)).toBeNull();
    // Heard again by a later scan: the 5 minutes start over.
    publish(switchToB, START + 120_000);
    expect(getArrival(ME, START + 120_000 + ARRIVAL_MAX_AGE_MS)).not.toBeNull();
  });

  it('is nobody else’s', () => {
    publish(switchToB, START);
    expect(getArrival('somebody-else', START)).toBeNull();
    expect(getArrival(null, START)).toBeNull();
    expect(getArrivalVisit('somebody-else', START)).toBeNull();
  });

  it('goes back to unsettled, and settles again, without another event', () => {
    publish(switchToB, START);
    unsettleArrival();
    expect(getArrival(ME, START)).toMatchObject({ outcome: 'switch', settled: false });
    publish(switchToB, START);
    expect(getArrival(ME, START)).toMatchObject({ settled: true });
    expect(analytics.track).toHaveBeenCalledOnce();
  });

  it('comes down for a connect or a session without ending the visit', () => {
    publish(switchToB, START);
    withdrawArrival();
    expect(getArrival(ME, START)).toBeNull();
    expect(getArrivalVisit(ME, START)).toMatchObject({ silencedBy: null, place: { gymUuid: 'gym-b' } });
  });

  it('is not kept for the next launch', () => {
    publish(switchToB, START);
    coldStart();
    expect(getArrival(ME, START)).toBeNull();
  });
});

describe('the visit', () => {
  it('remembers a ✕ across launches until 4 hours after the gym was last detected', () => {
    publish(switchToB, START);
    dismissArrival(START);
    expect(getArrival(ME, START)).toBeNull();

    coldStart();
    const threeHoursOn = START + 3 * 60 * 60 * 1000;
    expect(getArrivalVisit(ME, threeHoursOn)).toMatchObject({ silencedBy: 'dismissed' });
    // Detected again: the 4 hours count from here.
    publish({ outcome: 'none', reason: 'silenced', place: switchToB.place }, threeHoursOn);
    expect(getArrivalVisit(ME, threeHoursOn + VISIT_MAX_GAP_MS - 1)).toMatchObject({ silencedBy: 'dismissed' });
    expect(getArrivalVisit(ME, threeHoursOn + VISIT_MAX_GAP_MS)).toBeNull();
  });

  it('ends when another gym is detected', () => {
    publish(switchToB, START);
    dismissArrival(START);
    publish(stayedAtA, START + 1_000);
    expect(getArrivalVisit(ME, START + 1_000)).toMatchObject({ silencedBy: null, place: { gymUuid: 'gym-a' } });
    expect(getArrivalVisit(ME, START + 1_000)?.place.gymUuid).not.toBe('gym-b');
  });

  it('is settled by a pick, before or after the gym is found', () => {
    publish(switchToB, START);
    noteExplicitBoardPick(boardAtB, START);
    expect(getArrival(ME, START)).toBeNull();
    expect(getArrivalVisit(ME, START)).toMatchObject({ silencedBy: 'picked' });

    coldStart();
    clearArrival();
    openArrivalsFor(ME);
    noteExplicitBoardPick(boardAtB, START);
    expect(hasPickedThisOpening()).toBe(true);
    expect(getArrivalVisit(ME, START)).toBeNull();
    publish({ outcome: 'none', reason: 'picked', place: switchToB.place }, START + 2_000);
    expect(getArrivalVisit(ME, START + 2_000)).toMatchObject({ silencedBy: 'picked', place: { gymUuid: 'gym-b' } });
  });

  it('forgets a pick’s hold on the scan at the next opening, not what it said of the gym', () => {
    publish(switchToB, START);
    noteExplicitBoardPick(boardAtB, START);
    beginArrivalOpening(START + 60_000);
    expect(hasPickedThisOpening()).toBe(false);
    expect(getArrivalVisit(ME, START + 60_000)).toMatchObject({ silencedBy: 'picked' });
  });

  it('carries on while a position says the climber is still there, and not for anybody else', () => {
    publish(switchToB, START);
    dismissArrival(START);
    const later = START + 3 * 60 * 60 * 1000;
    noteStillAtVisit('somebody-else', later);
    expect(getArrivalVisit(ME, later)?.lastDetectedAt).toBe(START);
    noteStillAtVisit(ME, later);
    expect(getArrivalVisit(ME, later + 2 * 60 * 60 * 1000)).toMatchObject({ silencedBy: 'dismissed' });
    clearArrival();
    noteStillAtVisit(ME, later);
    expect(getArrivalVisit(ME, later)).toBeNull();
  });

  it('goes at sign-out, with everything else', () => {
    publish(switchToB, START);
    noteExplicitBoardPick(boardAtB, START);
    clearArrival();
    expect(getArrival(ME, START)).toBeNull();
    expect(getArrivalVisit(ME, START)).toBeNull();
    expect(hasPickedThisOpening()).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it('stores the gym’s id and listed position, and no name', () => {
    publish(switchToB, START);
    dismissArrival(START);
    coldStart();
    expect(getArrivalVisit(ME, START)?.place).toEqual({
      gymUuid: 'gym-b',
      gymName: null,
      boardUuid: null,
      latitude: GYM_B.latitude,
      longitude: GYM_B.longitude,
    });
    expect([...storage.values.values()].join()).not.toContain('Bravo');
  });

  it.each([
    'not json',
    '{}',
    '[]',
    'null',
    '{"userId":"me"}',
    '{"userId":"me","visit":{"place":{},"lastDetectedAt":1},"undone":[{"gymUuid":"gym-b"},7]}',
    `{"visit":{"place":{"gymUuid":"gym-b"},"lastDetectedAt":${START}}}`,
  ])('reads %s as nothing kept, and sign-out removes it', (stored) => {
    storage.values.set('record', stored);
    expect(getArrivalVisit(ME, START)).toBeNull();
    expect(getUndoneSwitches(ME)).toEqual([]);
    clearArrival();
    expect(storage.values.size).toBe(0);
  });

  it('works for one launch without storage', () => {
    resetArrivalStoreForTests();
    openArrivalsFor(ME);
    publish(switchToB, START);
    dismissArrival(START);
    expect(getArrivalVisit(ME, START)).toMatchObject({ silencedBy: 'dismissed' });
  });
});

describe('a switch undone', () => {
  const undo = (nowMs: number) => noteArrivalUndone({ userId: ME, place: switchToB.place, board: boardAtB }, nowMs);
  const pair = { gymUuid: 'gym-b', boardUuid: 'b1' };

  it('silences the visit, and is remembered long after it, across launches', () => {
    publish(switchToB, START);
    undo(START);
    expect(getArrival(ME, START)).toBeNull();
    expect(getArrivalVisit(ME, START)).toMatchObject({ silencedBy: 'dismissed' });
    coldStart();
    expect(getArrivalVisit(ME, START + VISIT_MAX_GAP_MS)).toBeNull();
    expect(getUndoneSwitches(ME)).toEqual([pair]);
    // The next visit starts a new record of itself, not of this.
    publish(switchToB, START + 10 * VISIT_MAX_GAP_MS);
    expect(getUndoneSwitches(ME)).toEqual([pair]);
  });

  it('is taken back when the climber picks that board, and by no other pick or ✕', () => {
    undo(START);
    noteExplicitBoardPick(boardAtA, START);
    noteExplicitBoardPick({ ...boardAtB, gymUuid: 'gym-c' }, START);
    dismissArrival(START);
    expect(getUndoneSwitches(ME)).toEqual([pair]);
    noteExplicitBoardPick(boardAtB, START);
    expect(getUndoneSwitches(ME)).toEqual([]);
    coldStart();
    expect(getUndoneSwitches(ME)).toEqual([]);
  });

  it('is taken back by a pick of a copy that does not say its gym', () => {
    undo(START);
    noteExplicitBoardPick({ uuid: 'b1', gymUuid: undefined }, START);
    expect(getUndoneSwitches(ME)).toEqual([]);
  });

  it('is the account’s own, and goes at sign-out', () => {
    undo(START);
    openArrivalsFor('somebody-else');
    expect(getUndoneSwitches('somebody-else')).toEqual([]);
    publish(switchToB, START, { userId: 'somebody-else' });
    expect(getUndoneSwitches(ME)).toEqual([]);

    coldStart();
    undo(START);
    clearArrival();
    expect(getUndoneSwitches(ME)).toEqual([]);
    expect(storage.values.size).toBe(0);
  });

  it('keeps the last 50, each once', () => {
    for (let index = 0; index < MAX_UNDONE_PAIRS + 5; index += 1) {
      noteArrivalUndone({ userId: ME, place: switchToB.place, board: { uuid: `b${index}` } }, START);
      noteArrivalUndone({ userId: ME, place: switchToB.place, board: { uuid: `b${index}` } }, START);
    }
    const kept = getUndoneSwitches(ME).map(({ boardUuid }) => boardUuid);
    expect(kept).toHaveLength(MAX_UNDONE_PAIRS);
    expect([kept[0], kept.at(-1)]).toEqual(['b5', `b${MAX_UNDONE_PAIRS + 4}`]);
  });
});

describe('the board a switch put them on', () => {
  const isBound = (uuid: string | null, userId: string | null = ME) => isBoundByArrival(userId, uuid);

  it('is not their own pick, across launches, until they pick one', () => {
    publish(switchToB, START);
    markBoundByArrival({ userId: ME, board: boardAtB });
    // The switch is only starting, so what was found is still there.
    expect(getArrival(ME, START)).not.toBeNull();
    expect([isBound('b1'), isBound('a1'), isBound(null), isBound('b1', null)]).toEqual([true, false, false, false]);
    // The visit goes on: only ✕, Undo and a pick silence it.
    expect(getArrivalVisit(ME, START)).toMatchObject({ silencedBy: null });
    coldStart();
    expect(isBound('b1')).toBe(true);
    noteExplicitBoardPick(boardAtB, START);
    coldStart();
    expect(isBound('b1')).toBe(false);
  });

  it('is the one they go back to by Undo, when a switch had put them on that too', () => {
    markBoundByArrival({ userId: ME, board: boardAtA });
    markBoundByArrival({ userId: ME, board: boardAtB });
    noteArrivalUndone({ userId: ME, place: switchToB.place, board: boardAtB, boundBefore: 'a1' }, START);
    expect([isBound('a1'), isBound('b1')]).toEqual([true, false]);
  });

  it('is the one before when nothing came of the switch, unless they picked one meanwhile', () => {
    markBoundByArrival({ userId: ME, board: boardAtA });
    markBoundByArrival({ userId: ME, board: boardAtB })();
    expect([isBound('a1'), isBound('b1')]).toEqual([true, false]);
    const unmark = markBoundByArrival({ userId: ME, board: boardAtB });
    noteExplicitBoardPick(boardAtA, START);
    unmark();
    expect([isBound('a1'), isBound('b1')]).toEqual([false, false]);
  });

  it('is nobody else’s, and nothing after sign-out', () => {
    markBoundByArrival({ userId: 'somebody-else', board: boardAtB });
    expect(isBound('b1', 'somebody-else')).toBe(false);
    markBoundByArrival({ userId: ME, board: boardAtB });
    clearArrival();
    markBoundByArrival({ userId: ME, board: boardAtB });
    expect(isBound('b1')).toBe(false);
  });
});

describe('after sign-out', () => {
  it('takes nothing more, until the runtime opens it for who signs in next', () => {
    clearArrival();
    publish(switchToB, START);
    noteArrivalUndone({ userId: ME, place: switchToB.place, board: boardAtB }, START);
    expect(getArrival(ME, START)).toBeNull();
    expect(storage.values.size).toBe(0);
    openArrivalsFor(ME);
    publish(switchToB, START);
    expect(getArrival(ME, START)).not.toBeNull();
  });
});

describe('useArrival', () => {
  beforeEach(() => vi.useFakeTimers({ now: START }));
  afterEach(() => vi.useRealTimers());

  it('takes the card away by itself when the finding gets too old', () => {
    publish(switchToB, START);
    const { result, unmount } = renderHook(() => useArrival(ME));
    expect(result.current).toMatchObject({ outcome: 'switch' });
    act(() => void vi.advanceTimersByTime(ARRIVAL_MAX_AGE_MS));
    expect(result.current).not.toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBeNull();
    unmount();
  });
});

describe('the event', () => {
  it('goes once a visit and finding, across launches, with two words and nothing else', () => {
    publish(switchToB, START);
    publish(switchToB, START + 1_000);
    coldStart();
    publish(switchToB, START + 60_000);
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Gym Arrival Found', {
      evidence: 'serial',
      outcome: 'switch',
    });
  });

  it('goes again for a different finding, and for the next visit', () => {
    publish(switchToB, START);
    publish({ ...switchToB, outcome: 'ask', boards: [boardAtB, boardAtB] }, START + 1_000);
    publish(switchToB, START + 1_000 + VISIT_MAX_GAP_MS);
    expect(analytics.track).toHaveBeenCalledTimes(3);
  });

  it('never goes when nothing was found', () => {
    publish(stayedAtA, START);
    publish(nothingFound, START);
    expect(analytics.track).not.toHaveBeenCalled();
  });
});

describe('the proof that the climber is at a gym', () => {
  const visitB = () => publish(switchToB, START);

  it('needs more than a visit, outlives a restart, and is for that gym and climber only', () => {
    visitB();
    notePresence(ME, 'unknown', START);
    expect(isShownToBeAt(ME, 'gym-b', START)).toBe(false);
    notePresence(ME, 'here', START);
    coldStart();
    expect(isShownToBeAt(ME, 'gym-b', START)).toBe(true);
    expect(isShownToBeAt(ME, 'gym-a', START)).toBe(false);
    expect(isShownToBeAt('somebody-else', 'gym-b', START)).toBe(false);
  });

  it('lasts 15 minutes from the proof, however long weaker signs carry the visit on', () => {
    visitB();
    notePresence(ME, 'here', START);
    const later = START + 15 * 60_000;
    publish(switchToB, later);
    notePresence(ME, 'unknown', later);
    expect(isShownToBeAt(ME, 'gym-b', later)).toBe(true);
    expect(isShownToBeAt(ME, 'gym-b', later + 1)).toBe(false);
    // The visit itself has its 4 hours, and a new proof its own 15 minutes.
    expect(getArrivalVisit(ME, later + VISIT_MAX_GAP_MS - 1)).not.toBeNull();
    notePresence(ME, 'here', later + 1);
    expect(isShownToBeAt(ME, 'gym-b', later + 1)).toBe(true);
    // The same scan read again later is no newer.
    notePresence(ME, 'here', later + 60_000, later + 1);
    expect(isShownToBeAt(ME, 'gym-b', later + 1 + 15 * 60_000)).toBe(true);
    expect(isShownToBeAt(ME, 'gym-b', later + 2 + 15 * 60_000)).toBe(false);
  });

  it('goes when a position says elsewhere, when another gym is found, and at sign-out', () => {
    for (const leave of [() => notePresence(ME, 'elsewhere', START), () => publish(stayedAtA, START), clearArrival]) {
      openArrivalsFor(ME);
      visitB();
      notePresence(ME, 'here', START);
      expect(isShownToBeAt(ME, 'gym-b', START)).toBe(true);
      leave();
      expect(isShownToBeAt(ME, 'gym-b', START)).toBe(false);
    }
    visitB();
    notePresence(ME, 'here', START);
    expect(isShownToBeAt(ME, 'gym-b', START)).toBe(false);
  });
});
