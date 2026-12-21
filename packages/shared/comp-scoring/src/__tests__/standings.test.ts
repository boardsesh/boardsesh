import { describe, expect, it } from 'vitest';
import { compareStanding, rankEntrants, type RankableEntrant } from '../standings';
import type { EntrantStatus } from '../state-types';
import { EventLog, fold, makeDivision, makeEntrant, makeLadder } from './fixtures';

/** "id:position/goes" ranks an out climber; "id:-/0" topped nothing; "id:noshow" is a no-show. */
function entrants(...specs: string[]): RankableEntrant[] {
  return specs.map((spec, index) => {
    const [entrantId, result] = spec.split(':');
    if (result === 'noshow') {
      return rankable(entrantId, index + 1, 'no_show', null, 0);
    }
    const [position, goes] = result.split('/');
    return rankable(entrantId, index + 1, 'out', position === '-' ? null : Number(position), Number(goes));
  });
}

function rankable(
  entrantId: string,
  runningOrder: number,
  status: EntrantStatus,
  highestToppedPosition: number | null,
  goesOnToppedRungs: number,
): RankableEntrant {
  return {
    entrantId,
    runningOrder,
    status,
    highestToppedPosition,
    highestToppedRungId: highestToppedPosition === null ? null : `r${highestToppedPosition}`,
    goesOnToppedRungs,
  };
}

function places(rows: ReturnType<typeof rankEntrants>): string[] {
  return rows.map((row) => `${row.sharedPlace ? '=' : ''}${row.place ?? '-'} ${row.entrantId}`);
}

describe('rankEntrants: every tie-break branch', () => {
  const cases: Array<{ name: string; field: string[]; expected: string[] }> = [
    {
      name: 'a higher rung topped wins, whatever the goes',
      field: ['a:4/9', 'b:5/12'],
      expected: ['1 b', '2 a'],
    },
    {
      name: 'same rung: fewer goes on topped rungs wins',
      field: ['a:5/7', 'b:5/6'],
      expected: ['1 b', '2 a'],
    },
    {
      name: 'same rung, same goes: a shared place, and the next place is skipped',
      field: ['a:5/6', 'b:5/6', 'c:4/4'],
      expected: ['=1 a', '=1 b', '3 c'],
    },
    {
      name: 'a three-way tie in the middle',
      field: ['a:6/6', 'b:5/5', 'c:5/5', 'd:5/5', 'e:3/3'],
      expected: ['1 a', '=2 b', '=2 c', '=2 d', '5 e'],
    },
    {
      name: 'topping something beats topping nothing',
      field: ['a:-/0', 'b:1/3'],
      expected: ['1 b', '2 a'],
    },
    {
      name: 'nobody topped anything: everyone shares first',
      field: ['a:-/0', 'b:-/0'],
      expected: ['=1 a', '=1 b'],
    },
    {
      name: 'no-shows are unranked and listed last',
      field: ['a:noshow', 'b:2/2', 'c:-/0'],
      expected: ['1 b', '2 c', '- a'],
    },
    {
      name: 'equal places list in running order',
      field: ['c:3/3', 'a:3/3'],
      expected: ['=1 c', '=1 a'],
    },
  ];

  it.each(cases)('$name', ({ field, expected }) => {
    expect(places(rankEntrants(entrants(...field)))).toEqual(expected);
  });

  it('compareStanding is zero only for a shared place', () => {
    const [higher, lower, sameAsLower] = entrants('a:5/9', 'b:4/1', 'c:4/1');
    expect(compareStanding(higher, lower)).toBeLessThan(0);
    expect(compareStanding(lower, higher)).toBeGreaterThan(0);
    expect(compareStanding(lower, sameAsLower)).toBe(0);
  });
});

describe('standings from the fold', () => {
  it('ranks a withdrawn climber as out where they withdrew, keeping their tops', () => {
    const log = new EventLog();
    for (const id of ['a', 'b', 'c']) {
      log.top(id, 'r1');
    }
    log.top('a', 'r2');
    log.withdraw('b', 'r2');
    log.fall('c', 'r2');
    const state = fold({
      divisions: [makeDivision('d', 1)],
      rungs: makeLadder(3, 2),
      entrants: ['a', 'b', 'c'].map((id, index) => makeEntrant(id, 'd', index + 1)),
      events: log.events,
    });
    expect(places(state.standings[0].rows)).toEqual(['1 a', '=2 b', '=2 c']);
    expect(state.standings[0].rows[1]).toMatchObject({ status: 'out', highestToppedRungId: 'r1' });
  });

  it('counts only goes on topped rungs, not the falls on the rung they went out on', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.fall('b', 'r1');
    log.top('b', 'r1');
    log.falls('a', 'r2', 3);
    log.top('b', 'r2');
    const state = fold({
      divisions: [makeDivision('d', 1)],
      rungs: makeLadder(3, 2),
      entrants: ['a', 'b'].map((id, index) => makeEntrant(id, 'd', index + 1)),
      events: log.events,
    });
    expect(state.standings[0].rows.map(({ entrantId, goesOnToppedRungs }) => [entrantId, goesOnToppedRungs])).toEqual([
      ['b', 3],
      ['a', 1],
    ]);
  });

  it('keeps one standings entry per division, empty ones included, in the given order', () => {
    const state = fold({
      divisions: [makeDivision('open', 3), makeDivision('women', 1), makeDivision('youth', 1)],
      rungs: makeLadder(3, 1),
      entrants: [makeEntrant('w', 'women', 1), makeEntrant('o', 'open', 2)],
    });
    expect(state.standings.map(({ divisionId, rows }) => [divisionId, rows.length])).toEqual([
      ['open', 1],
      ['women', 1],
      ['youth', 0],
    ]);
  });
});
