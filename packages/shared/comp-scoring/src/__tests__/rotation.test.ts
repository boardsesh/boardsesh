import { describe, expect, it } from 'vitest';
import { EventLog, entrantOf, fold, simpleScenario } from './fixtures';

/** Builds a log from "a fall", "b top" lines, all on r1. */
function goes(...lines: string[]): EventLog {
  const log = new EventLog();
  for (const line of lines) {
    const [entrantId, kind] = line.split(' ');
    if (kind === 'top') {
      log.top(entrantId, 'r1');
    } else {
      log.fall(entrantId, 'r1');
    }
  }
  return log;
}

describe('who is up', () => {
  const cases: Array<{ name: string; lines: string[]; order: string[] }> = [
    { name: 'first rotation runs in running order', lines: [], order: ['a', 'b', 'c'] },
    { name: 'a top leaves the rotation', lines: ['a top'], order: ['b', 'c', 'd'] },
    { name: 'a fall goes again next rotation', lines: ['a fall'], order: ['b', 'c', 'd', 'a'] },
    {
      name: 'the second rotation keeps running order',
      lines: ['a fall', 'b fall', 'c top', 'd fall'],
      order: ['a', 'b', 'd'],
    },
    {
      name: 'a go out of turn does not skip anyone',
      lines: ['c fall'],
      order: ['a', 'b', 'd', 'c'],
    },
    { name: 'an out climber leaves the rotation', lines: ['a fall', 'a fall', 'a fall'], order: ['b', 'c', 'd'] },
  ];

  it.each(cases)('$name', ({ lines, order }) => {
    const state = fold({ ...simpleScenario(['a', 'b', 'c', 'd'], 1), events: goes(...lines).events });
    const expected = order.slice(0, 3);
    expect([state.upNow, ...state.upNext]).toEqual(expected);
  });

  it('never repeats the climber on the mat in the next two', () => {
    const pair = fold({ ...simpleScenario(['a', 'b'], 1), events: goes('a fall').events });
    expect([pair.upNow, pair.upNext]).toEqual(['b', ['a']]);
    const alone = fold({ ...simpleScenario(['a', 'b'], 1), events: goes('a top', 'b fall').events });
    expect([alone.upNow, alone.upNext]).toEqual(['b', []]);
  });

  it('counts goes on the live rung for the "attempt 2" line', () => {
    const state = fold({ ...simpleScenario(['a', 'b'], 1), events: goes('a fall', 'b fall').events });
    expect(entrantOf(state, 'a').goesOnLiveRung).toBe(1);
    expect(state.upNow).toBe('a');
  });

  it('has nobody up once everyone on the rung has topped', () => {
    const state = fold({ ...simpleScenario(['a'], 1), events: goes('a top').events });
    expect(state.upNow).toBeNull();
    expect(state.upNext).toEqual([]);
  });
});
