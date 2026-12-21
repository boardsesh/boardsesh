import { describe, expect, it } from 'vitest';
import { planClimbingRows } from '../planners/climbing';
import { earnerBucketKey } from '../planners/facts';
import { SCIENCE_REWARD_CONFIG, type ContributionPriceVersion } from '../values';
import { climb, climbs, daysAfter, grade, minutesAfter, NOON, NOON_WEEK, pointsOf, rowsOf, tick } from './fixtures';

const firstSends = (rows: ReturnType<typeof planClimbingRows>) => rowsOf(rows, 'climber', 'climb_first_send');

describe('climb_participation', () => {
  it('pays 5 once a week for any eligible native tick, attempts and own climbs included', () => {
    const rows = planClimbingRows({
      climbs: [climb({ setterId: 'climber' })],
      ticks: [tick({ status: 'attempt' }), tick({ status: 'attempt', createdAt: minutesAfter(NOON, 30) })],
    });
    expect(rowsOf(rows, 'climber', 'climb_participation')).toEqual([
      expect.objectContaining({ sourceId: `week:${NOON_WEEK}`, bucket: NOON_WEEK, points: 5, earnedAt: NOON }),
    ]);
  });

  it('takes earned_at and place from the week’s first tick in server order', () => {
    const later = tick({ createdAt: minutesAfter(NOON, 60), boardId: 11 });
    const earlier = tick({ createdAt: NOON, climbedAt: minutesAfter(NOON, 90), boardId: 12 });
    const [row] = rowsOf(
      planClimbingRows({ climbs: [climb()], ticks: [later, earlier] }),
      'climber',
      'climb_participation',
    );
    expect(row).toMatchObject({ earnedAt: NOON, boardId: 12, tickUuid: earlier.tickUuid });
  });

  it('pays each ISO week separately (server weeks, Monday 00:00 UTC)', () => {
    const sunday = new Date('2026-06-14T23:59:59Z');
    const monday = new Date('2026-06-15T00:00:00Z');
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [tick({ createdAt: sunday }), tick({ createdAt: monday })],
    });
    expect(rowsOf(rows, 'climber', 'climb_participation').map((row) => row.bucket)).toEqual(['2026-W24', '2026-W25']);
  });

  it('never pays for only_me, imported or hidden-climb ticks, nor a week with no ticks', () => {
    const rows = planClimbingRows({
      climbs: [climb(), climb({ climbUuid: 'hidden', isHidden: true })],
      ticks: [
        tick({ audience: 'only_me' }),
        tick({ origin: 'aurora_pull' }),
        tick({ climbUuid: 'hidden' }),
        tick({ climbUuid: 'missing' }),
      ],
    });
    expect(rowsOf(rows, 'climber', 'climb_participation')).toEqual([]);
  });

  it('pays followers-only ticks (D1)', () => {
    const rows = planClimbingRows({ climbs: [climb()], ticks: [tick({ audience: 'followers' })] });
    expect(rowsOf(rows, 'climber', 'climb_participation')).toHaveLength(1);
  });

  it('a vetoed week pays nothing', () => {
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [tick()],
      overrides: [{ userId: 'climber', kind: 'climb_participation', sourceId: `week:${NOON_WEEK}` }],
    });
    expect(rowsOf(rows, 'climber', 'climb_participation')).toEqual([]);
  });
});

describe('climb_first_send', () => {
  it('pays 5 for the first send of a climb and nothing for repeats', () => {
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [
        tick(),
        tick({ createdAt: daysAfter(NOON, 1) }),
        tick({ status: 'flash', createdAt: daysAfter(NOON, 2) }),
      ],
    });
    expect(firstSends(rows)).toEqual([
      expect.objectContaining({ sourceId: 'kilter:climb-a', points: 5, bucket: NOON_WEEK }),
    ]);
  });

  it('attempts are not sends', () => {
    expect(firstSends(planClimbingRows({ climbs: [climb()], ticks: [tick({ status: 'attempt' })] }))).toEqual([]);
  });

  it('a private or imported earlier send blocks a later native one (test_sql.py:101-106)', () => {
    for (const blocker of [tick({ audience: 'only_me' }), tick({ origin: 'aurora_pull' })]) {
      const later = tick({ createdAt: daysAfter(NOON, 1) });
      expect(firstSends(planClimbingRows({ climbs: [climb()], ticks: [blocker, later] }))).toEqual([]);
    }
  });

  it('a backdated send becomes first and pays at its own created_at (1.3)', () => {
    const loggedFirst = tick({
      createdAt: new Date('2026-12-01T10:00:00Z'),
      climbedAt: new Date('2026-12-01T10:00:00Z'),
    });
    const backdated = tick({
      createdAt: new Date('2026-12-03T10:00:00Z'),
      climbedAt: new Date('2026-11-28T10:00:00Z'),
    });
    const [row] = firstSends(planClimbingRows({ climbs: [climb()], ticks: [loggedFirst, backdated] }));
    expect(row).toMatchObject({ tickUuid: backdated.tickUuid, earnedAt: backdated.createdAt, bucket: '2026-W49' });
  });

  it('a crossed offline drain still pays exactly one first send', () => {
    const tuesday = tick({ createdAt: new Date('2026-06-09T10:00:00Z') });
    const drainedWednesday = tick({
      createdAt: new Date('2026-06-10T10:00:00Z'),
      climbedAt: new Date('2026-06-08T10:00:00Z'),
    });
    const rows = firstSends(planClimbingRows({ climbs: [climb()], ticks: [tuesday, drainedWednesday] }));
    expect(rows.map((row) => row.tickUuid)).toEqual([drainedWednesday.tickUuid]);
  });

  it('ticks.id breaks a climbed_at tie (an import batch)', () => {
    const second = tick({ tickId: 9_000_002 });
    const first = tick({ tickId: 9_000_001 });
    const [row] = firstSends(planClimbingRows({ climbs: [climb()], ticks: [second, first] }));
    expect(row.tickUuid).toBe(first.tickUuid);
  });

  it('never pays on your own climb, nor on a hidden, draft, unlisted or spray climb', () => {
    const blocked = [
      climb({ climbUuid: 'own', setterId: 'climber' }),
      climb({ climbUuid: 'hidden', isHidden: true }),
      climb({ climbUuid: 'draft', isDraft: true }),
      climb({ climbUuid: 'unlisted', isListed: false }),
      climb({ boardType: 'spray', climbUuid: 'spray' }),
    ];
    const ticks = blocked.map((blockedClimb) =>
      tick({ boardType: blockedClimb.boardType, climbUuid: blockedClimb.climbUuid }),
    );
    expect(firstSends(planClimbingRows({ climbs: blocked, ticks }))).toEqual([]);
  });

  it('uses the canonical climb: two alias members are one climb', () => {
    const rows = planClimbingRows({
      climbs: [climb({ climbUuid: 'canonical' })],
      ticks: [
        tick({ climbUuid: 'alias', canonicalClimbUuid: 'canonical' }),
        tick({ climbUuid: 'canonical', createdAt: daysAfter(NOON, 1) }),
      ],
    });
    expect(firstSends(rows)).toEqual([
      expect.objectContaining({ sourceId: 'kilter:canonical', climbUuid: 'canonical' }),
    ]);
  });

  it('keeps the first 30 a week in server order', () => {
    const ticks = climbs(32).map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, 32 - index) }),
    );
    const rows = firstSends(planClimbingRows({ climbs: climbs(32), ticks }));
    expect(rows).toHaveLength(30);
    expect(rows.map((row) => row.sourceId)).not.toContain('kilter:climb-0');
    expect(rows.map((row) => row.sourceId)).not.toContain('kilter:climb-1');
  });

  // Blocking later sends of the vetoed climb holds by construction: the veto's
  // source id is the climb, so it covers every first send U makes there.
  it('a veto frees its cap slot', () => {
    const ticks = climbs(31).map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index) }),
    );
    ticks.push(tick({ climbUuid: 'climb-0', createdAt: daysAfter(NOON, 1) }));
    const rows = firstSends(
      planClimbingRows({
        climbs: climbs(31),
        ticks,
        overrides: [{ userId: 'climber', kind: 'climb_first_send', sourceId: 'kilter:climb-0' }],
      }),
    );
    expect(rows).toHaveLength(30);
    expect(rows.map((row) => row.sourceId)).toContain('kilter:climb-30');
    expect(rows.map((row) => row.sourceId)).not.toContain('kilter:climb-0');
  });
});

describe('climb_strength', () => {
  it('pays min(grade_bonus, 5) next to the first send; bonus 0 writes nothing', () => {
    const rows = planClimbingRows({
      climbs: climbs(2),
      ticks: [tick({ climbUuid: 'climb-0' }), tick({ climbUuid: 'climb-1' })],
      grades: [grade({ climbUuid: 'climb-0', gradeBonus: 4 }), grade({ climbUuid: 'climb-1', gradeBonus: 0 })],
    });
    expect(rowsOf(rows, 'climber', 'climb_strength')).toEqual([
      expect.objectContaining({ sourceId: 'kilter:climb-0', points: 4, bucket: NOON_WEEK }),
    ]);
  });

  it('reads the grade at the first send’s angle', () => {
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [tick({ angle: 30 })],
      grades: [grade({ angle: 40, gradeBonus: 5 })],
    });
    expect(rowsOf(rows, 'climber', 'climb_strength')).toEqual([]);
  });

  it('keeps the top 10 by bonus among all first sends (test_model.py:64-70)', () => {
    const bonuses = [...Array(8).fill(0), 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5];
    const ticks = bonuses.map((_, index) =>
      tick({ climbUuid: `climb-${index}`, createdAt: minutesAfter(NOON, index) }),
    );
    const grades = bonuses.map((gradeBonus, index) => grade({ climbUuid: `climb-${index}`, gradeBonus }));
    const rows = planClimbingRows({ climbs: climbs(20), ticks, grades });
    expect(pointsOf(rowsOf(rows, 'climber', 'climb_strength'))).toBe(2 * 5 + 3 * 4 + 3 * 3 + 2 * 2);
  });

  it('ranks strength past the send cap: bonus-5 sends at server positions 31-35 still earn it', () => {
    const sent = climbs(35);
    const ticks = sent.map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index) }),
    );
    const grades = sent.map((sentClimb, index) =>
      grade({ climbUuid: sentClimb.climbUuid, gradeBonus: index >= 30 ? 5 : 0 }),
    );
    const rows = planClimbingRows({ climbs: sent, ticks, grades });
    const lateClimbs = sent.slice(30).map((sentClimb) => `kilter:${sentClimb.climbUuid}`);
    expect(firstSends(rows)).toHaveLength(30);
    for (const lateClimb of lateClimbs) {
      expect(firstSends(rows).map((row) => row.sourceId)).not.toContain(lateClimb);
    }
    const strength = rowsOf(rows, 'climber', 'climb_strength');
    expect(strength.map((row) => row.sourceId).sort()).toEqual([...lateClimbs].sort());
    expect(pointsOf(strength)).toBe(25);
  });

  it('a strength veto frees a top-10 slot and leaves the first send paid', () => {
    const sent = climbs(11);
    const ticks = sent.map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index) }),
    );
    // climb-0 has the top bonus; climb-10 is 11th and earns only once climb-0 is vetoed.
    const bonuses = [5, ...Array(9).fill(3), 1];
    const grades = sent.map((sentClimb, index) =>
      grade({ climbUuid: sentClimb.climbUuid, gradeBonus: bonuses[index] }),
    );
    const vetoed = planClimbingRows({
      climbs: sent,
      ticks,
      grades,
      overrides: [{ userId: 'climber', kind: 'climb_strength', sourceId: 'kilter:climb-0' }],
    });
    const strengthIds = rowsOf(vetoed, 'climber', 'climb_strength').map((row) => row.sourceId);
    expect(strengthIds).toHaveLength(10);
    expect(strengthIds).toContain('kilter:climb-10');
    expect(strengthIds).not.toContain('kilter:climb-0');
    expect(firstSends(vetoed).map((row) => row.sourceId)).toContain('kilter:climb-0');
  });

  it('a first-send veto takes its strength with it (strength is a premium on the first send)', () => {
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [tick()],
      grades: [grade({ gradeBonus: 5 })],
      overrides: [{ userId: 'climber', kind: 'climb_first_send', sourceId: 'kilter:climb-a' }],
    });
    expect(firstSends(rows)).toEqual([]);
    expect(rowsOf(rows, 'climber', 'climb_strength')).toEqual([]);
    expect(rowsOf(rows, 'climber', 'climb_participation')).toHaveLength(1);
  });

  it('with the catalogue fallback off, fallback rows lose only their strength and the top 10 refills', () => {
    const bonuses = [...Array(10).fill(2), ...Array(5).fill(5)];
    const ticks = bonuses.map((_, index) =>
      tick({ climbUuid: `climb-${index}`, createdAt: minutesAfter(NOON, index) }),
    );
    const grades = bonuses.map((gradeBonus, index) =>
      grade({ climbUuid: `climb-${index}`, gradeBonus, gradeSource: gradeBonus === 5 ? 'catalogue' : 'crowd' }),
    );
    const strict: ContributionPriceVersion[] = [
      { version: 1, from: new Date(0), config: { ...SCIENCE_REWARD_CONFIG, includeCatalogueFallback: false } },
    ];
    const baseline = planClimbingRows({ climbs: climbs(15), ticks, grades });
    const strictCrowd = planClimbingRows({ climbs: climbs(15), ticks, grades, priceVersions: strict });
    expect(pointsOf(rowsOf(baseline, 'climber', 'climb_strength'))).toBe(5 * 5 + 5 * 2);
    expect(pointsOf(rowsOf(strictCrowd, 'climber', 'climb_strength'))).toBe(10 * 2);
    expect(pointsOf(firstSends(strictCrowd))).toBe(pointsOf(firstSends(baseline)));
  });

  it('a send cap of 0 pays no strength (min(strengthCap, sendCap))', () => {
    const noSends: ContributionPriceVersion[] = [
      { version: 1, from: new Date(0), config: { ...SCIENCE_REWARD_CONFIG, sendCap: 0 } },
    ];
    const rows = planClimbingRows({
      climbs: [climb()],
      ticks: [tick()],
      grades: [grade({ gradeBonus: 5 })],
      priceVersions: noSends,
    });
    expect(rowsOf(rows, 'climber', 'climb_strength')).toEqual([]);
  });
});

describe('science climbing totals', () => {
  it('four first sends at bonus 2 make 33 (test_model.py:42-45)', () => {
    const ticks = climbs(4).map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index) }),
    );
    const grades = climbs(4).map((sentClimb) => grade({ climbUuid: sentClimb.climbUuid, gradeBonus: 2 }));
    expect(pointsOf(planClimbingRows({ climbs: climbs(4), ticks, grades }))).toBe(33);
  });

  it('fourteen first sends at bonus 5 make 125; a thousand make the 205 ceiling', () => {
    const plan = (count: number) => {
      const sent = climbs(count);
      return pointsOf(
        planClimbingRows({
          climbs: sent,
          ticks: sent.map((sentClimb, index) =>
            tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index % 600) }),
          ),
          grades: sent.map((sentClimb) => grade({ climbUuid: sentClimb.climbUuid, gradeBonus: 5 })),
        }),
      );
    };
    expect(plan(14)).toBe(125);
    expect(plan(1000)).toBe(205);
  });

  it('the four-V10 no-opinion persona makes 45 (adversarial-incentives.md:83)', () => {
    const sent = climbs(4);
    const rows = planClimbingRows({
      climbs: sent,
      ticks: sent.map((sentClimb, index) =>
        tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, index) }),
      ),
      grades: sent.map((sentClimb) => grade({ climbUuid: sentClimb.climbUuid, gradeBonus: 5 })),
    });
    expect(pointsOf(rows)).toBe(45);
  });
});

describe('scope', () => {
  it('plans only the requested (climber, week) buckets', () => {
    const ticks = [tick(), tick({ climbUuid: 'climb-b', createdAt: daysAfter(NOON, 7) })];
    const climbFacts = [climb(), climb({ climbUuid: 'climb-b' })];
    const all = planClimbingRows({ climbs: climbFacts, ticks });
    const scoped = planClimbingRows(
      { climbs: climbFacts, ticks },
      { earnerBuckets: new Set([earnerBucketKey('climber', '2026-W25')]) },
    );
    expect(scoped).toEqual(all.filter((row) => row.bucket === '2026-W25'));
    expect(scoped.length).toBeGreaterThan(0);
  });
});
