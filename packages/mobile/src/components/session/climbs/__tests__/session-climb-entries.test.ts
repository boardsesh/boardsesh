import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { sessionClimbEntries } from '../session-climb-entries';

let minute = 0;
const log = (userId: string, climb: string, changes: Partial<SessionDetailTick> = {}) => {
  minute += 1;
  return {
    uuid: `log-${minute}`,
    userId,
    climbUuid: climb,
    climbName: climb,
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    attemptCount: 1,
    difficulty: 16,
    difficultyName: '6a/V3',
    isMirror: false,
    comment: null,
    climbedAt: new Date(Date.parse('2026-10-26T18:00:00.000Z') + minute * 60_000).toISOString(),
    ...changes,
  } as unknown as SessionDetailTick;
};
const HARD = { difficulty: 22, difficultyName: '7a/V6' };
const entriesOf = (...ticks: SessionDetailTick[]) => sessionClimbEntries(ticks, false);

describe('the climbs of a session', () => {
  it('are there once each, the hardest first, and a sent one before one as hard', () => {
    const entries = entriesOf(
      log('sam', 'Easy'),
      log('sam', 'Project', { ...HARD, status: 'attempt' }),
      log('kim', 'Hard', HARD),
      log('sam', 'Hard', { ...HARD, status: 'attempt' }),
    );
    expect(entries.map(({ lead }) => lead.tick.climbName)).toEqual(['Hard', 'Project', 'Easy']);
    expect(entries[0].ticks).toHaveLength(2);
  });

  it('are another climb on the other side of the board, at another angle and on another board', () => {
    const entries = entriesOf(
      log('sam', 'Same'),
      log('sam', 'Same', { isMirror: true }),
      log('sam', 'Same', { angle: 45 }),
      log('sam', 'Same', { boardType: 'tension' }),
    );
    expect(entries).toHaveLength(4);
    expect(new Set(entries.map(({ key }) => key)).size).toBe(4);
  });

  it('take the grade of whoever sent it, not of a harder guess without a send', () => {
    const [entry] = entriesOf(log('sam', 'Climb'), log('kim', 'Climb', { ...HARD, status: 'attempt' }));
    expect(entry.lead.gradeName).toBe('6a/V3');
  });

  it('stay without a grade when nobody gave one', () => {
    const [entry] = entriesOf(log('sam', 'Climb', { difficulty: null, difficultyName: null }));
    expect(entry.lead.gradeName).toBeNull();
  });
});

describe('what each climber did', () => {
  const resultsOf = (...ticks: SessionDetailTick[]) => entriesOf(...ticks)[0].results;

  it('is one line each: flashes, sends, then who is still on it', () => {
    const results = resultsOf(
      log('kim', 'Climb', { status: 'attempt', attemptCount: 4 }),
      log('sam', 'Climb', { attemptCount: 2 }),
      log('robin', 'Climb', { status: 'flash' }),
    );
    expect(results.map(({ userId, status }) => `${userId} ${status}`)).toEqual([
      'robin flash',
      'sam send',
      'kim attempt',
    ]);
  });

  it('counts the tries up to the first send, in whatever order the logs come', () => {
    const logs = [
      log('sam', 'Climb', { status: 'attempt', attemptCount: 3, comment: 'So close' }),
      log('sam', 'Climb', { attemptCount: 2, comment: ' Got it ' }),
      log('sam', 'Climb', { attemptCount: 1 }),
      log('sam', 'Climb', { status: 'attempt', attemptCount: 9 }),
    ];
    expect(resultsOf(...logs.reverse())).toEqual([
      { userId: 'sam', status: 'send', attemptCount: 5, sends: 2, notes: ['So close', 'Got it'] },
    ]);
  });

  it('adds up every try without a send, and an old log that says 0 is one', () => {
    const [result] = resultsOf(
      log('sam', 'Climb', { status: 'attempt', attemptCount: 3 }),
      log('sam', 'Climb', { status: 'attempt', attemptCount: 0 }),
    );
    expect(result).toMatchObject({ status: 'attempt', attemptCount: 4, sends: 0 });
  });
});
