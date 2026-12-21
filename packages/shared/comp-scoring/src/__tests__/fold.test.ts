import { describe, expect, it } from 'vitest';
import type { CategoryStatus } from '../types';
import {
  EventLog,
  entrantOf,
  fold,
  makeDivision,
  makeEntrant,
  makeLadder,
  makeRung,
  reasonsOf,
  simpleScenario,
  withStatus,
} from './fixtures';

/** Women from rung 1 (w1, w2), Open from rung 3 (o1, o2), five rungs. */
function twoDivisions(livePosition: number | null) {
  return {
    divisions: [makeDivision('women', 1), makeDivision('open', 3)],
    rungs: makeLadder(5, livePosition),
    entrants: [
      makeEntrant('w1', 'women', 1),
      makeEntrant('w2', 'women', 2),
      makeEntrant('o1', 'open', 3),
      makeEntrant('o2', 'open', 4),
    ],
  };
}

describe('entrant status', () => {
  it('has everyone waiting before the first rung is lit', () => {
    const state = fold(withStatus(simpleScenario(['a', 'b'], null), 'ready'));
    expect(state.entrants.map((entrant) => entrant.status)).toEqual(['waiting', 'waiting']);
    expect(state).toMatchObject({ upNow: null, upNext: [], liveRung: null, hostPrompt: null });
  });

  it('keeps a division waiting below its start rung, then brings it in', () => {
    const log = new EventLog();
    log.top('w1', 'r1');
    const onRung1 = fold({ ...twoDivisions(1), events: log.events });
    expect(onRung1.entrants.map((entrant) => entrant.status)).toEqual(['through', 'in', 'waiting', 'waiting']);
    log.top('w2', 'r1');
    log.top('w1', 'r2');
    log.top('w2', 'r2');
    const onRung3 = fold({ ...twoDivisions(3), events: log.events });
    expect(onRung3.entrants.map((entrant) => entrant.status)).toEqual(['in', 'in', 'in', 'in']);
    expect([onRung3.upNow, ...onRung3.upNext]).toEqual(['w1', 'w2', 'o1']);
  });

  it('starts a division on the first rung at or above its start position', () => {
    const rungs = [
      makeRung('r1', 1, { state: 'done' }),
      makeRung('r2', 2, { state: 'done' }),
      makeRung('r4', 4, { state: 'live' }),
    ];
    const log = new EventLog();
    for (const id of ['w1', 'w2']) {
      log.top(id, 'r1');
    }
    for (const id of ['w1', 'w2']) {
      log.top(id, 'r2');
    }
    log.top('o1', 'r4');
    const state = fold({ ...twoDivisions(null), rungs, events: log.events });
    expect(state.entrants.map((entrant) => entrant.status)).toEqual(['in', 'in', 'through', 'in']);
  });

  it('takes a life per fall and puts a climber out on the last one', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.fall('a', 'r1');
    expect(entrantOf(fold({ ...simpleScenario(['a', 'b'], 1), events: log.events }), 'a')).toMatchObject({
      status: 'in',
      livesLeft: 1,
    });
    log.fall('a', 'r1');
    expect(entrantOf(fold({ ...simpleScenario(['a', 'b'], 1), events: log.events }), 'a')).toMatchObject({
      status: 'out',
      livesLeft: 0,
      outRungId: 'r1',
      outReason: 'lives',
    });
  });

  it('carries lives across rungs', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.top('a', 'r1');
    log.fall('a', 'r2');
    log.fall('a', 'r2');
    const state = fold({ ...simpleScenario(['a'], 2), events: log.events });
    expect(entrantOf(state, 'a')).toMatchObject({ status: 'out', outRungId: 'r2', goesOnToppedRungs: 2 });
  });

  it('puts out anyone still on a rung the host moved past', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.fall('b', 'r1');
    const state = fold({ ...simpleScenario(['a', 'b'], 2), events: log.events });
    expect(entrantOf(state, 'b')).toMatchObject({
      status: 'out',
      outRungId: 'r1',
      outReason: 'rung_closed',
      livesLeft: 2,
    });
    expect(entrantOf(state, 'a').status).toBe('in');
  });

  it('closes the live rung at the end: in becomes out, through stays', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    const state = fold({ ...withStatus(simpleScenario(['a', 'b'], 1), 'finished'), events: log.events });
    expect(state.entrants.map(({ status, outReason }) => ({ status, outReason }))).toEqual([
      { status: 'through', outReason: null },
      { status: 'out', outReason: 'rung_closed' },
    ]);
  });

  it('falls back to the default lives when the category has none', () => {
    expect(fold({ ...simpleScenario(['a'], 1), category: { lives: 0 } }).lives).toBe(3);
    expect(fold({ ...simpleScenario(['a'], 1), category: { lives: Number.NaN } }).lives).toBe(3);
    expect(entrantOf(fold({ ...simpleScenario(['a'], 1), category: { lives: 5 } }), 'a').livesLeft).toBe(5);
  });
});

describe('withdraw and no-show', () => {
  it('a withdraw event puts the climber out on that rung and keeps what they topped', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.withdraw('a', 'r2');
    const late = log.fall('a', 'r2');
    const state = fold({ ...simpleScenario(['a', 'b'], 2), events: log.events });
    expect(entrantOf(state, 'a')).toMatchObject({
      status: 'out',
      outReason: 'withdrawn',
      outRungId: 'r2',
      highestToppedRungId: 'r1',
      livesLeft: 3,
    });
    expect(reasonsOf(state)).toEqual({ [late]: 'entrant_out' });
  });

  it('a roster withdrawal with no event: out where they stood, or nowhere if they never climbed', () => {
    const scenario = twoDivisions(2);
    const entrants = scenario.entrants.map((entrant) =>
      entrant.id === 'w2' || entrant.id === 'o2' ? { ...entrant, status: 'withdrawn' as const } : entrant,
    );
    const log = new EventLog();
    log.top('w1', 'r1');
    log.top('w2', 'r1');
    const state = fold({ ...scenario, entrants, events: log.events });
    expect(entrantOf(state, 'w2')).toMatchObject({ status: 'out', outReason: 'withdrawn', outRungId: 'r2' });
    expect(entrantOf(state, 'o2')).toMatchObject({ status: 'out', outReason: 'withdrawn', outRungId: null });
  });

  it('a no-show is unranked, out of the rotation, and their events are refused', () => {
    const scenario = simpleScenario(['a', 'b'], 1);
    const entrants = [scenario.entrants[0], { ...scenario.entrants[1], status: 'no_show' as const }];
    const log = new EventLog();
    const noShowTop = log.top('b', 'r1');
    const state = fold({ ...scenario, entrants, events: log.events });
    expect(entrantOf(state, 'b')).toMatchObject({ status: 'no_show', rungs: [], livesLeft: 3 });
    expect([state.upNow, ...state.upNext]).toEqual(['a']);
    expect(state.standings[0].rows.at(-1)).toMatchObject({ entrantId: 'b', place: null });
    expect(reasonsOf(state)).toEqual({ [noShowTop]: 'entrant_no_show' });
  });
});

describe('events the knockout rules refuse', () => {
  const cases: Array<{ name: string; setup: (log: EventLog) => string; reason: string }> = [
    {
      name: 'a fall after the last life',
      setup: (log) => {
        log.falls('a', 'r2', 3);
        return log.fall('a', 'r2');
      },
      reason: 'entrant_out',
    },
    {
      name: 'a second top on the same rung',
      setup: (log) => {
        log.top('a', 'r2');
        return log.top('a', 'r2');
      },
      reason: 'already_topped',
    },
    {
      name: 'a fall after topping the rung',
      setup: (log) => {
        log.top('a', 'r2');
        return log.fall('a', 'r2');
      },
      reason: 'already_topped',
    },
    { name: 'a go on a rung not yet lit', setup: (log) => log.top('a', 'r3'), reason: 'rung_not_reached' },
    { name: 'a go on a rung before topping the one below', setup: (log) => log.top('b', 'r2'), reason: 'not_through' },
  ];

  it.each(cases)('$name → $reason', ({ setup, reason }) => {
    const log = new EventLog();
    log.top('a', 'r1');
    const refused = setup(log);
    const state = fold({ ...simpleScenario(['a', 'b'], 2), events: log.events });
    expect(reasonsOf(state)).toEqual({ [refused]: reason });
  });

  it('a go below the division start rung → below_start_rung', () => {
    const log = new EventLog();
    const early = log.top('o1', 'r1');
    const state = fold({ ...twoDivisions(3), events: log.events });
    expect(reasonsOf(state)).toEqual({ [early]: 'below_start_rung' });
  });

  it('counts a top stamped late on the rung below before the goes it unlocked', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.fall('b', 'r2', { seq: 10 });
    log.top('b', 'r1', { seq: 11 });
    const state = fold({ ...simpleScenario(['a', 'b'], 2), events: log.events });
    expect(state.rejected).toEqual([]);
    expect(entrantOf(state, 'b')).toMatchObject({ status: 'in', livesLeft: 2, highestToppedRungId: 'r1' });
  });
});

describe('live rung and host prompt', () => {
  it('reports the live rung as complete once nobody is left climbing it', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    const partway = fold({ ...simpleScenario(['a', 'b'], 1), events: log.events });
    expect(partway.liveRung).toEqual({
      rungId: 'r1',
      position: 1,
      inCount: 1,
      throughCount: 1,
      complete: false,
      hasNextRung: true,
    });
    expect(partway.hostPrompt).toBeNull();
    log.top('b', 'r1');
    const done = fold({ ...simpleScenario(['a', 'b'], 1), events: log.events });
    expect(done.liveRung).toMatchObject({ complete: true, throughCount: 2 });
    expect(done.hostPrompt).toBe('next_rung');
  });

  it('prompts Next rung while a later division still waits, even if everyone climbing went out', () => {
    const log = new EventLog();
    for (const id of ['w1', 'w2']) {
      log.falls(id, 'r1', 3);
    }
    expect(fold({ ...twoDivisions(1), events: log.events }).hostPrompt).toBe('next_rung');
  });

  it('prompts End category when nobody can climb further', () => {
    const allOut = new EventLog();
    for (const id of ['a', 'b']) {
      allOut.falls(id, 'r1', 3);
    }
    expect(fold({ ...simpleScenario(['a', 'b'], 1), events: allOut.events }).hostPrompt).toBe('end_category');

    const toppedTheLast = new EventLog();
    toppedTheLast.top('a', 'r1');
    toppedTheLast.top('a', 'r2');
    const state = fold({ ...simpleScenario(['a'], 2, 2), events: toppedTheLast.events });
    expect(state.liveRung).toMatchObject({ complete: true, hasNextRung: false });
    expect(state.hostPrompt).toBe('end_category');
  });

  it.each<CategoryStatus>(['paused', 'finished', 'published', 'ready', 'draft'])(
    'offers no prompt while %s',
    (status) => {
      const log = new EventLog();
      log.top('a', 'r1');
      expect(fold({ ...withStatus(simpleScenario(['a'], 1), status), events: log.events }).hostPrompt).toBeNull();
    },
  );
});
