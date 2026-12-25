import { describe, expect, it } from 'vitest';
import {
  climbAngleExpansion,
  climberClimbExpansion,
  climbStateExpansion,
  gradeExpansion,
  posterClimbExpansion,
  raterClimbAngleExpansion,
  referralExpansion,
  scarcityRaterIds,
  setterClimbExpansion,
} from '../group-expansions';
import {
  bucketGroupScope,
  canonGroupKey,
  climbAngleGroupKey,
  climberClimbGroupKey,
  climberWeekGroupKey,
  climbStateGroupKey,
  CONTRIBUTION_GROUP_DAG,
  expandChange,
  gradeGroupKey,
  parseGroupKey,
  posterClimbGroupKey,
  posterWeekGroupKey,
  raterClimbAngleGroupKey,
  raterWeekGroupKey,
  referralCohortGroupKey,
  referralGroupKey,
  setterClimbGroupKey,
  setterWeekGroupKey,
  vetoReplanKeys,
  type TickChangeSide,
} from '../groups';
import { LIVE_CONTRIBUTION_KINDS } from '../kinds';
import { beta, climb, daysAfter, minutesAfter, NOON, NOON_WEEK, referral, tick } from './fixtures';

const side = (overrides: Partial<TickChangeSide> = {}): TickChangeSide => ({
  userId: 'climber',
  boardType: 'kilter',
  canonicalClimbUuid: 'climb-a',
  angle: 40,
  createdAt: NOON,
  climbedAt: NOON,
  tickId: 1,
  rated: false,
  ...overrides,
});

describe('group keys', () => {
  it('round-trips every key through parseGroupKey', () => {
    expect(parseGroupKey(climberWeekGroupKey('user-1', NOON_WEEK))).toEqual({
      type: 'climber_week',
      userId: 'user-1',
      bucket: NOON_WEEK,
    });
    expect(parseGroupKey(referralCohortGroupKey('user-1', '2026-06'))).toEqual({
      type: 'referral_cohort',
      userId: 'user-1',
      bucket: '2026-06',
    });
    expect(parseGroupKey(climberClimbGroupKey('user-1', 'kilter', 'c'))).toEqual({
      type: 'climber_climb',
      userId: 'user-1',
      boardType: 'kilter',
      climbUuid: 'c',
    });
    expect(parseGroupKey(raterClimbAngleGroupKey('user-1', 'kilter', 'c', 40))).toEqual({
      type: 'rater_climb_angle',
      userId: 'user-1',
      boardType: 'kilter',
      climbUuid: 'c',
      angle: 40,
    });
    expect(parseGroupKey(climbAngleGroupKey('kilter', 'c', 40))).toEqual({
      type: 'climb_angle',
      boardType: 'kilter',
      climbUuid: 'c',
      angle: 40,
    });
    expect(parseGroupKey(gradeGroupKey('moonboard', 'c', 25))).toEqual({
      type: 'grade',
      boardType: 'moonboard',
      climbUuid: 'c',
      angle: 25,
    });
    expect(parseGroupKey(canonGroupKey('kilter', 'c'))).toEqual({ type: 'canon', boardType: 'kilter', climbUuid: 'c' });
    expect(parseGroupKey(climbStateGroupKey('kilter', 'c'))).toEqual({
      type: 'climb_state',
      boardType: 'kilter',
      climbUuid: 'c',
    });
    expect(parseGroupKey(setterClimbGroupKey('kilter', 'c'))).toEqual({
      type: 'setter_climb',
      boardType: 'kilter',
      climbUuid: 'c',
    });
    expect(parseGroupKey(posterClimbGroupKey('kilter', 'c'))).toEqual({
      type: 'poster_climb',
      boardType: 'kilter',
      climbUuid: 'c',
      userId: null,
    });
    expect(parseGroupKey(posterClimbGroupKey('kilter', 'c', 'user-1'))).toEqual({
      type: 'poster_climb',
      boardType: 'kilter',
      climbUuid: 'c',
      userId: 'user-1',
    });
    expect(parseGroupKey(referralGroupKey('user-2'))).toEqual({ type: 'referral', userId: 'user-2' });
  });

  it('refuses malformed keys and the dropped group types', () => {
    for (const key of [
      'climber_week:user:2026-06-10',
      'referral_cohort:user:2026-W24',
      'climb_angle:kilter:c:forty',
      'sender:user',
      'climb:kilter:c',
      'rater:user:2026-06-10',
      'nope',
      ':x',
      'grade:kilter:c',
    ]) {
      expect(parseGroupKey(key)).toBeNull();
    }
  });

  it('a bucket group scopes the earner’s family rows by bucket; an expansion key has no scope', () => {
    expect(
      bucketGroupScope(parseGroupKey(raterWeekGroupKey('u', NOON_WEEK)) ?? { type: 'referral', userId: '' }),
    ).toEqual({
      userId: 'u',
      family: 'rating',
      bucket: NOON_WEEK,
    });
    expect(bucketGroupScope({ type: 'referral', userId: 'u' })).toBeNull();
  });
});

describe('the DAG', () => {
  it('a tick change dirties the climber, rater and poster climbs, before and after', () => {
    const keys = expandChange({
      type: 'tick',
      before: side({ angle: 30 }),
      after: side({ angle: 40 }),
      setterId: null,
    });
    expect(keys).toEqual(
      [
        climberClimbGroupKey('climber', 'kilter', 'climb-a'),
        posterClimbGroupKey('kilter', 'climb-a'),
        raterClimbAngleGroupKey('climber', 'kilter', 'climb-a', 30),
        raterClimbAngleGroupKey('climber', 'kilter', 'climb-a', 40),
      ].sort(),
    );
  });

  it('a rated side adds scarcity at both angles; a Boardsesh author adds the setter climb', () => {
    const keys = expandChange({
      type: 'tick',
      before: side({ angle: 30, rated: true }),
      after: side({ angle: 40 }),
      setterId: 'setter',
    });
    expect(keys).toEqual(
      expect.arrayContaining([
        climbAngleGroupKey('kilter', 'climb-a', 30),
        climbAngleGroupKey('kilter', 'climb-a', 40),
        setterClimbGroupKey('kilter', 'climb-a'),
      ]),
    );
  });

  it('an insert or a delete has one side; an alias re-point dirties old and new canonical climbs', () => {
    expect(expandChange({ type: 'tick', before: null, after: side(), setterId: null })).toHaveLength(3);
    const moved = expandChange({
      type: 'tick',
      before: side({ canonicalClimbUuid: 'old' }),
      after: side({ canonicalClimbUuid: 'new' }),
      setterId: null,
    });
    expect(moved).toEqual(
      expect.arrayContaining([
        climberClimbGroupKey('climber', 'kilter', 'old'),
        climberClimbGroupKey('climber', 'kilter', 'new'),
      ]),
    );
  });

  it('beta, climb state and referral changes map to their expansion keys', () => {
    expect(expandChange({ type: 'beta', boardType: 'kilter', canonicalClimbUuid: 'c' })).toEqual([
      posterClimbGroupKey('kilter', 'c'),
    ]);
    expect(expandChange({ type: 'climb_state', boardType: 'kilter', canonicalClimbUuid: 'c' })).toEqual([
      climbStateGroupKey('kilter', 'c'),
    ]);
    expect(expandChange({ type: 'referral', referredUserId: 'r' })).toEqual([referralGroupKey('r')]);
  });

  it('every edge names the groups its keys can produce', () => {
    for (const edges of Object.values(CONTRIBUTION_GROUP_DAG)) {
      for (const edge of edges) {
        expect(edge.groups.length).toBeGreaterThan(0);
        expect(edge.reads.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('vetoReplanKeys', () => {
  it('maps every kind to the earner’s buckets that held the candidate', () => {
    expect(vetoReplanKeys('u', 'climb_participation', `week:${NOON_WEEK}`)).toEqual([
      climberWeekGroupKey('u', NOON_WEEK),
    ]);
    expect(vetoReplanKeys('u', 'climb_first_send', 'kilter:c')).toEqual([climberClimbGroupKey('u', 'kilter', 'c')]);
    expect(vetoReplanKeys('u', 'climb_strength', 'kilter:c')).toEqual([climberClimbGroupKey('u', 'kilter', 'c')]);
    expect(vetoReplanKeys('u', 'help_rating_grade_scarce', 'kilter:c:40')).toEqual([
      raterClimbAngleGroupKey('u', 'kilter', 'c', 40),
    ]);
    expect(vetoReplanKeys('u', 'help_beta_wanted', 'kilter:c:instagram:X')).toEqual([
      posterClimbGroupKey('kilter', 'c', 'u'),
    ]);
    expect(vetoReplanKeys('u', 'setting_later', 'kilter:c:sender')).toEqual([setterClimbGroupKey('kilter', 'c')]);
    expect(vetoReplanKeys('u', 'community_referral_retention', 'invitee')).toEqual([referralGroupKey('invitee')]);
    expect(vetoReplanKeys('u', 'community_referral_activation', 'cohort:2026-03')).toEqual([
      referralCohortGroupKey('u', '2026-03'),
    ]);
    // The inviter-wide block's caller enqueues the inviter's cohorts itself.
    expect(vetoReplanKeys('u', 'community_referral_activation', 'inviter:*')).toEqual([]);
    expect(vetoReplanKeys('u', 'help_note', 'kilter:c')).toEqual([]);
    expect(expandChange({ type: 'veto', userId: 'u', kind: 'climb_first_send', sourceId: 'kilter:c' })).toEqual([
      climberClimbGroupKey('u', 'kilter', 'c'),
    ]);
  });

  it('gives every live kind at least one key', () => {
    const sourceIds: Record<string, string> = { climb_participation: `week:${NOON_WEEK}` };
    for (const kind of LIVE_CONTRIBUTION_KINDS) {
      expect(vetoReplanKeys('u', kind, sourceIds[kind] ?? 'kilter:c:40').length).toBeGreaterThan(0);
    }
  });
});

describe('expansions', () => {
  it('climber_climb and rater_climb_angle cover every week holding the climber’s sends', () => {
    const ticks = [
      tick(),
      tick({ createdAt: daysAfter(NOON, 7) }),
      tick({ userId: 'other', createdAt: daysAfter(NOON, 14) }),
    ];
    expect(climberClimbExpansion('climber', ticks)).toEqual([
      climberWeekGroupKey('climber', '2026-W24'),
      climberWeekGroupKey('climber', '2026-W25'),
    ]);
    expect(
      raterClimbAngleExpansion('climber', [...ticks, tick({ audience: 'only_me', createdAt: daysAfter(NOON, 21) })]),
    ).toEqual([raterWeekGroupKey('climber', '2026-W24'), raterWeekGroupKey('climber', '2026-W25')]);
  });

  it('climb_angle reaches only raters at distinct positions 1-11 per dimension, setter left out', () => {
    const ticks = [
      tick({ userId: 'setter', quality: 3, createdAt: minutesAfter(NOON, -1) }),
      ...Array.from({ length: 13 }, (_, index) =>
        tick({ userId: `r${String(index).padStart(2, '0')}`, quality: 3, createdAt: minutesAfter(NOON, index) }),
      ),
      tick({ userId: 'grader', difficulty: 20, createdAt: minutesAfter(NOON, 60) }),
    ];
    const raters = scarcityRaterIds(ticks, 'setter');
    expect(raters).toHaveLength(12);
    expect(raters).toContain('r10');
    expect(raters).not.toContain('r11');
    expect(raters).toContain('grader');
    expect(climbAngleExpansion('kilter', 'climb-a', 40, ticks, 'setter')).toContain(
      raterClimbAngleGroupKey('r00', 'kilter', 'climb-a', 40),
    );
  });

  it('climb_angle counts only owned opinions, so a managed prefill never pushes a later rater out of reach', () => {
    // 15 managed raters hold no opinion of their own: R is the first counted rater, and scarce.
    const managed = Array.from({ length: 15 }, (_, index) =>
      tick({
        userId: `m${String(index).padStart(2, '0')}`,
        quality: 3,
        difficulty: 20,
        opinionManaged: true,
        createdAt: minutesAfter(NOON, index),
      }),
    );
    const rater = tick({ userId: 'rater', quality: 4, difficulty: 20, createdAt: minutesAfter(NOON, 60) });
    expect(scarcityRaterIds([...managed, rater], null)).toEqual(['rater']);

    // Once 10 of them own their opinion, R sits at position 11: still reached, so its scarce row can be revoked.
    const tenOwned = managed.map((managedTick, index) =>
      index < 10 ? { ...managedTick, opinionManaged: false } : managedTick,
    );
    const raters = scarcityRaterIds([...tenOwned, rater], null);
    expect(raters).toContain('rater');
    expect(raters).not.toContain('m10');
  });

  it('climb_angle reaches one rater further per change, for raters pushed down by earlier inserts', () => {
    // r09 sat at position 10 (scarce) before two older raters landed in the same page; it is at 12 now.
    const ticks = [
      ...Array.from({ length: 2 }, (_, index) =>
        tick({ userId: `older${index}`, quality: 3, createdAt: minutesAfter(NOON, -10 + index) }),
      ),
      ...Array.from({ length: 12 }, (_, index) =>
        tick({ userId: `r${String(index).padStart(2, '0')}`, quality: 3, createdAt: minutesAfter(NOON, index) }),
      ),
    ];
    expect(scarcityRaterIds(ticks, null)).not.toContain('r09');
    expect(scarcityRaterIds(ticks, null, 2)).toContain('r10');
    expect(scarcityRaterIds(ticks, null, 2)).not.toContain('r11');
    expect(climbAngleExpansion('kilter', 'climb-a', 40, ticks, null, 2)).toContain(
      raterClimbAngleGroupKey('r09', 'kilter', 'climb-a', 40),
    );
  });

  it('setter_climb covers ranks 1-51 and nothing on a catalog climb', () => {
    const ticks = Array.from({ length: 52 }, (_, index) =>
      tick({ userId: `s${String(index).padStart(2, '0')}`, createdAt: daysAfter(NOON, index < 51 ? 0 : 7) }),
    );
    expect(setterClimbExpansion(climb(), ticks)).toEqual([setterWeekGroupKey('setter', NOON_WEEK)]);
    expect(setterClimbExpansion(climb({ setterId: null }), ticks)).toEqual([]);
  });

  it('setter_climb reaches the setter’s weeks on a hidden, draft or unlisted climb, so a hide revokes', () => {
    const ticks = [tick({ userId: 'sender' })];
    for (const offList of [climb({ isHidden: true }), climb({ isDraft: true }), climb({ isListed: false })]) {
      expect(setterClimbExpansion(offList, ticks)).toEqual([setterWeekGroupKey('setter', NOON_WEEK)]);
    }
  });

  it('poster_climb covers every attributed, dated row, or one poster’s', () => {
    const betas = [
      beta(),
      beta({ link: 'b', createdByUserId: 'other', createdAt: daysAfter(NOON, 7).toISOString() }),
      beta({ link: 'c', createdByUserId: null }),
    ];
    expect(posterClimbExpansion(betas)).toEqual([
      posterWeekGroupKey('other', '2026-W25'),
      posterWeekGroupKey('poster', NOON_WEEK),
    ]);
    expect(posterClimbExpansion(betas, 'poster')).toEqual([posterWeekGroupKey('poster', NOON_WEEK)]);
  });

  it('grade reaches every first send made at that angle', () => {
    const ticks = [
      tick({ userId: 'a', angle: 40 }),
      tick({ userId: 'b', angle: 30 }),
      tick({ userId: 'b', angle: 40, createdAt: daysAfter(NOON, 7) }),
    ];
    expect(gradeExpansion(40, ticks)).toEqual([climberWeekGroupKey('a', NOON_WEEK)]);
  });

  it('climb_state reaches every climber week with a fact, raters, the setter and posters', () => {
    const keys = climbStateExpansion(climb(), [tick({ status: 'attempt' }), tick({ userId: 'rater', quality: 4 })]);
    expect(keys).toEqual(
      expect.arrayContaining([
        climberWeekGroupKey('climber', NOON_WEEK),
        climberWeekGroupKey('rater', NOON_WEEK),
        raterWeekGroupKey('rater', NOON_WEEK),
        setterClimbGroupKey('kilter', 'climb-a'),
        posterClimbGroupKey('kilter', 'climb-a'),
      ]),
    );
    expect(keys).not.toContain(raterWeekGroupKey('climber', NOON_WEEK));
  });

  it('climb_state on a hidden or draft climb still reaches its setter climb', () => {
    for (const offList of [climb({ isHidden: true }), climb({ isDraft: true })]) {
      expect(climbStateExpansion(offList, [tick()])).toContain(setterClimbGroupKey('kilter', 'climb-a'));
    }
  });

  it('referral reaches the inviter’s signup-month cohort', () => {
    expect(referralExpansion(referral())).toEqual([referralCohortGroupKey('inviter', '2026-06')]);
  });
});
