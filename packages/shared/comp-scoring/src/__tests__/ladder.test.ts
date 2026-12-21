import { describe, expect, it } from 'vitest';
import type { FoldRung } from '../types';
import {
  EventLog,
  entrantOf,
  fold,
  makeLadder,
  makeRung,
  reasonsOf,
  simpleScenario,
  withRungStates,
  withStatus,
} from './fixtures';

/** r1 done, r2 live with spares s2a and s2b, r3 pending. */
function ladderWithSpares(): FoldRung[] {
  return [
    ...makeLadder(3, 2),
    makeRung('s2a', 2, { spareOfRungId: 'r2' }),
    makeRung('s2b', 2, { spareOfRungId: 'r2' }),
  ];
}

function spareScenario() {
  return { ...simpleScenario(['a', 'b', 'c'], 2, 3), rungs: ladderWithSpares() };
}

/** a, b and c topped r1; on r2 a fell twice, b topped, c fell three times (out). */
function goesBeforeSwap(log: EventLog) {
  for (const entrantId of ['a', 'b', 'c']) {
    log.top(entrantId, 'r1');
  }
  log.fall('a', 'r2');
  log.top('b', 'r2');
  log.fall('c', 'r2');
  log.fall('a', 'r2');
  log.fall('c', 'r2');
  log.fall('c', 'r2');
}

describe('rung_swapped', () => {
  it('cancels every go on the old rung: lives come back and tops are undone', () => {
    const log = new EventLog();
    goesBeforeSwap(log);
    const swap = log.swap('r2');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(state.entrants.map(({ entrantId, status, livesLeft }) => ({ entrantId, status, livesLeft }))).toEqual([
      { entrantId: 'a', status: 'in', livesLeft: 3 },
      { entrantId: 'b', status: 'in', livesLeft: 3 },
      { entrantId: 'c', status: 'in', livesLeft: 3 },
    ]);
    expect(state.liveRung).toMatchObject({ rungId: 's2a', position: 2, inCount: 3, throughCount: 0 });
    expect(state.ladder[1]).toEqual({
      position: 2,
      rungId: 's2a',
      primaryRungId: 'r2',
      replacedRungIds: ['r2'],
      phase: 'live',
    });
    expect(state.upNow).toBe('a');
    expect(state.lastUndoableEventId).toBe(swap);
    expect(state.rejected).toEqual([]);
  });

  it('counts goes on the spare, and treats a late go on the old rung as cancelled', () => {
    const log = new EventLog();
    goesBeforeSwap(log);
    log.swap('r2');
    log.fall('a', 's2a');
    log.top('a', 'r2');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(entrantOf(state, 'a')).toMatchObject({ livesLeft: 2, status: 'in' });
    expect(state.rejected).toEqual([]);
  });

  it('uses the spares in order and refuses a swap when none is left', () => {
    const log = new EventLog();
    log.swap('r2');
    log.swap('s2a');
    const third = log.swap('s2b');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(state.ladder[1]).toMatchObject({ rungId: 's2b', replacedRungIds: ['r2', 's2a'] });
    expect(reasonsOf(state)).toEqual({ [third]: 'no_spare' });
  });

  it('refuses a swap of a rung that is not the one climbed at its position', () => {
    const log = new EventLog();
    log.swap('r2');
    const stale = log.swap('r2');
    const unused = log.swap('s2b');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(reasonsOf(state)).toEqual({ [stale]: 'rung_not_active', [unused]: 'rung_not_active' });
  });

  it('rejects goes on a spare that never took over', () => {
    const log = new EventLog();
    for (const entrantId of ['a', 'b', 'c']) {
      log.top(entrantId, 'r1');
    }
    const early = log.fall('a', 's2a');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(reasonsOf(state)).toEqual({ [early]: 'rung_not_active' });
    expect(entrantOf(state, 'a').livesLeft).toBe(3);
  });

  it('voiding the swap brings the old goes back and rejects the spare goes', () => {
    const log = new EventLog();
    goesBeforeSwap(log);
    const swap = log.swap('r2');
    const spareFall = log.fall('a', 's2a');
    log.void(swap);
    const state = fold({ ...spareScenario(), events: log.events });
    expect(state.liveRung?.rungId).toBe('r2');
    expect(entrantOf(state, 'a').livesLeft).toBe(1);
    expect(entrantOf(state, 'b').status).toBe('through');
    expect(entrantOf(state, 'c')).toMatchObject({ status: 'out', outRungId: 'r2' });
    expect(reasonsOf(state)).toEqual({ [spareFall]: 'rung_not_active' });
  });

  it('follows a spare of a spare to its position and ignores a spare of nothing', () => {
    const rungs = [
      ...makeLadder(3, 2),
      makeRung('s2a', 2, { spareOfRungId: 'r2' }),
      makeRung('s2aa', 2, { spareOfRungId: 's2a' }),
      makeRung('orphan', 9, { spareOfRungId: 'gone' }),
    ];
    const log = new EventLog();
    log.swap('r2');
    log.swap('s2a');
    const orphanGo = log.fall('a', 'orphan');
    const state = fold({ ...simpleScenario(['a'], 2, 3), rungs, events: log.events });
    expect(state.ladder.map((position) => position.rungId)).toEqual(['r1', 's2aa', 'r3']);
    expect(reasonsOf(state)).toEqual({ [orphanGo]: 'rung_not_active' });
  });

  it('stays live when the host marks the swapped-out rung skipped and the spare live', () => {
    const log = new EventLog();
    log.swap('r2');
    const rungs = withRungStates(ladderWithSpares(), { r2: 'skipped', s2a: 'live' });
    const state = fold({ ...spareScenario(), rungs, events: log.events });
    expect(state.ladder[1].phase).toBe('live');
    expect(state.liveRung?.rungId).toBe('s2a');
  });
});

describe('spare takeover order', () => {
  // [id, spare of, position]. Each case swaps the rung climbed at position 1
  // until no spare is left; `order` is who takes over, first to last.
  const cases: Array<{ name: string; spares: Array<[string, string, number]>; order: string[] }> = [
    {
      name: 'a spare of a spare follows its parent even when its id sorts first',
      spares: [
        ['z-parent', 'r1', 1],
        ['a-child', 'z-parent', 1],
      ],
      order: ['z-parent', 'a-child'],
    },
    {
      name: 'two spares of the same rung keep id order at the same position',
      spares: [
        ['s-b', 'r1', 1],
        ['s-a', 'r1', 1],
      ],
      order: ['s-a', 's-b'],
    },
    {
      name: 'spares of the same rung go by position before id',
      spares: [
        ['a-late', 'r1', 3],
        ['z-early', 'r1', 1],
      ],
      order: ['z-early', 'a-late'],
    },
    {
      name: 'a three-deep chain hands down one level at a time',
      spares: [
        ['a-3', 'b-2', 1],
        ['b-2', 'c-1', 1],
        ['c-1', 'r1', 1],
      ],
      order: ['c-1', 'b-2', 'a-3'],
    },
    {
      name: 'a broken spare hands over to its own spare before its sibling',
      spares: [
        ['s1', 'r1', 1],
        ['s2', 'r1', 1],
        ['c1', 's1', 1],
      ],
      order: ['s1', 'c1', 's2'],
    },
  ];

  it.each(cases)('$name', ({ spares, order }) => {
    const rungs = [
      ...makeLadder(2, 1),
      ...spares.map(([id, spareOfRungId, position]) => makeRung(id, position, { spareOfRungId })),
    ];
    const swappedOut = ['r1', ...order.slice(0, -1)];
    const log = new EventLog();
    for (const rungId of swappedOut) {
      log.swap(rungId);
    }
    const oneTooMany = log.swap(order.at(-1) ?? '');
    const state = fold({ ...simpleScenario(['a'], 1, 2), rungs, events: log.events });
    expect(state.ladder[0]).toMatchObject({ rungId: order.at(-1), replacedRungIds: swappedOut });
    expect(reasonsOf(state)).toEqual({ [oneTooMany]: 'no_spare' });
  });
});

describe('rung_skipped', () => {
  it('cancels the goes on the rung; a climber out on it comes back', () => {
    const log = new EventLog();
    goesBeforeSwap(log);
    log.skip('r2');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(state.ladder[1].phase).toBe('skipped');
    expect(state.liveRung).toBeNull();
    expect(state.entrants.map(({ status, livesLeft }) => ({ status, livesLeft }))).toEqual([
      { status: 'through', livesLeft: 3 },
      { status: 'through', livesLeft: 3 },
      { status: 'through', livesLeft: 3 },
    ]);
    expect(state.hostPrompt).toBe('next_rung');
  });

  it('lets climbers go straight from the rung below to the rung above', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.skip('r2');
    log.top('a', 'r3');
    const rungs = withRungStates(ladderWithSpares(), { r2: 'done', r3: 'live' });
    const state = fold({ ...spareScenario(), rungs, events: log.events });
    expect(entrantOf(state, 'a')).toMatchObject({ status: 'through', highestToppedRungId: 'r3' });
    expect(entrantOf(state, 'b')).toMatchObject({ status: 'out', outReason: 'rung_closed', outRungId: 'r1' });
  });

  it('reads a skip from the rung state as well as from an event', () => {
    const rungs = withRungStates(makeLadder(3, 3), { r2: 'skipped' });
    const log = new EventLog();
    log.top('a', 'r1');
    const state = fold({ ...simpleScenario(['a'], 3, 3), rungs, events: log.events });
    expect(state.ladder.map((position) => position.phase)).toEqual(['closed', 'skipped', 'live']);
    expect(entrantOf(state, 'a').status).toBe('in');
  });

  it('refuses a second skip, and a swap of a skipped rung', () => {
    const log = new EventLog();
    log.skip('r2');
    const again = log.skip('r2');
    const swap = log.swap('r2');
    const state = fold({ ...spareScenario(), events: log.events });
    expect(reasonsOf(state)).toEqual({ [again]: 'already_skipped', [swap]: 'already_skipped' });
  });

  it('voiding the skip restores the goes', () => {
    const log = new EventLog();
    goesBeforeSwap(log);
    log.void(log.skip('r2'));
    const state = fold({ ...spareScenario(), events: log.events });
    expect(entrantOf(state, 'c').status).toBe('out');
    expect(state.liveRung?.rungId).toBe('r2');
  });
});

describe('ladder phases', () => {
  it('reads pending, live and closed from the rung states the host wrote', () => {
    const state = fold(simpleScenario(['a'], 3, 5));
    expect(state.ladder.map((position) => position.phase)).toEqual(['closed', 'closed', 'live', 'pending', 'pending']);
  });

  it('closes the live rung once the category is finished', () => {
    const state = fold(withStatus(simpleScenario(['a'], 2, 3), 'finished'));
    expect(state.ladder.map((position) => position.phase)).toEqual(['closed', 'closed', 'pending']);
    expect(state.liveRung).toBeNull();
  });

  it('keeps the last done rung as the current one between rungs', () => {
    const rungs = withRungStates(makeLadder(3, null), { r1: 'done' });
    const log = new EventLog();
    log.top('a', 'r1');
    const state = fold({ ...simpleScenario(['a', 'b'], null, 3), rungs, events: log.events });
    expect(state.ladder.map((position) => position.phase)).toEqual(['closed', 'pending', 'pending']);
    expect(entrantOf(state, 'a').status).toBe('through');
    expect(entrantOf(state, 'b')).toMatchObject({ status: 'out', outReason: 'rung_closed' });
  });
});
