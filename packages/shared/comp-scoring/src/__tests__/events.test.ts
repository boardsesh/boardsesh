import { describe, expect, it } from 'vitest';
import { prepareEvents } from '../events';
import type { FoldScoreEvent } from '../types';
import { CATEGORY_ID, EventLog, entrantOf, fold, reasonsOf, simpleScenario } from './fixtures';

describe('event order', () => {
  it('folds events by seq whatever order they arrive in', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.top('b', 'r1');
    log.top('a', 'r1');
    const scenario = simpleScenario(['a', 'b', 'c'], 1);
    const inOrder = fold({ ...scenario, events: log.events });
    const shuffled = fold({ ...scenario, events: [log.events[2], log.events[0], log.events[1]] });
    expect(shuffled).toEqual(inOrder);
    expect(entrantOf(shuffled, 'a').rungs).toEqual([
      { rungId: 'r1', position: 1, goes: 2, topped: true, toppedOnGo: 2 },
    ]);
  });

  it('reports the highest seq seen as lastSeq, and null with no events', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.top('a', 'r1', { seq: 9 });
    expect(fold({ ...simpleScenario(['a'], 1), events: log.events }).lastSeq).toBe(9);
    expect(fold(simpleScenario(['a'], 1)).lastSeq).toBeNull();
  });

  it('breaks equal seqs by id so the result stays stable', () => {
    const log = new EventLog();
    log.top('a', 'r1', { id: 'z', seq: 1 });
    log.fall('a', 'r1', { id: 'y', seq: 1 });
    const state = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(entrantOf(state, 'a').rungs[0]).toMatchObject({ goes: 2, toppedOnGo: 2 });
  });
});

describe('duplicates and bad references are reported, not thrown', () => {
  const cases: Array<{ name: string; event: Partial<FoldScoreEvent>; reason: string }> = [
    { name: 'another category', event: { kind: 'top', categoryId: 'other' }, reason: 'wrong_category' },
    { name: 'a kind this version does not know', event: { kind: 'zone' }, reason: 'unknown_kind' },
    { name: 'a top with no entrant', event: { kind: 'top', entrantId: null }, reason: 'missing_entrant' },
    { name: 'an unknown entrant', event: { kind: 'fall', entrantId: 'ghost' }, reason: 'unknown_entrant' },
    { name: 'a withdraw with no rung', event: { kind: 'withdraw', rungId: null }, reason: 'missing_rung' },
    { name: 'an unknown rung', event: { kind: 'top', rungId: 'r99' }, reason: 'unknown_rung' },
    {
      name: 'a swap with no rung',
      event: { kind: 'rung_swapped', entrantId: null, rungId: null },
      reason: 'missing_rung',
    },
    { name: 'a skip of an unknown rung', event: { kind: 'rung_skipped', rungId: 'r99' }, reason: 'unknown_rung' },
    { name: 'a void with no target', event: { kind: 'void', targetEventId: null }, reason: 'missing_target' },
    { name: 'a void of an unknown event', event: { kind: 'void', targetEventId: 'nope' }, reason: 'unknown_target' },
  ];

  it.each(cases)('$name → $reason', ({ event, reason }) => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.raw({ id: 'bad', kind: 'top', entrantId: 'a', rungId: 'r1', targetEventId: null, ...event });
    const state = fold({ ...simpleScenario(['a', 'b'], 1), events: log.events });
    expect(state.rejected).toEqual([{ eventId: 'bad', seq: event.seq ?? 2, reason }]);
    expect(entrantOf(state, 'a').status).toBe('through');
  });

  it('keeps the first copy of a duplicated id and reports the rest', () => {
    const log = new EventLog();
    const fallId = log.fall('a', 'r1');
    log.raw({ id: fallId, kind: 'fall', entrantId: 'a', rungId: 'r1', targetEventId: null });
    const state = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(entrantOf(state, 'a').livesLeft).toBe(2);
    expect(state.rejected).toEqual([{ eventId: fallId, seq: 2, reason: 'duplicate_id' }]);
  });

  it('refuses a void that comes before its target', () => {
    const log = new EventLog();
    log.void('e2');
    log.fall('a', 'r1');
    const state = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(reasonsOf(state)).toEqual({ e1: 'target_not_earlier' });
    expect(entrantOf(state, 'a').livesLeft).toBe(2);
  });

  it('leaves out entrants of other categories or unknown divisions, and their events', () => {
    const scenario = simpleScenario(['a'], 1);
    const strays = [
      { ...scenario.entrants[0], id: 'elsewhere', categoryId: 'other' },
      { ...scenario.entrants[0], id: 'lost', divisionId: 'nowhere' },
    ];
    const log = new EventLog();
    log.top('lost', 'r1');
    const state = fold({ ...scenario, entrants: [...scenario.entrants, ...strays], events: log.events });
    expect(state.ignoredEntrantIds).toEqual(['elsewhere', 'lost']);
    expect(state.entrants.map((entrant) => entrant.entrantId)).toEqual(['a']);
    expect(reasonsOf(state)).toEqual({ e1: 'unknown_entrant' });
  });
});

describe('void', () => {
  // Each row voids the previous event in a chain that starts with a fall.
  const chains = [
    { depth: 1, fallCounts: false, voided: ['e1'] },
    { depth: 2, fallCounts: true, voided: ['e2'] },
    { depth: 3, fallCounts: false, voided: ['e1', 'e3'] },
    { depth: 4, fallCounts: true, voided: ['e2', 'e4'] },
  ];

  it.each(chains)('a chain of $depth void(s) leaves the fall counted: $fallCounts', ({ depth, fallCounts, voided }) => {
    const log = new EventLog();
    let previous = log.fall('a', 'r1');
    for (let step = 0; step < depth; step += 1) {
      previous = log.void(previous);
    }
    const state = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(entrantOf(state, 'a').livesLeft).toBe(fallCounts ? 2 : 3);
    expect(state.voidedEventIds).toEqual(voided);
    expect(state.rejected).toEqual([]);
  });

  it('keeps an event voided while any void of it still stands', () => {
    const log = new EventLog();
    const fall = log.fall('a', 'r1');
    const firstVoid = log.void(fall);
    log.void(fall);
    log.void(firstVoid);
    const state = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(entrantOf(state, 'a').livesLeft).toBe(3);
  });

  it('can void a top: the climber is back on the rung', () => {
    const log = new EventLog();
    log.void(log.top('a', 'r1'));
    const state = fold({ ...simpleScenario(['a', 'b'], 1), events: log.events });
    expect(entrantOf(state, 'a').status).toBe('in');
    expect(state.upNow).toBe('a');
  });

  it('restores a later event that only failed because of the voided one', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.fall('a', 'r1');
    const lastFall = log.fall('a', 'r1');
    const extraFall = log.fall('a', 'r1');
    const before = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(reasonsOf(before)).toEqual({ [extraFall]: 'entrant_out' });
    log.void(lastFall);
    const after = fold({ ...simpleScenario(['a'], 1), events: log.events });
    expect(after.rejected).toEqual([]);
    expect(entrantOf(after, 'a')).toMatchObject({ status: 'out', outReason: 'lives' });
  });
});

describe('lastUndoableEventId', () => {
  it('is the newest event that still counts', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    const top = log.top('b', 'r1');
    log.top('b', 'r1'); // rejected: already topped
    expect(fold({ ...simpleScenario(['a', 'b'], 1), events: log.events }).lastUndoableEventId).toBe(top);
  });

  it('steps back past events already undone', () => {
    const log = new EventLog();
    const fall = log.fall('a', 'r1');
    log.void(log.fall('b', 'r1'));
    expect(fold({ ...simpleScenario(['a', 'b'], 1), events: log.events }).lastUndoableEventId).toBe(fall);
  });

  it('is null with nothing to undo', () => {
    expect(fold(simpleScenario(['a'], 1)).lastUndoableEventId).toBeNull();
  });
});

describe('prepareEvents', () => {
  it('returns only events that still count, without voids', () => {
    const log = new EventLog();
    const fall = log.fall('a', 'r1');
    const top = log.top('a', 'r1');
    log.void(fall);
    const prepared = prepareEvents(CATEGORY_ID, log.events, new Set(['a']), new Set(['r1']));
    expect(prepared.active.map((event) => event.id)).toEqual([top]);
    expect(prepared.voidedEventIds).toEqual([fall]);
  });
});
