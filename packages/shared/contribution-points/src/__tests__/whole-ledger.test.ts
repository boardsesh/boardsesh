/**
 * Every planner over one shared set of facts: the properties the worker and
 * the rebuild rely on. A rerun plans nothing, input order never matters,
 * scoped bucket runs partition the full plan, a scoped run over only the
 * fact closure its planner header names plans what the full run does, and
 * karma is help only.
 */
import { describe, expect, it } from 'vitest';
import { diffRows, isEmptyDiff } from '../diff';
import { countsTowardKarma } from '../kinds';
import { planBetaRows, type BetaPlanFacts } from '../planners/beta';
import { planClimbingRows } from '../planners/climbing';
import { earnerBucketKey, type ContributionPlanScope } from '../planners/facts';
import { planRatingRows } from '../planners/rating';
import { planReferralRows } from '../planners/referral';
import { planSettingRows } from '../planners/setting';
import { climbAngleSourceId, climbSourceId } from '../kinds';
import type { ContributionFacts } from '../planners/facts';
import type { DesiredRow, ReferralFact, TickFact } from '../types';
import {
  beta,
  climb,
  climbs,
  daysAfter,
  grade,
  minutesAfter,
  NOON,
  pointsOf,
  referral,
  shuffled,
  tick,
} from './fixtures';
import { applyPlan, live, revoked } from './ledger';

type LedgerFacts = BetaPlanFacts & { referrals: readonly ReferralFact[]; referralCutoff: Date | null };

function planAll(facts: LedgerFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  return [
    ...planClimbingRows(facts, scope),
    ...planRatingRows(facts, scope),
    ...planSettingRows(facts, scope),
    ...planBetaRows(facts, scope),
    ...planReferralRows(facts, scope),
  ];
}

function scenario(): LedgerFacts {
  const authored = climbs(3, 'setter');
  const catalog = climb({ climbUuid: 'catalog', setterId: null });
  const ticks = [
    tick({ userId: 'alex', climbUuid: 'climb-0', quality: 4, difficulty: 20 }),
    tick({ userId: 'alex', climbUuid: 'climb-1', status: 'attempt', createdAt: minutesAfter(NOON, 5) }),
    tick({ userId: 'alex', climbUuid: 'catalog', createdAt: daysAfter(NOON, 7), quality: 3 }),
    tick({ userId: 'blair', climbUuid: 'climb-0', createdAt: minutesAfter(NOON, 10), difficulty: 21 }),
    tick({ userId: 'blair', climbUuid: 'climb-2', origin: 'aurora_pull', createdAt: minutesAfter(NOON, -600) }),
    tick({ userId: 'blair', climbUuid: 'climb-2', createdAt: minutesAfter(NOON, 20), quality: 5 }),
    tick({ userId: 'casey', climbUuid: 'climb-1', createdAt: daysAfter(NOON, 1), climbedAt: daysAfter(NOON, -3) }),
    tick({ userId: 'casey', climbUuid: 'climb-1', createdAt: daysAfter(NOON, 8), audience: 'only_me' }),
    tick({ userId: 'setter', climbUuid: 'climb-0', createdAt: minutesAfter(NOON, 30), quality: 5 }),
  ];
  return {
    climbs: [...authored, catalog],
    ticks,
    grades: [
      grade({ climbUuid: 'climb-0', gradeBonus: 3 }),
      grade({ climbUuid: 'catalog', gradeBonus: 5, gradeSource: 'catalogue' }),
    ],
    betas: [
      beta({ climbUuid: 'climb-0', createdByUserId: 'alex', createdAt: minutesAfter(NOON, 40).toISOString() }),
      beta({
        climbUuid: 'climb-0',
        link: 'b',
        videoIdentity: 'instagram:B',
        createdByUserId: 'blair',
        createdAt: daysAfter(NOON, 2).toISOString(),
      }),
      beta({ climbUuid: 'catalog', link: 't', videoIdentity: 'tiktok:T', verified: false, createdByUserId: 'casey' }),
    ],
    referrals: [referral({ referrerId: 'alex', referredUserId: 'casey', retained: true })],
    referralCutoff: daysAfter(NOON, 30),
  };
}

describe('the whole ledger', () => {
  it('rerunning every planner after applying its plan plans nothing', () => {
    const facts = scenario();
    const ledger = applyPlan([], diffRows(planAll(facts), [], []));
    expect(live(ledger).length).toBeGreaterThan(10);
    expect(isEmptyDiff(diffRows(planAll(facts), live(ledger), revoked(ledger)))).toBe(true);
  });

  it('never depends on input order', () => {
    const facts = scenario();
    const reordered: LedgerFacts = {
      ...facts,
      climbs: shuffled(facts.climbs),
      ticks: shuffled(facts.ticks),
      grades: shuffled(facts.grades ?? []),
      betas: shuffled(facts.betas),
      referrals: shuffled(facts.referrals),
    };
    expect(planAll(reordered)).toEqual(planAll(facts));
  });

  it('scoped runs partition the full plan', () => {
    const facts = scenario();
    const full = planAll(facts);
    const buckets = new Set(full.map((row) => earnerBucketKey(row.userId, row.bucket)));
    const scoped = [...buckets].flatMap((bucket) => planAll(facts, { earnerBuckets: new Set([bucket]) }));
    const byIdentity = (rows: DesiredRow[]) =>
      [...rows].sort((left, right) =>
        `${left.userId}${left.kind}${left.sourceId}`.localeCompare(`${right.userId}${right.kind}${right.sourceId}`),
      );
    expect(byIdentity(scoped)).toEqual(byIdentity(full));
  });

  it('a scoped run over only its header’s fact closure plans what the full run does', () => {
    const facts = scenario();
    const tickClimb = (fact: TickFact) => climbSourceId(fact.boardType, fact.canonicalClimbUuid);
    const tickClimbAngle = (fact: TickFact) => climbAngleSourceId(fact.boardType, fact.canonicalClimbUuid, fact.angle);
    const closureOver = (ticks: readonly TickFact[]): ContributionFacts => {
      const climbKeys = new Set(ticks.map(tickClimb));
      return {
        climbs: facts.climbs.filter((fact) => climbKeys.has(climbSourceId(fact.boardType, fact.climbUuid))),
        ticks,
        grades: (facts.grades ?? []).filter((fact) => climbKeys.has(climbSourceId(fact.boardType, fact.climbUuid))),
      };
    };
    // climber_week: the climber's ticks, their climbs and the grades there (climbing.ts header).
    const climberClosure = (userId: string) => closureOver(facts.ticks.filter((fact) => fact.userId === userId));
    // rater_week: the rater's ticks, every tick at their climb-angles, and the climbs (rating.ts header).
    const raterClosure = (userId: string) => {
      const angles = new Set(facts.ticks.filter((fact) => fact.userId === userId).map(tickClimbAngle));
      return closureOver(facts.ticks.filter((fact) => fact.userId === userId || angles.has(tickClimbAngle(fact))));
    };
    const cases = [
      { plan: planClimbingRows, closure: climberClosure },
      { plan: planRatingRows, closure: raterClosure },
    ];
    for (const { plan, closure } of cases) {
      const full = plan(facts);
      expect(full.length).toBeGreaterThan(0);
      for (const row of full) {
        const bucket = earnerBucketKey(row.userId, row.bucket);
        const scoped = plan(closure(row.userId), { earnerBuckets: new Set([bucket]) });
        expect(scoped).toEqual(full.filter((other) => earnerBucketKey(other.userId, other.bucket) === bucket));
      }
    }
  });

  it('a backdated import that becomes first supersedes the earlier reward; the rerun is empty again', () => {
    const facts = scenario();
    let ledger = applyPlan([], diffRows(planAll(facts), [], []));
    const imported = tick({
      userId: 'alex',
      climbUuid: 'climb-0',
      origin: 'json_import',
      createdAt: daysAfter(NOON, 3),
      climbedAt: daysAfter(NOON, -30),
    });
    const withImport = { ...facts, ticks: [...facts.ticks, imported] };
    const plan = diffRows(planAll(withImport), live(ledger), revoked(ledger), () => 'send_removed');
    expect(plan.revoke.length).toBeGreaterThan(0);
    ledger = applyPlan(ledger, plan);
    expect(
      live(ledger).some(
        (row) => row.userId === 'alex' && row.kind === 'climb_first_send' && row.sourceId === 'kilter:climb-0',
      ),
    ).toBe(false);
    expect(isEmptyDiff(diffRows(planAll(withImport), live(ledger), revoked(ledger)))).toBe(true);
  });

  it('every row carries a bucket; karma counts help rows only', () => {
    const rows = planAll(scenario());
    expect(rows.every((row) => row.bucket.length > 0)).toBe(true);
    const karma = pointsOf(rows.filter((row) => countsTowardKarma(row.kind)));
    expect(karma).toBe(pointsOf(rows.filter((row) => row.category === 'help')));
    expect(new Set(rows.map((row) => row.category))).toEqual(new Set(['climbing', 'help', 'setting', 'community']));
  });
});

describe('science archetype (test_model.py:42-51)', () => {
  it('four first sends at bonus 2, four full bundles and a wanted video: climbing 33, ratings 16, beta 30, total 79', () => {
    const sent = climbs(4);
    const crowd = sent.flatMap((sentClimb) =>
      Array.from({ length: 10 }, (_, index) =>
        tick({
          userId: `crowd-${index}`,
          climbUuid: sentClimb.climbUuid,
          quality: 3,
          difficulty: 20,
          createdAt: daysAfter(NOON, -2),
        }),
      ),
    );
    const helper = sent.map((sentClimb, index) =>
      tick({
        userId: 'helper',
        climbUuid: sentClimb.climbUuid,
        quality: 4,
        difficulty: 20,
        createdAt: minutesAfter(NOON, index),
      }),
    );
    const wantedClimb = climb({ climbUuid: 'wanted' });
    const fans = Array.from({ length: 5 }, (_, index) =>
      tick({ userId: `fan-${index}`, climbUuid: 'wanted', createdAt: daysAfter(NOON, -2) }),
    );
    const facts: LedgerFacts = {
      climbs: [...sent, wantedClimb],
      ticks: [...crowd, ...helper, ...fans],
      grades: sent.map((sentClimb) => grade({ climbUuid: sentClimb.climbUuid, gradeBonus: 2 })),
      betas: [
        beta({ climbUuid: 'wanted', createdByUserId: 'helper', createdAt: minutesAfter(NOON, 30).toISOString() }),
      ],
      referrals: [],
      referralCutoff: null,
    };
    const rows = planAll(facts).filter((row) => row.userId === 'helper');
    const byCategory = (category: string) => pointsOf(rows.filter((row) => row.category === category));
    expect(byCategory('climbing')).toBe(33);
    expect(byCategory('help')).toBe(16 + 30);
    // The science's archetype also has requested feedback (2 × 10), reserved
    // until #3623 lands, so the planner pays 79 here, not the science's 99.
    expect(pointsOf(rows)).toBe(79);
  });
});
