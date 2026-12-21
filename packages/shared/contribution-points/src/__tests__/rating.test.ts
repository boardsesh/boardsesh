import { describe, expect, it } from 'vitest';
import { planRatingRows } from '../planners/rating';
import type { TickFact } from '../types';
import { climb, climbs, daysAfter, minutesAfter, NOON, NOON_WEEK, pointsOf, rowsOf, tick } from './fixtures';

const kinds = (rows: ReturnType<typeof planRatingRows>, userId = 'climber') =>
  rowsOf(rows, userId).map((row) => row.kind);

/** Ten other raters who gave both opinions a day before `NOON`, so nothing after is scarce. */
function crowdedRaters(climbUuid = 'climb-a'): TickFact[] {
  return Array.from({ length: 10 }, (_, index) =>
    tick({ userId: `crowd-${index}`, climbUuid, quality: 3, difficulty: 20, createdAt: daysAfter(NOON, -1) }),
  );
}

describe('rating fields', () => {
  it('pays 2 per field plus 1 per scarce field', () => {
    const rows = planRatingRows({ climbs: [climb()], ticks: [tick({ quality: 4, difficulty: 20 })] });
    expect(kinds(rows).sort()).toEqual([
      'help_rating_grade',
      'help_rating_grade_scarce',
      'help_rating_quality',
      'help_rating_quality_scarce',
    ]);
    expect(
      rowsOf(rows, 'climber').every((row) => row.sourceId === 'kilter:climb-a:40' && row.bucket === NOON_WEEK),
    ).toBe(true);
    expect(pointsOf(rows)).toBe(6);
  });

  it('a grade-only rating earns the grade field', () => {
    const rows = planRatingRows({ climbs: [climb()], ticks: [...crowdedRaters(), tick({ difficulty: 22 })] });
    expect(kinds(rows)).toEqual(['help_rating_grade']);
  });

  it('a send with no opinion earns nothing and takes no slot', () => {
    expect(planRatingRows({ climbs: [climb()], ticks: [tick()] })).toEqual([]);
  });

  it('an edited or re-logged rating never mints a second row', () => {
    const rows = planRatingRows({
      climbs: [climb()],
      ticks: [...crowdedRaters(), tick({ quality: 4 }), tick({ quality: 5, createdAt: daysAfter(NOON, 1) })],
    });
    expect(kinds(rows)).toEqual(['help_rating_quality']);
  });

  it('each field earns at its own tick, picked in pick order', () => {
    const quality = tick({ quality: 4, createdAt: minutesAfter(NOON, 10), climbedAt: minutesAfter(NOON, -60) });
    const later = tick({ quality: 2, createdAt: NOON });
    const gradeTick = tick({ difficulty: 21, createdAt: minutesAfter(NOON, 20) });
    const rows = planRatingRows({ climbs: [climb()], ticks: [...crowdedRaters(), quality, later, gradeTick] });
    expect(rowsOf(rows, 'climber', 'help_rating_quality')[0]).toMatchObject({ tickUuid: quality.tickUuid });
    expect(rowsOf(rows, 'climber', 'help_rating_grade')[0]).toMatchObject({ tickUuid: gradeTick.tickUuid });
  });

  it('a field logged in a later week keeps the opportunity’s bucket', () => {
    const opportunity = tick({ createdAt: NOON });
    const lateField = tick({ quality: 4, createdAt: daysAfter(NOON, 14) });
    const [row] = rowsOf(
      planRatingRows({ climbs: [climb()], ticks: [...crowdedRaters(), opportunity, lateField] }),
      'climber',
    );
    expect(row).toMatchObject({ bucket: NOON_WEEK, earnedAt: lateField.createdAt });
  });

  it('the setter gets no bundle on their own climb', () => {
    expect(planRatingRows({ climbs: [climb({ setterId: 'climber' })], ticks: [tick({ quality: 4 })] })).toEqual([]);
  });

  it('one bundle per angle', () => {
    const rows = planRatingRows({
      climbs: [climb()],
      ticks: [tick({ quality: 4, angle: 30 }), tick({ quality: 4, angle: 40 })],
    });
    expect(rowsOf(rows, 'climber', 'help_rating_quality').map((row) => row.sourceId)).toEqual([
      'kilter:climb-a:30',
      'kilter:climb-a:40',
    ]);
  });
});

describe('privacy and origin (test_sql.py:87-98)', () => {
  it('only_me and imported opinions neither earn nor use up the first field; a later counted one earns', () => {
    for (const hidden of [
      tick({ quality: 3, difficulty: 19, audience: 'only_me' }),
      tick({ quality: 4, difficulty: 20, origin: 'aurora_pull' }),
    ]) {
      const counted = tick({ quality: 5, difficulty: 21, createdAt: daysAfter(NOON, 1) });
      const rows = planRatingRows({ climbs: [climb()], ticks: [...crowdedRaters(), hidden, counted] });
      expect(rowsOf(rows, 'climber', 'help_rating_quality')[0]).toMatchObject({ tickUuid: counted.tickUuid });
      expect(rowsOf(rows, 'climber', 'help_rating_grade')[0]).toMatchObject({ tickUuid: counted.tickUuid });
    }
  });

  it('an opinion on an only_me send never earns', () => {
    expect(planRatingRows({ climbs: [climb()], ticks: [tick({ quality: 4, audience: 'only_me' })] })).toEqual([]);
  });
});

describe('managed ticks (D13: opinion_managed carries no opinion)', () => {
  it('a managed send with quality and grade earns nothing and takes no slot', () => {
    const managed = tick({ quality: 4, difficulty: 20, opinionManaged: true });
    expect(planRatingRows({ climbs: [climb()], ticks: [managed] })).toEqual([]);
  });

  it('a managed send is still the opportunity; a later own opinion earns in its week', () => {
    const managed = tick({ quality: 4, difficulty: 20, opinionManaged: true });
    const own = tick({ quality: 5, createdAt: daysAfter(NOON, 8) });
    const rows = planRatingRows({ climbs: [climb()], ticks: [...crowdedRaters(), managed, own] });
    expect(rowsOf(rows, 'climber')).toEqual([
      expect.objectContaining({ kind: 'help_rating_quality', tickUuid: own.tickUuid, bucket: NOON_WEEK }),
    ]);
  });

  it('a managed rater does not count toward scarcity', () => {
    const managedRaters = Array.from({ length: 10 }, (_, index) =>
      tick({ userId: `managed-${index}`, quality: 3, opinionManaged: true, createdAt: daysAfter(NOON, -1) }),
    );
    const rows = planRatingRows({ climbs: [climb()], ticks: [...managedRaters, tick({ quality: 4 })] });
    expect(kinds(rows).sort()).toEqual(['help_rating_quality', 'help_rating_quality_scarce']);
    expect(rowsOf(rows, 'managed-0')).toEqual([]);
  });
});

describe('scarcity (D4: award time, per dimension, distinct raters)', () => {
  const raters = (count: number, field: Partial<TickFact>) =>
    Array.from({ length: count }, (_, index) =>
      tick({ userId: `rater-${index}`, createdAt: minutesAfter(NOON, -100 + index), ...field }),
    );

  it('scarce below 10 distinct earlier raters, not at 10', () => {
    const nine = planRatingRows({ climbs: [climb()], ticks: [...raters(9, { quality: 3 }), tick({ quality: 4 })] });
    const ten = planRatingRows({ climbs: [climb()], ticks: [...raters(10, { quality: 3 }), tick({ quality: 4 })] });
    expect(kinds(nine)).toContain('help_rating_quality_scarce');
    expect(kinds(ten)).not.toContain('help_rating_quality_scarce');
  });

  it('counts quality and grade separately', () => {
    const rows = planRatingRows({
      climbs: [climb()],
      ticks: [...raters(10, { quality: 3 }), tick({ quality: 4, difficulty: 20 })],
    });
    expect(kinds(rows).sort()).toEqual(['help_rating_grade', 'help_rating_grade_scarce', 'help_rating_quality']);
  });

  it('counts distinct raters, never the setter, and never later raters', () => {
    const repeat = Array.from({ length: 12 }, (_, index) =>
      tick({ userId: 'rater-0', quality: 3, createdAt: minutesAfter(NOON, -50 + index) }),
    );
    const setter = Array.from({ length: 12 }, (_, index) =>
      tick({ userId: 'setter', quality: 3, createdAt: minutesAfter(NOON, -30 + index) }),
    );
    const later = raters(12, { quality: 3 }).map((laterTick) => ({
      ...laterTick,
      createdAt: daysAfter(laterTick.createdAt, 1),
    }));
    const rows = planRatingRows({ climbs: [climb()], ticks: [...repeat, ...setter, ...later, tick({ quality: 4 })] });
    expect(kinds(rows)).toContain('help_rating_quality_scarce');
  });

  it('the science fixture: only public native non-setter raters count (test_sql.py:109-112)', () => {
    const fixture = [
      tick({
        userId: 'private_only',
        quality: 4,
        difficulty: 20,
        audience: 'only_me',
        createdAt: minutesAfter(NOON, -9),
      }),
      tick({ userId: 'later_public', quality: 5, difficulty: 21, createdAt: minutesAfter(NOON, -8) }),
      tick({
        userId: 'imported_first',
        quality: 4,
        difficulty: 20,
        origin: 'aurora_pull',
        createdAt: minutesAfter(NOON, -7),
      }),
      tick({ userId: 'imported_first', quality: 4, difficulty: 20, createdAt: minutesAfter(NOON, -6) }),
      tick({
        userId: 'private_rater',
        quality: 2,
        difficulty: 18,
        audience: 'only_me',
        createdAt: minutesAfter(NOON, -5),
      }),
      tick({ userId: 'setter', quality: 5, difficulty: 22, createdAt: minutesAfter(NOON, -4) }),
    ];
    const rows = planRatingRows({ climbs: [climb()], ticks: [...fixture, tick({ quality: 3, difficulty: 19 })] });
    // Two counted raters before the earner (later_public, imported_first), so both fields stay scarce.
    expect(kinds(rows)).toEqual(expect.arrayContaining(['help_rating_quality_scarce', 'help_rating_grade_scarce']));
    expect(rowsOf(rows, 'imported_first', 'help_rating_quality')).toHaveLength(1);
    expect(rowsOf(rows, 'private_only')).toEqual([]);
  });
});

describe('bundle cap', () => {
  it('keeps 30 bundles a week, ranked by the opportunity’s server time', () => {
    const ticks = climbs(32).map((ratedClimb, index) =>
      tick({ climbUuid: ratedClimb.climbUuid, quality: 4, createdAt: minutesAfter(NOON, 32 - index) }),
    );
    const rows = rowsOf(planRatingRows({ climbs: climbs(32), ticks }), 'climber', 'help_rating_quality');
    expect(rows).toHaveLength(30);
    expect(rows.map((row) => row.sourceId)).not.toContain('kilter:climb-0:40');
  });

  it('empty opportunities never use the cap (test_model.py:73-81)', () => {
    const empty = climbs(100).map((sentClimb, index) =>
      tick({ climbUuid: sentClimb.climbUuid, createdAt: minutesAfter(NOON, -200 + index) }),
    );
    const rated = tick({ climbUuid: 'rated', quality: 4, difficulty: 20 });
    const rows = planRatingRows({ climbs: [...climbs(100), climb({ climbUuid: 'rated' })], ticks: [...empty, rated] });
    expect(rowsOf(rows, 'climber', 'help_rating_quality')).toHaveLength(1);
  });

  it('a late field can take a slot in the opportunity’s full week', () => {
    const early = climbs(30).map((ratedClimb, index) =>
      tick({ climbUuid: ratedClimb.climbUuid, quality: 4, createdAt: minutesAfter(NOON, index + 1) }),
    );
    const opportunity = tick({ climbUuid: 'late', createdAt: NOON });
    const lateField = tick({ climbUuid: 'late', quality: 4, createdAt: daysAfter(NOON, 10) });
    const rows = planRatingRows({
      climbs: [...climbs(30), climb({ climbUuid: 'late' })],
      ticks: [...early, opportunity, lateField],
    });
    const sources = rowsOf(rows, 'climber', 'help_rating_quality').map((row) => row.sourceId);
    expect(sources).toContain('kilter:late:40');
    expect(sources).not.toContain('kilter:climb-29:40');
  });

  it('a vetoed field frees the slot only when the bundle has no other field', () => {
    const facts = { climbs: [climb()], ticks: [...crowdedRaters(), tick({ quality: 4, difficulty: 20 })] };
    const qualityVetoed = planRatingRows({
      ...facts,
      overrides: [{ userId: 'climber', kind: 'help_rating_quality', sourceId: 'kilter:climb-a:40' }],
    });
    expect(kinds(qualityVetoed)).toEqual(['help_rating_grade']);
  });

  it('a vetoed scarce bonus leaves its field', () => {
    const rows = planRatingRows({
      climbs: [climb()],
      ticks: [tick({ quality: 4 })],
      overrides: [{ userId: 'climber', kind: 'help_rating_quality_scarce', sourceId: 'kilter:climb-a:40' }],
    });
    expect(kinds(rows)).toEqual(['help_rating_quality']);
  });
});
