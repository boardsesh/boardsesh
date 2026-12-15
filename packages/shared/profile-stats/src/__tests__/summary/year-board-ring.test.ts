import { describe, expect, it } from 'vitest';
import {
  buildYearBoardRing,
  fewerYearBoardRingRunnersUp,
  wholePercents,
  YEAR_BOARD_RING_GAP,
  YEAR_BOARD_RING_MIN_SWEEP,
  type YearBoardRingSegment,
} from '../../summary/year-board-ring';
import type { YearRecapBoardShare, YearRecapTopBoard } from '../../summary/year-top-board';

function topBoard(sends: number, others: YearRecapBoardShare[] = []): YearRecapTopBoard {
  return { boardType: 'kilter', layoutId: 1, sends, climbingDays: 40, angle: 40, everySendAtAngle: false, others };
}

const board = (boardType: string, layoutId: number | null, sends: number): YearRecapBoardShare => ({
  boardType,
  layoutId,
  sends,
});

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** The arcs and gaps make exactly one turn, the first arc starting half a gap after 12 o'clock. */
function expectOneTurn(ring: readonly YearBoardRingSegment[]) {
  expect(ring[0].start).toBeCloseTo(YEAR_BOARD_RING_GAP / 2, 10);
  expect(sum(ring.map((segment) => segment.sweep)) + ring.length * YEAR_BOARD_RING_GAP).toBeCloseTo(1, 10);
  ring.slice(1).forEach((segment, index) => {
    const previous = ring[index];
    expect(segment.start).toBeCloseTo(previous.start + previous.sweep + YEAR_BOARD_RING_GAP, 10);
  });
}

describe('wholePercents', () => {
  it('adds up to 100 by the largest remainder', () => {
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([131, 30, 9, 4])).toEqual([75, 17, 5, 3]);
    expect(sum(wholePercents([7, 7, 7, 7, 7, 7]))).toBe(100);
  });

  it('never reads 0 for a part with a send, and reads 0 for nothing at all', () => {
    expect(wholePercents([400, 1])).toEqual([99, 1]);
    expect(wholePercents([0, 0])).toEqual([0, 0]);
  });
});

describe('buildYearBoardRing', () => {
  it('draws a one-board year as one full segment at 100%', () => {
    expect(buildYearBoardRing(topBoard(120))).toEqual([
      {
        key: 'board:kilter:1',
        kind: 'board',
        rank: 0,
        boardType: 'kilter',
        layoutId: 1,
        sends: 120,
        boards: 1,
        percent: 100,
        start: 0,
        sweep: 1,
      },
    ]);
  });

  it('puts the top board first and two more by name, the rest in "Other"', () => {
    const ring = buildYearBoardRing(
      topBoard(100, [
        board('tension', 10, 40),
        board('moonboard', 2, 20),
        board('decoy', 2, 12),
        board('kilter', 8, 10),
        board('spray', null, 8),
      ]),
    );
    expect(ring.map(({ key, rank, sends, boards, percent }) => [key, rank, sends, boards, percent])).toEqual([
      ['board:kilter:1', 0, 100, 1, 53],
      ['board:tension:10', 1, 40, 1, 21],
      ['board:moonboard:2', 2, 20, 1, 10],
      ['other', 3, 30, 3, 16],
    ]);
    expect(sum(ring.map((segment) => segment.percent))).toBe(100);
    expectOneTurn(ring);
  });

  it('names a single board left over instead of folding it alone into "Other"', () => {
    const ring = buildYearBoardRing(
      topBoard(100, [board('tension', 10, 40), board('moonboard', 2, 20), board('woods', 1, 2)]),
    );
    expect(ring.map(({ key, kind, rank }) => [key, kind, rank])).toEqual([
      ['board:kilter:1', 'board', 0],
      ['board:tension:10', 'board', 1],
      ['board:moonboard:2', 'board', 2],
      ['board:woods:1', 'board', 3],
    ]);
  });

  it('folds several tiny boards into "Other", keeping each segment visible', () => {
    const ring = buildYearBoardRing(
      topBoard(300, [board('tension', 10, 4), board('moonboard', 2, 3), board('decoy', 2, 2), board('woods', 1, 1)]),
    );
    expect(ring.map(({ key, sends, boards }) => [key, sends, boards])).toEqual([
      ['board:kilter:1', 300, 1],
      ['other', 10, 4],
    ]);
    expect(ring.map((segment) => segment.percent)).toEqual([97, 3]);
    expectOneTurn(ring);

    const sliver = buildYearBoardRing(topBoard(500, [board('tension', 10, 1)]));
    expect(sliver[1]).toMatchObject({ key: 'board:tension:10', percent: 1, sweep: YEAR_BOARD_RING_MIN_SWEEP });
    expectOneTurn(sliver);
  });

  it('folds more boards into "Other" when asked for fewer by name, the rank order kept', () => {
    const others = [board('tension', 10, 40), board('moonboard', 2, 20), board('decoy', 2, 12)];
    const fewer = buildYearBoardRing(topBoard(100, others), { runnersUp: 1 });
    expect(fewer.map(({ key, rank, sends }) => [key, rank, sends])).toEqual([
      ['board:kilter:1', 0, 100],
      ['board:tension:10', 1, 40],
      ['other', 2, 32],
    ]);
    // With none by name, the one board left still reads by its name.
    expect(buildYearBoardRing(topBoard(100, [board('tension', 10, 40)]), { runnersUp: 0 })[1].key).toBe(
      'board:tension:10',
    );
  });
});

describe('fewerYearBoardRingRunnersUp', () => {
  it('skips a count that would fold nothing, then stops when the ring is as short as it gets', () => {
    const three = topBoard(100, [board('tension', 10, 40), board('moonboard', 2, 20)]);
    // At 1 by name the MoonBoard is left alone and keeps its name: still three segments.
    expect(fewerYearBoardRingRunnersUp(three, 2)).toBe(0);
    expect(buildYearBoardRing(three, { runnersUp: 0 }).map((segment) => segment.key)).toEqual([
      'board:kilter:1',
      'other',
    ]);
    expect(fewerYearBoardRingRunnersUp(three, 0)).toBeNull();

    const five = topBoard(100, [
      board('tension', 10, 40),
      board('moonboard', 2, 20),
      board('decoy', 2, 12),
      board('woods', 1, 9),
    ]);
    expect(fewerYearBoardRingRunnersUp(five, 2)).toBe(1);
    expect(fewerYearBoardRingRunnersUp(five, 1)).toBe(0);
  });

  it('has nothing to fold for one board, or for two', () => {
    expect(fewerYearBoardRingRunnersUp(topBoard(100), 2)).toBeNull();
    expect(fewerYearBoardRingRunnersUp(topBoard(100, [board('tension', 10, 40)]), 2)).toBeNull();
  });
});
