import { describe, expect, it } from 'vitest';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import {
  EMPTY_COMP_SNAPSHOT_ENTRY,
  isNewerSnapshot,
  mergeSnapshotEntry,
  serverClockOffsetMs,
} from '../comp-live-snapshot';

function snapshot(
  revision: number,
  lastSeq: number | null,
  overrides: Partial<CompLiveSnapshot> = {},
): CompLiveSnapshot {
  return {
    phase: 'live',
    liveCategoryUuid: 'category-1',
    revision,
    lastSeq,
    serverTime: '2027-01-16T18:00:00.000Z',
    lastCall: null,
    categories: [],
    comp: {
      uuid: 'comp-1',
      gymUuid: 'gym-1',
      boardUuid: 'board-1',
      boardName: 'Main wall',
      name: 'Winter ladder',
      description: null,
      registrationUrl: null,
      startsAt: null,
      status: 'live',
      categories: [],
    },
    ...overrides,
  };
}

describe('isNewerSnapshot', () => {
  it.each([
    ['nothing shown yet', null, snapshot(1, null), true],
    ['higher revision', snapshot(3, 40), snapshot(4, 2), true],
    ['lower revision', snapshot(4, 2), snapshot(3, 40), false],
    ['same revision, later score event', snapshot(4, 10), snapshot(4, 11), true],
    ['same revision, earlier score event', snapshot(4, 11), snapshot(4, 10), false],
    ['same revision and seq: a fresh copy lands', snapshot(4, 11), snapshot(4, 11), true],
    [
      'same revision and seq, later server time',
      snapshot(4, 11),
      snapshot(4, 11, { serverTime: '2027-01-16T18:00:05.000Z' }),
      true,
    ],
    [
      'same revision and seq, earlier server time',
      snapshot(4, 11, { serverTime: '2027-01-16T18:00:05.000Z' }),
      snapshot(4, 11),
      false,
    ],
    ['same revision and seq, unreadable time', snapshot(4, 11), snapshot(4, 11, { serverTime: 'garbage' }), true],
    ['no events yet counts before the first', snapshot(4, 0), snapshot(4, null), false],
    ['first event after none', snapshot(4, null), snapshot(4, 0), true],
  ])('%s', (_label, current, incoming, expected) => {
    expect(isNewerSnapshot(current, incoming)).toBe(expected);
  });

  it('always takes a snapshot of another comp', () => {
    const other = snapshot(1, null);
    other.comp = { ...other.comp, uuid: 'comp-2' };
    expect(isNewerSnapshot(snapshot(9, 99), other)).toBe(true);
  });
});

describe('serverClockOffsetMs', () => {
  it('is how far the server runs ahead', () => {
    expect(serverClockOffsetMs('2027-01-16T18:00:05.000Z', Date.parse('2027-01-16T18:00:00.000Z'))).toBe(5_000);
    expect(serverClockOffsetMs('2027-01-16T17:59:58.000Z', Date.parse('2027-01-16T18:00:00.000Z'))).toBe(-2_000);
  });

  it('is null for a time that does not parse', () => {
    expect(serverClockOffsetMs('not a time', 0)).toBeNull();
  });
});

describe('mergeSnapshotEntry', () => {
  const receivedAt = Date.parse('2027-01-16T18:00:00.000Z');

  it('keeps a newer snapshot with its clock offset', () => {
    const merged = mergeSnapshotEntry(
      undefined,
      snapshot(1, 1, { serverTime: '2027-01-16T18:00:03.000Z' }),
      receivedAt,
    );
    expect(merged.snapshot?.revision).toBe(1);
    expect(merged.serverClockOffsetMs).toBe(3_000);
  });

  it('returns the current entry untouched for an older snapshot', () => {
    const current = mergeSnapshotEntry(undefined, snapshot(5, 1), receivedAt);
    expect(mergeSnapshotEntry(current, snapshot(4, 9), receivedAt)).toBe(current);
  });

  it('keeps the previous offset when the new server time does not parse', () => {
    const current = { snapshot: snapshot(1, 1), serverClockOffsetMs: 1_500 };
    const merged = mergeSnapshotEntry(current, snapshot(2, 1, { serverTime: 'garbage' }), receivedAt);
    expect(merged.snapshot?.revision).toBe(2);
    expect(merged.serverClockOffsetMs).toBe(1_500);
  });

  it('starts empty', () => {
    expect(EMPTY_COMP_SNAPSHOT_ENTRY).toEqual({ snapshot: null, serverClockOffsetMs: 0 });
  });
});
