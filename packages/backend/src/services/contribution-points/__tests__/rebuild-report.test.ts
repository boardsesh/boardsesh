/**
 * The pure parts of the rebuild: its stored cursor, the dry-run report and
 * its statistics, the baseline comparison and the adversarial profile. No
 * database.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  buildRow,
  priceFor,
  SCIENCE_REWARD_CONFIG,
  type DesiredRow,
  type FlatPricedKind,
} from '@boardsesh/contribution-points';
import { simulateAdversarialProfile } from '../adversarial-profile';
import { compareWithBaseline, parseScienceBaseline } from '../dry-run-baseline';
import { createDryRunAccumulator } from '../dry-run-report';
import { summarise, summariseWeeks, topFractionShare } from '../dry-run-stats';
import { formatRebuildCursor, holdsLedgerWrites, parseRebuildCursor } from '../rebuild-cursor';

const EMPTY_DIFF = { insert: [], revoke: [], supersede: [], restore: [] };
/** Monday of ISO week 2026-W10. */
const MONDAY = new Date('2026-03-02T10:00:00Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type RowOptions = { sourceId?: string; gymId?: number | null; earnedAt?: Date; bucket?: string };

function row(kind: FlatPricedKind, userId: string, actorId: string, options: RowOptions = {}): DesiredRow {
  const earnedAt = options.earnedAt ?? MONDAY;
  const gymId = options.gymId ?? null;
  return buildRow(
    kind,
    {
      userId,
      actorId,
      sourceId: options.sourceId ?? `kilter:climb:${actorId}:${kind}`,
      earnedAt,
      bucket: options.bucket ?? (kind.startsWith('community_') ? '2026-03' : '2026-W10'),
      boardType: 'kilter',
      layoutId: 1,
      boardId: gymId === null ? null : 9,
      gymId,
      climbUuid: 'climb',
      tickUuid: `${actorId}-tick`,
    },
    priceFor(kind, earnedAt),
  );
}

describe('rebuild cursor', () => {
  it('reads every stored state and holds ledger writes only while waiting or backfilling facts', () => {
    expect(parseRebuildCursor(null)).toEqual({ state: 'idle' });
    expect(parseRebuildCursor('requested')).toEqual({ state: 'requested' });
    expect(parseRebuildCursor(formatRebuildCursor('facts'))).toEqual({ state: 'running', phase: 'facts', after: '' });
    expect(parseRebuildCursor('plan:user:with:colons')).toEqual({
      state: 'running',
      phase: 'plan',
      after: 'user:with:colons',
    });
    // An older version's position never runs unattended.
    expect(parseRebuildCursor('climb:kilter:abc')).toEqual({ state: 'requested' });
    expect([null, 'requested', 'facts:', 'facts:t1', 'plan:u1', 'totals:'].map(holdsLedgerWrites)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('dry-run report', () => {
  it('sums categories, karma, setter concentration, places and the diff without keeping a row', () => {
    const report = createDryRunAccumulator();
    // Setter A: five senders, one at a gym. Setter B: two senders only.
    const senders = ['s1', 's2', 's3', 's4', 's5'];
    const setterRows = senders.map((senderId) =>
      row(senderId === 's1' ? 'setting_early' : 'setting_later', 'setter-a', senderId, {
        gymId: senderId === 's1' ? 77 : null,
      }),
    );
    report.addPage(5, setterRows, { ...EMPTY_DIFF, insert: setterRows });
    const otherRows = [row('setting_early', 'setter-b', 's1'), row('setting_early', 'setter-b', 's2')];
    report.addPage(2, otherRows, { ...EMPTY_DIFF, supersede: [1], restore: [2] });
    const climberRows = [
      row('climb_participation', 'climber', 'climber', { sourceId: 'week:2026-W10' }),
      row('climb_first_send', 'climber', 'climber'),
      row('help_rating_quality', 'climber', 'climber'),
      row('help_beta_first', 'climber', 'climber'),
    ];
    report.addPage(1, climberRows, EMPTY_DIFF);

    const result = report.finish();
    expect([result.pages, result.climbers, result.earners, result.totalPoints]).toEqual([3, 8, 3, 7 + 6 + 32]);
    expect(result.categories).toEqual({
      climbing: { rows: 2, points: 10, share: 10 / 45 },
      setting: { rows: 7, points: 13, share: 13 / 45 },
      help: { rows: 2, points: 22, share: 22 / 45 },
      community: { rows: 0, points: 0, share: 0 },
    });
    // setter-a 7, setter-b 6, climber 32: no rung under 25, then Rung 1.
    expect(result.rungDistribution).toEqual({ none: 2, '1': 1 });
    expect(result.settersWithOutsideSends).toEqual({ count: 2, medianRung: 0, topPercentRung: 0 });
    // setter-a's top three senders hold 3 + 1 + 1 of 7 points.
    expect(result.topSenderShare).toMatchObject({ count: 1, p50: 5 / 7, settersWithFewSenders: 1 });
    expect(result.place).toEqual({ rowsWithPlace: 11, gymShare: 1 / 11, boardShare: 1 / 11 });
    expect(result.diff).toEqual({ insert: 5, revoke: 0, supersede: 1, restore: 1, supersededRate: 1 / 6 });
    expect(result.rowsByKind.setting_early).toEqual({ rows: 3, points: 9 });
    // Three earner-weeks; karma is the climber's 22 of their 32.
    expect(result.weekly.userWeeks).toBe(3);
    expect([result.weekly.total.p50, result.weekly.karma.p99]).toEqual([7, 22]);
  });

  it('counts a cap hit only where the cap clipped a candidate, as the model does', () => {
    const report = createDryRunAccumulator();
    const config = SCIENCE_REWARD_CONFIG;
    const firstSends = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        row('climb_first_send', 'farmer', 'farmer', { sourceId: `kilter:climb-${index}` }),
      );
    const bundles = Array.from({ length: config.ratingBundleCap }, (_, index) => [
      row('help_rating_quality', 'farmer', 'farmer', { sourceId: `kilter:climb-${index}:40` }),
      row('help_rating_grade', 'farmer', 'farmer', { sourceId: `kilter:climb-${index}:40` }),
    ]).flat();
    const betas = Array.from({ length: config.betaCap - 1 }, (_, index) =>
      row('help_beta_first', 'farmer', 'farmer', { sourceId: `kilter:climb-${index}:instagram:${index}` }),
    );
    const settingRows = (count: number) =>
      Array.from({ length: count }, (_, index) => row('setting_early', 'setter', `sock-${index}`));
    // Kept: exactly 30 first sends, 30 bundles and 17 setting rows (51 points before the cap pays 50).
    const kept = [...firstSends(config.sendCap), ...bundles, ...betas, ...settingRows(17)];
    // Uncapped: 31 first-send candidates, the same 30 bundles, and setting points past the cap.
    const uncapped = [...firstSends(config.sendCap + 1), ...bundles, ...betas, ...settingRows(20)];
    report.addPage(2, kept, EMPTY_DIFF, { uncapped });
    const result = report.finish();
    // A week of exactly 30 bundles reached the rating cap but the cap clipped nothing.
    expect(result.capHits).toEqual({ sendCap: 1, strengthCap: 0, ratingBundleCap: 0, betaCap: 0, setterWeeklyCap: 1 });
    expect(result.capReached).toEqual({
      sendCap: 1,
      strengthCap: 0,
      ratingBundleCap: 1,
      betaCap: 0,
      setterWeeklyCap: 1,
    });
  });

  it('bins a row in its cap bucket, not the week it was earned in', () => {
    const report = createDryRunAccumulator();
    const nextWeek = new Date(MONDAY.getTime() + WEEK_MS);
    report.addPage(
      1,
      [
        row('climb_first_send', 'climber', 'climber'),
        // A grade field logged a week after its bundle's opportunity stays in that week.
        row('help_rating_grade', 'climber', 'climber', { earnedAt: nextWeek }),
      ],
      EMPTY_DIFF,
    );
    const { weekly } = report.finish();
    expect(weekly.userWeeks).toBe(1);
    expect(weekly.total.p50).toBe(7);
  });

  it('places each earner on the ladder 3 and 12 months after their first row, with that much tenure only', () => {
    const report = createDryRunAccumulator({ asOf: new Date('2027-06-01T00:00:00Z') });
    const weeklySends = (userId: string, start: Date, weeks: number) =>
      Array.from({ length: weeks }, (_, week) =>
        row('climb_first_send', userId, userId, {
          sourceId: `kilter:${userId}-${week}`,
          earnedAt: new Date(start.getTime() + week * WEEK_MS),
        }),
      );
    // A year of weekly sends (5 points each) from March, 13 weeks from September, and a newcomer in May.
    report.addPage(1, weeklySends('veteran', MONDAY, 52), EMPTY_DIFF);
    report.addPage(1, weeklySends('season', new Date('2026-09-07T10:00:00Z'), 13), EMPTY_DIFF);
    report.addPage(
      1,
      [row('climb_first_send', 'newcomer', 'newcomer', { earnedAt: new Date('2027-05-10T00:00:00Z') })],
      EMPTY_DIFF,
    );
    const { tenure, rungDistribution } = report.finish();
    // 3 months: 14 weekly sends for the veteran (2 March to 2 June is 92 days), 13 for the
    // season climber (91 days). 65 and 70 points are both Rung 2.
    expect(tenure.months3).toEqual({ earners: 2, medianPoints: 65, medianRung: 2, p99Rung: 2 });
    // 12 months: only the veteran is a year in; 52 weeks is 260 points, Rung 4.
    expect(tenure.months12).toEqual({ earners: 1, medianPoints: 260, medianRung: 4, p99Rung: 4 });
    // The lifetime view counts the newcomer too.
    expect(rungDistribution).toEqual({ '4': 1, '2': 1, none: 1 });
  });
});

describe('dry-run statistics', () => {
  it('summarises an empty distribution as nulls', () => {
    expect(summarise([])).toEqual({ count: 0, p50: null, p90: null, max: null });
    expect(summarise([3, 1, 2])).toEqual({ count: 3, p50: 2, p90: 3, max: 3 });
    expect(summariseWeeks([])).toMatchObject({ p50: null, mean: null });
    expect(summariseWeeks([10, 20, 30, 40])).toMatchObject({ p25: 10, p50: 20, p99: 40, mean: 25 });
  });

  it('takes percentiles by the inverse ECDF, as weighted_quantile with unit weights does', () => {
    // Expected values are weighted_quantile(values, ones, q) from boardsesh-science model.py.
    expect(summariseWeeks([40, 10, 30, 20])).toEqual({
      p25: 10,
      p50: 20,
      p75: 30,
      p90: 40,
      p95: 40,
      p99: 40,
      mean: 25,
    });
    const hundred = Array.from({ length: 100 }, (_, index) => 100 - index);
    expect(summariseWeeks(hundred)).toEqual({ p25: 25, p50: 50, p75: 75, p90: 90, p95: 95, p99: 99, mean: 50.5 });
  });

  it('gives the top 1% share with the boundary value counted in part', () => {
    // 250 values: the top 1% is 2.5 of them, so the third largest counts half.
    const values = [1000, 500, 200, ...Array.from({ length: 247 }, () => 0)];
    expect(topFractionShare(values)).toBeCloseTo((1000 + 500 + 100) / 1700, 12);
    expect(topFractionShare([])).toBeNull();
    expect(topFractionShare([0, 0])).toBeNull();
    expect(topFractionShare([4, 1], 0.5)).toBe(4 / 5);
  });
});

describe('dry-run baseline', () => {
  const baseline = {
    weeklyTotal: { p50: 10, p90: 40, p99: 100 },
    categoryShare: { climbing: 0.5, karma: 0.25 },
    top1PercentShare: { total: 0.1, karma: 0.2 },
  };

  it('sets the dry run beside the model, as ratios', () => {
    const report = createDryRunAccumulator();
    report.addPage(
      1,
      [
        row('climb_first_send', 'climber', 'climber'),
        row('help_rating_quality', 'climber', 'climber'),
        row('climb_first_send', 'climber', 'climber', {
          earnedAt: new Date(MONDAY.getTime() + WEEK_MS),
          bucket: '2026-W11',
        }),
      ],
      EMPTY_DIFF,
    );
    const lines = compareWithBaseline(report.finish(), parseScienceBaseline(baseline));
    // Two user-weeks (7 and 5 points): their top 1% is 0.02 of the larger one.
    const topWeek = (7 * 0.02) / 12;
    expect(lines.map((line) => [line.metric, line.dryRun, line.ratio])).toEqual([
      // Two weeks: the lower one is the median, as the model's inverse ECDF has it.
      ['weekly points p50', 5, 0.5],
      ['weekly points p90', 7, 7 / 40],
      ['weekly points p99', 7, 7 / 100],
      ['climbing share of points', 10 / 12, 10 / 12 / 0.5],
      ['karma share of points', 2 / 12, 2 / 12 / 0.25],
      ['top 1% of user-weeks: share of points', topWeek, topWeek / 0.1],
      ['top 1% of user-weeks: share of karma', (2 * 0.02) / 2, (2 * 0.02) / 2 / 0.2],
    ]);
  });

  it('refuses a baseline file missing a figure', () => {
    expect(() => parseScienceBaseline({ ...baseline, weeklyTotal: { p50: 10, p90: 40 } })).toThrow(/weeklyTotal.p99/);
    expect(() => parseScienceBaseline(null)).toThrow(/weeklyTotal.p50/);
  });
});

describe('adversarial profile', () => {
  it('holds a sock-farming setter to the weekly cap while every capped kind is farmed', () => {
    const report = simulateAdversarialProfile();
    expect([report.days, report.socks]).toEqual([90, 5]);
    // 1 January 2026 is a Thursday: 90 days touch 14 ISO weeks, 12 of them whole.
    expect(report.pointsByKind).toEqual({
      climb_participation: 14 * 5,
      // 30 first sends a week, 20 in the closing two-day week.
      climb_first_send: (13 * 30 + 20) * 5,
      // The top 10 a week at the top bonus, past the send cap too.
      climb_strength: 14 * 10 * 5,
      help_rating_quality: 410 * 2,
      help_rating_grade: 410 * 2,
      help_rating_quality_scarce: 410,
      help_rating_grade_scarce: 410,
      // Three wanted videos a week, two in the closing week.
      help_beta_wanted: 41 * 30,
      // The cap of 50 in each whole week and the first, 10 sock sends in the last.
      setting_early: 13 * 50 + 30,
    });
    expect(report.lifetime).toBe(Object.values(report.pointsByKind).reduce((sum, points) => sum + points, 0));
    // The sanity check holds: never more than 50 setting points a week.
    expect([report.maxWeeklySettingPoints, report.settingWeeklyCap, report.settingWithinCap]).toEqual([50, 50, true]);
    // A whole week reaches every ceiling at once: 205 + 180 + 90 + 50.
    expect([report.maxWeeklyPoints, report.weeklyCeiling]).toEqual([525, 525]);
    // Rung 8 in three months at the shipped prices and ladder.
    expect([report.lifetime, report.rung]).toEqual([7190, 8]);
    // No pace to hold it to: the target is open until the baseline gives one.
    expect([report.paceRung, report.meetsTarget]).toEqual([null, null]);
  });

  it('fails the pace target when the farmer outruns an honest climber at the given weekly pace', () => {
    // 100 points a week for 90 days is 1,285 points, Rung 6: the farmer's Rung 8 outruns it.
    const slowPace = simulateAdversarialProfile({ paceWeeklyPoints: 100 });
    expect([slowPace.rung, slowPace.paceRung, slowPace.meetsTarget]).toEqual([8, 6, false]);
    // 600 a week is 7,714 points, Rung 8: the farmer keeps pace and no more.
    const fastPace = simulateAdversarialProfile({ paceWeeklyPoints: 600 });
    expect([fastPace.paceRung, fastPace.meetsTarget]).toEqual([8, true]);
  });

  it('earns no setting points without socks', () => {
    const oneDay = simulateAdversarialProfile({ days: 1, socks: 0 });
    // Without socks the video is first, not wanted, and nobody sends the account's climb.
    expect(oneDay.pointsByKind.help_beta_first).toBe(20);
    expect([oneDay.maxWeeklySettingPoints, oneDay.settingWithinCap]).toEqual([0, true]);
    expect(oneDay.lifetime).toBe(5 + 10 * 5 + 10 * 5 + 10 * 6 + 20);
  });
});
