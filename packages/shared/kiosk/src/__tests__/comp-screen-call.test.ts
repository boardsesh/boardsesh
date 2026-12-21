import { describe, expect, it } from 'vitest';
import { buildCompScreenModel, compServerClockOffset, isCompCallVisible, type CompCall } from '../comp-screen';
import { OPEN_C, buildCompScreenFixture, entrantUuid } from '../comp-screen/fixtures';
import type { CompCallKind, CompLiveSnapshot } from '../comp-screen/snapshot-types';

describe('isCompCallVisible', () => {
  it.each<[string, number, boolean]>([
    ['just made', 0, true],
    ['last millisecond', 5_999, true],
    ['six seconds on', 6_000, false],
    ['a minute old (a reload)', 60_000, false],
    ['slightly ahead of this clock', -500, true],
    ['far in the future (bad timestamp)', -7_000, false],
  ])('%s', (_label, ageMs, visible) => {
    expect(isCompCallVisible(1_000_000, 1_000_000 + ageMs)).toBe(visible);
  });
});

describe('compServerClockOffset', () => {
  it('is the server clock minus the local clock at arrival', () => {
    expect(compServerClockOffset('2026-12-12T05:00:10.000Z', Date.parse('2026-12-12T05:00:00.000Z'))).toBe(10_000);
    expect(compServerClockOffset('not a time', 5)).toBe(0);
  });
});

function withCall(kind: CompCallKind, name: string, position: number): { snapshot: CompLiveSnapshot; now: number } {
  const fixture = buildCompScreenFixture('climb-live');
  return {
    now: fixture.now,
    snapshot: {
      ...fixture.snapshot,
      lastCall: {
        kind,
        entrantUuid: entrantUuid(OPEN_C, name),
        rungUuid: OPEN_C.rungs[position - 1].uuid,
        at: new Date(fixture.now - 1_000).toISOString(),
      },
    },
  };
}

function callFor(kind: CompCallKind, name: string, position = 5): CompCall | null {
  const { snapshot, now } = withCall(kind, name, position);
  const model = buildCompScreenModel(snapshot, now);
  return model && 'call' in model ? model.call : null;
}

describe('resolving lastCall', () => {
  it.each<[CompCallKind, string, Partial<CompCall>]>([
    ['sent', 'Ana P.', { kind: 'sent', nextClimbNumber: 6, lives: { left: 1, total: 3 } }],
    ['life_lost', 'Mia R.', { kind: 'life_lost', lives: { left: 2, total: 3 } }],
    ['out', 'Ola F.', { kind: 'out', place: 5, sharedPlace: true, gradeReached: '6b/V4' }],
    ['through_all', 'Sam K.', { kind: 'through_all', gradeLabel: '6c/V5' }],
    ['winner', 'Ned O.', { kind: 'winner', divisionName: 'Open', gradeReached: '6c/V5' }],
  ])('%s for %s', (kind, name, expected) => {
    expect(callFor(kind, name)).toMatchObject(expected);
  });

  it('leads nowhere after a send on the last climb of the ladder', () => {
    const fixture = buildCompScreenFixture('climb-live-final-four');
    const lastRung = OPEN_C.rungs[OPEN_C.rungs.length - 1];
    const snapshot: CompLiveSnapshot = {
      ...fixture.snapshot,
      lastCall: {
        kind: 'sent',
        entrantUuid: entrantUuid(OPEN_C, 'Ned O.'),
        rungUuid: lastRung.uuid,
        at: new Date(fixture.now - 1_000).toISOString(),
      },
    };
    const model = buildCompScreenModel(snapshot, fixture.now);
    expect(model && 'call' in model ? model.call : null).toMatchObject({ kind: 'sent', nextClimbNumber: null });
  });

  it('names a climber who kept their name off screens by running order', () => {
    expect(callFor('life_lost', '#7')?.entrant).toMatchObject({ screenName: null, runningOrder: 7 });
  });

  it('expires at six seconds after the call on the server clock', () => {
    const { snapshot } = withCall('sent', 'Ana P.', 5);
    const call = callFor('sent', 'Ana P.');
    expect(call?.expiresAt).toBe(Date.parse(snapshot.lastCall?.at ?? '') + 6_000);
  });

  it('shows nothing for an entrant it cannot find or a kind it does not know', () => {
    const { snapshot, now } = withCall('sent', 'Ana P.', 5);
    const unknownEntrant = { ...snapshot, lastCall: { ...snapshot.lastCall!, entrantUuid: 'nobody' } };
    const unknownKind = { ...snapshot, lastCall: { ...snapshot.lastCall!, kind: 'flash' as CompCallKind } };
    for (const changed of [unknownEntrant, unknownKind]) {
      const model = buildCompScreenModel(changed, now);
      expect(model && 'call' in model ? model.call : 'missing').toBeNull();
    }
  });
});
