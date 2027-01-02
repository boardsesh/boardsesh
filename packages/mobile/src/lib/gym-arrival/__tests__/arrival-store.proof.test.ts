// @vitest-environment jsdom
// What the store keeps of the proof that the climber is at a gym, which a visit alone isn't.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));

import type { ArrivalDecision } from '../arrival-decision';
import { placeOfBoard } from '../arrival-place';
import {
  clearArrival,
  getArrivalVisit,
  isShownToBeAt,
  notePresence,
  openArrivalsFor,
  publishArrival,
  resetArrivalStoreForTests,
} from '../arrival-store';
import { VISIT_MAX_GAP_MS } from '../arrival-visit';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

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
  place: placeOfBoard(testBoard('a1', GYM_A)),
};
const START = 1_800_000_000_000;
const ME = 'me';

const publish = (decision: ArrivalDecision, nowMs = START) =>
  publishArrival(decision, { userId: ME, detectedAt: nowMs, settled: true }, nowMs);

let values = new Map<string, string>();
const coldStart = () => {
  resetArrivalStoreForTests({
    getString: (key) => values.get(key),
    set: (key, stored) => void values.set(key, typeof stored === 'string' ? stored : ''),
    remove: (key) => values.delete(key),
  });
  openArrivalsFor(ME);
};

beforeEach(() => {
  values = new Map();
  coldStart();
});

describe('the proof that the climber is at a gym', () => {
  const visitB = () => publish(switchToB);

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
    for (const leave of [() => notePresence(ME, 'elsewhere', START), () => publish(stayedAtA), clearArrival]) {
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
