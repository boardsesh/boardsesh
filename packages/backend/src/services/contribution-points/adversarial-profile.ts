/**
 * The adversarial profile (`science-alignment.md` section 5, "Dry-run
 * targets"), played through the real planners on made-up facts so the dry
 * run can say what a determined farmer gets under the shipped prices and caps.
 *
 * One account farms every capped kind at once for 90 days from the first of
 * a month, with five sock accounts:
 * - it first-sends 10 fresh climbs a day by another setter, each graded for
 *   the top strength bonus, each with a quality and a grade opinion at a
 *   climb-angle nobody else rated, so every rating field is scarce;
 * - the socks send the first of those climbs, then the account posts the
 *   climb's first verified video, which the five earlier senders make wanted;
 * - each sock first-sends one of the account's own climbs a day, inside
 *   every climb's first 10 senders.
 *
 * Two checks:
 * - `settingWithinCap`, a sanity check: the account's setting points stay at
 *   or below the setter's weekly cap (50) in every week. The setting planner
 *   enforces that by construction, so it fails only if the planner breaks;
 * - `meetsTarget`, the pace target of `science-alignment.md` section 5: the
 *   farmer's rung after the run is no higher than the rung an honest climber
 *   reaches who scores the model's 99th-percentile week every week for as
 *   long. The model's number is private, so it comes from the baseline file
 *   (`paceWeeklyPoints`); without one the target is open (`null`) and the
 *   owner reads the farmer's rung against the ladder himself.
 *
 * The report also gives the account's best week against the sum of the weekly
 * ceilings of the kinds it farms, and the rung it reaches.
 *
 * Pure: no I/O, the same answer every run for the shipped prices and caps.
 */
import {
  isoWeek,
  planBetaRows,
  planClimbingRows,
  planRatingRows,
  planSettingRows,
  rungFor,
  versionAt,
  DAY_MS,
  type BetaFact,
  type ClimbFact,
  type ClimbGrade,
  type DesiredRow,
  type TickFact,
} from '@boardsesh/contribution-points';

export type AdversarialProfileOptions = {
  days?: number;
  socks?: number;
  start?: Date;
  /** The honest pace to hold the farmer to: points a week, sustained. The model's p99 week in the dry run. */
  paceWeeklyPoints?: number;
};

export type AdversarialProfileReport = {
  days: number;
  socks: number;
  pointsByKind: Record<string, number>;
  lifetime: number;
  rung: number | null;
  /** The account's most setting points in one ISO week. */
  maxWeeklySettingPoints: number;
  /** The setter's weekly points cap. */
  settingWeeklyCap: number;
  /** Sanity: never more setting points in a week than the cap. */
  settingWithinCap: boolean;
  /** The account's most points of every kind in one ISO week. */
  maxWeeklyPoints: number;
  /** The sum of the weekly ceilings of the kinds it farms: climbing, ratings, beta, setting. */
  weeklyCeiling: number;
  /** The rung `paceWeeklyPoints` a week reaches over the same days; null without a pace. */
  paceRung: number | null;
  /** The farmer's rung is no higher than `paceRung`; null (open) without a pace. */
  meetsTarget: boolean | null;
};

const BOARD = 'kilter';
const ANGLE = 40;
const ATTACKER = 'adversary';
const OTHER_SETTER = 'other-setter';
const SENDS_PER_DAY = 10;
const TOP_GRADE_BONUS = 5;
const HOUR_MS = 3_600_000;

type FactBuilder = { climbs: ClimbFact[]; ticks: TickFact[]; grades: ClimbGrade[]; betas: BetaFact[] };

function addClimb(facts: FactBuilder, climbUuid: string, setterId: string): void {
  facts.climbs.push({ boardType: BOARD, climbUuid, setterId, isDraft: false, isListed: true, isHidden: false });
}

function addSend(
  facts: FactBuilder,
  userId: string,
  climbUuid: string,
  at: Date,
  opinion: { quality: number; difficulty: number } | null,
): string {
  const tickId = facts.ticks.length + 1;
  const tickUuid = `${userId}-${tickId}`;
  facts.ticks.push({
    tickId,
    tickUuid,
    userId,
    boardType: BOARD,
    climbUuid,
    canonicalClimbUuid: climbUuid,
    layoutId: 1,
    boardId: null,
    gymId: null,
    angle: ANGLE,
    status: 'send',
    origin: 'native',
    quality: opinion?.quality ?? null,
    difficulty: opinion?.difficulty ?? null,
    opinionManaged: false,
    createdAt: at,
    climbedAt: at,
    audience: 'public',
  });
  return tickUuid;
}

function addVideo(facts: FactBuilder, climbUuid: string, tickUuid: string, at: Date): void {
  facts.betas.push({
    boardType: BOARD,
    climbUuid,
    canonicalClimbUuid: climbUuid,
    link: `https://www.instagram.com/reel/${climbUuid}/`,
    angle: ANGLE,
    isListed: true,
    createdAt: at.toISOString(),
    createdByUserId: ATTACKER,
    videoIdentity: `instagram:${climbUuid}`,
    verified: true,
    audience: 'public',
    attachedTick: { tickUuid, layoutId: 1, boardId: null, gymId: null, audience: 'public' },
  });
}

function farmDay(facts: FactBuilder, day: number, dayStart: number, sockIds: readonly string[]): void {
  const ownClimb = `adversary-climb-${day}`;
  addClimb(facts, ownClimb, ATTACKER);
  for (let send = 0; send < SENDS_PER_DAY; send++) {
    const climbUuid = `farmed-${day}-${send}`;
    addClimb(facts, climbUuid, OTHER_SETTER);
    facts.grades.push({ boardType: BOARD, climbUuid, angle: ANGLE, gradeBonus: TOP_GRADE_BONUS, gradeSource: 'crowd' });
    const at = new Date(dayStart + (send + 1) * HOUR_MS);
    const tickUuid = addSend(facts, ATTACKER, climbUuid, at, { quality: 3 + (send % 3), difficulty: 20 });
    if (send === 0) {
      // The socks send it before the video, so the video is wanted.
      sockIds.forEach((sockId, index) =>
        addSend(facts, sockId, climbUuid, new Date(at.getTime() + (index + 1) * 60_000), null),
      );
      addVideo(facts, climbUuid, tickUuid, new Date(at.getTime() + HOUR_MS));
    }
  }
  sockIds.forEach((sockId, index) =>
    addSend(facts, sockId, ownClimb, new Date(dayStart + (14 + index) * HOUR_MS), null),
  );
}

function weeklyCeiling(start: Date): number {
  const { config } = versionAt(start);
  const climbing =
    config.participationPoints + config.sendCap * config.sendPoints + config.strengthCap * config.strengthBonusCap;
  const ratings = config.ratingBundleCap * 2 * (config.ratingFieldPoints + config.scarcityBonus);
  const beta = config.betaCap * Math.max(config.betaFirstPoints, config.betaWantedPoints, config.betaAlternativePoints);
  return climbing + ratings + beta + config.setterWeeklyCap;
}

function maxByWeek(rows: readonly DesiredRow[]): number {
  const byWeek = new Map<string, number>();
  for (const row of rows) {
    const week = isoWeek(row.earnedAt);
    byWeek.set(week, (byWeek.get(week) ?? 0) + row.points);
  }
  return Math.max(0, ...byWeek.values());
}

export function simulateAdversarialProfile(options: AdversarialProfileOptions = {}): AdversarialProfileReport {
  const days = options.days ?? 90;
  const socks = options.socks ?? 5;
  const start = options.start ?? new Date('2026-01-01T00:00:00Z');
  const sockIds = Array.from({ length: socks }, (_, index) => `sock-${index}`);
  const facts: FactBuilder = { climbs: [], ticks: [], grades: [], betas: [] };
  for (let day = 0; day < days; day++) {
    farmDay(facts, day, start.getTime() + day * DAY_MS, sockIds);
  }
  const rows = [
    ...planClimbingRows(facts),
    ...planRatingRows(facts),
    ...planSettingRows(facts),
    ...planBetaRows(facts),
  ].filter((row) => row.userId === ATTACKER);
  const pointsByKind: Record<string, number> = {};
  for (const row of rows) {
    pointsByKind[row.kind] = (pointsByKind[row.kind] ?? 0) + row.points;
  }
  const lifetime = rows.reduce((sum, row) => sum + row.points, 0);
  const maxWeeklySettingPoints = maxByWeek(rows.filter((row) => row.category === 'setting'));
  const settingWeeklyCap = versionAt(start).config.setterWeeklyCap;
  const rung = rungFor(lifetime).rung;
  const paceRung =
    options.paceWeeklyPoints === undefined
      ? null
      : (rungFor(Math.floor((options.paceWeeklyPoints * days) / 7)).rung ?? 0);
  return {
    days,
    socks,
    pointsByKind,
    lifetime,
    rung,
    maxWeeklySettingPoints,
    settingWeeklyCap,
    settingWithinCap: maxWeeklySettingPoints <= settingWeeklyCap,
    maxWeeklyPoints: maxByWeek(rows),
    weeklyCeiling: weeklyCeiling(start),
    paceRung,
    meetsTarget: paceRung === null ? null : (rung ?? 0) <= paceRung,
  };
}
