import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import { buildYearRecap } from '../../summary/year-recap';
import { buildYearTopBoard } from '../../summary/year-top-board';
import { fact, prepare, utc } from './fixtures';

/** `count` different climbs sent on a day of 2026, one a minute from 07:00 UTC. */
function sends(month: number, day: number, count: number, overrides: Partial<ProfileTickFact> = {}) {
  const board = `${overrides.boardType ?? 'kilter'}-${overrides.layoutId ?? 1}`;
  return Array.from({ length: count }, (_, index) =>
    fact({ climbUuid: `${board}-${month}-${day}-${index}`, climbedAt: utc(2026, month, day, 7, index), ...overrides }),
  );
}

const topOf = (facts: readonly ProfileTickFact[]) => buildYearTopBoard(prepare(facts));

describe('buildYearTopBoard', () => {
  it('names the board and layout with the most sends, with its days, its angle and the rest', () => {
    const top = topOf([
      ...sends(2, 3, 6),
      ...sends(3, 4, 5, { angle: 45 }),
      ...sends(4, 5, 4, { boardType: 'tension', layoutId: 10 }),
      ...sends(4, 6, 2, { boardType: 'moonboard', layoutId: 2, angle: 25 }),
      // An attempt counts a day on the board, never a send.
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 5, 7, 7) }),
    ]);
    expect(top).toEqual({
      boardType: 'kilter',
      layoutId: 1,
      sends: 11,
      climbingDays: 3,
      angle: 40,
      everySendAtAngle: false,
      others: [
        { boardType: 'tension', layoutId: 10, sends: 4 },
        { boardType: 'moonboard', layoutId: 2, sends: 2 },
      ],
    });
  });

  it('counts a climb once however often it was sent, and splits a board by layout', () => {
    const repeat = sends(2, 3, 1)[0];
    const top = topOf([
      repeat,
      { ...repeat, uuid: 'repeat-2', climbedAt: utc(2026, 3, 3, 7) },
      { ...repeat, uuid: 'repeat-3', climbedAt: utc(2026, 4, 3, 7) },
      ...sends(5, 1, 2, { layoutId: 8 }),
    ]);
    expect(top).toMatchObject({ layoutId: 8, sends: 2, others: [{ boardType: 'kilter', layoutId: 1, sends: 1 }] });
  });

  it('breaks a tie on sends by climbing days, then by the most recent send', () => {
    const byDays = topOf([
      ...sends(2, 3, 2),
      ...sends(2, 4, 1, { boardType: 'tension', layoutId: 9 }),
      ...sends(2, 5, 1, { boardType: 'tension', layoutId: 9 }),
    ]);
    expect(byDays).toMatchObject({ boardType: 'tension', sends: 2, climbingDays: 2 });

    const byRecency = topOf([...sends(2, 3, 2), ...sends(1, 3, 2, { boardType: 'tension', layoutId: 9 })]);
    expect(byRecency).toMatchObject({ boardType: 'kilter', sends: 2, climbingDays: 1 });
    expect(byRecency?.others).toEqual([{ boardType: 'tension', layoutId: 9, sends: 2 }]);
  });

  it('says when every send was at one angle, and picks the latest angle on a tie', () => {
    expect(topOf(sends(2, 3, 10, { angle: 35 }))).toMatchObject({ angle: 35, everySendAtAngle: true });
    const tied = topOf([...sends(2, 3, 2, { angle: 30 }), ...sends(2, 4, 2, { angle: 50 })]);
    expect(tied).toMatchObject({ angle: 50, everySendAtAngle: false });
  });

  it('reads every spray wall as one board with no layout and no angle', () => {
    const top = topOf([
      ...sends(2, 3, 4, { boardType: 'spray', layoutId: 9001 }),
      ...sends(2, 4, 3, { boardType: 'spray', layoutId: 9002 }),
      ...sends(2, 5, 5),
    ]);
    expect(top).toMatchObject({ boardType: 'spray', layoutId: null, sends: 7, angle: null, everySendAtAngle: false });
  });

  it('reads a climb whose layout is unknown as its board type alone', () => {
    expect(topOf(sends(2, 3, 3, { layoutId: null }))).toMatchObject({ boardType: 'kilter', layoutId: null, sends: 3 });
  });

  it('is null when nothing was sent, and part of every ready year recap', () => {
    expect(topOf([fact({ status: 'attempt', climbedAt: utc(2026, 2, 3, 7) })])).toBeNull();
    const ready = buildYearRecap({ year: 2026, yearTicks: prepare(sends(2, 3, 10)) });
    expect(ready).toMatchObject({ status: 'ready', recap: { topBoard: { boardType: 'kilter', sends: 10 } } });
  });
});
