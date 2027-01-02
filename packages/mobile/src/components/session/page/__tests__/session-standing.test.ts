import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { hardestSendOf, sessionStandings } from '../session-standing';

const person = (userId: string, sends: number, flashes: number, attempts: number): SessionFeedParticipant => ({
  userId,
  displayName: userId,
  avatarUrl: null,
  sends,
  flashes,
  attempts,
});
const log = (userId: string, status: string, difficulty: number | null, changes = {}) =>
  ({
    uuid: `${userId}-${status}-${difficulty}`,
    userId,
    status,
    difficulty,
    difficultyName: difficulty === null ? null : `grade ${difficulty}`,
    boardType: 'kilter',
    angle: 40,
    ...changes,
  }) as unknown as SessionDetailTick;
const order = (people: SessionFeedParticipant[], ticks: SessionDetailTick[] = []) =>
  sessionStandings(people, ticks, false).map(({ participant: { userId } }) => userId);

describe('hardestSendOf', () => {
  it('takes the hardest send and no try', () => {
    const ticks = [log('sam', 'send', 16), log('sam', 'flash', 20), log('kim', 'attempt', 30)];
    expect(hardestSendOf(ticks, false)).toMatchObject({ tick: ticks[1], difficulty: 20, gradeName: 'grade 20' });
  });

  it('takes the first one listed of two as hard', () => {
    const ticks = [log('sam', 'send', 20), log('kim', 'flash', 20)];
    expect(hardestSendOf(ticks, false)?.tick).toBe(ticks[0]);
  });

  it('gives a log without a grade the one that the crowd has', () => {
    const ticks = [log('sam', 'send', 16), log('sam', 'send', null, { consensusDifficulty: 22 })];
    expect(hardestSendOf(ticks, false)).toMatchObject({ tick: ticks[1], difficulty: 22, gradeName: '7a/V6' });
  });

  it('still shows a send that nobody has graded', () => {
    const ticks = [log('sam', 'send', null)];
    expect(hardestSendOf(ticks, false)).toMatchObject({ tick: ticks[0], gradeName: null });
  });

  it('is nothing without a send', () => {
    expect(hardestSendOf([log('sam', 'attempt', 20)], false)).toBeNull();
  });
});

describe('sessionStandings', () => {
  it('goes by sends, then flashes, then the hardest send, then the fewest tries', () => {
    expect(order([person('a', 5, 2, 1), person('b', 8, 1, 9), person('c', 5, 3, 2)])).toEqual(['b', 'c', 'a']);
    expect(order([person('a', 5, 2, 1), person('b', 5, 2, 9)], [log('a', 'send', 12), log('b', 'send', 20)])).toEqual([
      'b',
      'a',
    ]);
    expect(order([person('a', 5, 2, 9), person('b', 5, 2, 1)])).toEqual(['b', 'a']);
  });

  it('has what someone tried only when they sent nothing', () => {
    const ticks = [log('a', 'send', 12), log('a', 'attempt', 30), log('b', 'attempt', 18), log('b', 'attempt', 22)];
    const [first, second, third] = sessionStandings(
      [person('a', 1, 0, 2), person('b', 0, 0, 2), person('c', 0, 0, 3)],
      ticks,
      false,
    );
    expect(first).toMatchObject({ best: { tick: ticks[0] }, tried: null });
    expect(second).toMatchObject({ best: null, tried: { tick: ticks[3] } });
    expect(third).toMatchObject({ best: null, tried: null });
  });
});
