import { describe, expect, it } from 'vitest';
import { entrantLogbookTicks } from '../logbook';
import { EventLog, fold, makeRung, simpleScenario } from './fixtures';

describe('entrantLogbookTicks', () => {
  it('writes flash, send and attempt with the goes that still count', () => {
    const log = new EventLog();
    log.top('a', 'r1');
    log.fall('a', 'r2');
    log.top('a', 'r2');
    log.fall('a', 'r3');
    log.void(log.fall('a', 'r3'));
    log.fall('a', 'r3');
    const state = fold({ ...simpleScenario(['a', 'b'], 3), events: log.events });
    expect(entrantLogbookTicks(state, 'a')).toEqual([
      { rungId: 'r1', status: 'flash', attemptCount: 1 },
      { rungId: 'r2', status: 'send', attemptCount: 2 },
      { rungId: 'r3', status: 'attempt', attemptCount: 2 },
    ]);
  });

  it('leaves out rungs never climbed, skipped rungs and swapped-out rungs', () => {
    const scenario = simpleScenario(['a'], 3);
    const rungs = [...scenario.rungs, makeRung('s3', 3, { spareOfRungId: 'r3' })];
    const log = new EventLog();
    log.top('a', 'r1');
    log.fall('a', 'r2');
    log.skip('r2');
    log.fall('a', 'r3');
    log.swap('r3');
    log.top('a', 's3');
    const state = fold({ ...scenario, rungs, events: log.events });
    expect(entrantLogbookTicks(state, 'a')).toEqual([
      { rungId: 'r1', status: 'flash', attemptCount: 1 },
      { rungId: 's3', status: 'flash', attemptCount: 1 },
    ]);
  });

  it('writes a withdrawn climber the rungs they went on', () => {
    const log = new EventLog();
    log.fall('a', 'r1');
    log.top('a', 'r1');
    log.withdraw('a', 'r2');
    const state = fold({ ...simpleScenario(['a'], 2), events: log.events });
    expect(entrantLogbookTicks(state, 'a')).toEqual([{ rungId: 'r1', status: 'send', attemptCount: 2 }]);
  });

  it('is empty for a no-show, a climber who never went, and an unknown entrant', () => {
    const scenario = simpleScenario(['a', 'b'], 1);
    const entrants = [{ ...scenario.entrants[0], status: 'no_show' as const }, scenario.entrants[1]];
    const state = fold({ ...scenario, entrants });
    expect(entrantLogbookTicks(state, 'a')).toEqual([]);
    expect(entrantLogbookTicks(state, 'b')).toEqual([]);
    expect(entrantLogbookTicks(state, 'nobody')).toEqual([]);
  });
});
