/**
 * Pure expansions of the DAG's expansion keys into bucket keys
 * (`science-alignment.md` 6.1-6.3). The worker reads the facts as they stand
 * before and after a change, calls these with each, and dirties the union.
 * A popular climb's `climb_state` is expanded in SQL pages instead; the
 * functions here state the same rule for small inputs and for tests.
 */
import {
  climberWeekGroupKey,
  posterClimbGroupKey,
  posterWeekGroupKey,
  raterClimbAngleGroupKey,
  raterWeekGroupKey,
  referralCohortGroupKey,
  setterClimbGroupKey,
  setterWeekGroupKey,
} from './groups';
import {
  firstSendOf,
  hasGradeOpinion,
  hasQualityOpinion,
  isCountedSend,
  isNotSelf,
  parseBetaTimestamp,
  RATING_SCARCE_BELOW,
  SETTING_LAST_RANK,
} from './guards';
import { sendersInPickOrder } from './planners/setting';
import { compareKeys, compareServerOrder, isoWeek, utcMonth } from './time';
import type { BetaFact, ClimbFact, ReferralFact, TickFact } from './types';

function sortedUnique(keys: Iterable<string>): string[] {
  return [...new Set(keys)].sort(compareKeys);
}

/** `climber_climb`: every week holding the climber's sends on the climb (which one is first can move). */
export function climberClimbExpansion(userId: string, climberTicksOnClimb: readonly TickFact[]): string[] {
  return sortedUnique(
    climberTicksOnClimb
      .filter((tick) => tick.userId === userId)
      .map((tick) => climberWeekGroupKey(userId, isoWeek(tick.createdAt))),
  );
}

/** `rater_climb_angle`: every week holding the rater's counted sends at the climb-angle. */
export function raterClimbAngleExpansion(userId: string, raterTicksAtClimbAngle: readonly TickFact[]): string[] {
  return sortedUnique(
    raterTicksAtClimbAngle
      .filter((tick) => tick.userId === userId && isCountedSend(tick))
      .map((tick) => raterWeekGroupKey(userId, isoWeek(tick.createdAt))),
  );
}

/**
 * `climb_angle`: the raters whose scarce flag one change can flip. A rater
 * with 10 or fewer distinct earlier raters (first opinion, server order) is
 * at position 11 or less; past that, one added or removed rater still leaves
 * 10 earlier, which is not scarce. Per dimension, setter left out.
 *
 * The positions that matter are the ones before the change, and the caller
 * may only hold the facts after it. Each change at the climb-angle inserts at
 * most one earlier distinct rater, pushing a rater down at most one place, so
 * with `changesAtClimbAngle` changes a rater at position 11 before sits at 11
 * plus that many after. Removed raters only move others up, which the
 * after-state positions already cover.
 */
export function scarcityRaterIds(
  climbAngleTicks: readonly TickFact[],
  setterId: string | null,
  changesAtClimbAngle = 0,
): string[] {
  const lastPosition = RATING_SCARCE_BELOW + 1 + changesAtClimbAngle;
  const ordered = [...climbAngleTicks].sort(compareServerOrder);
  const raterIds = new Set<string>();
  for (const hasOpinion of [hasQualityOpinion, hasGradeOpinion]) {
    const positions = new Set<string>();
    for (const tick of ordered) {
      if (positions.size >= lastPosition) {
        break;
      }
      if (hasOpinion(tick) && isNotSelf(tick.userId, setterId)) {
        positions.add(tick.userId);
      }
    }
    positions.forEach((raterId) => raterIds.add(raterId));
  }
  return [...raterIds].sort(compareKeys);
}

/** `climb_angle` as `rater_climb_angle` keys for the raters that can flip. */
export function climbAngleExpansion(
  boardType: string,
  climbUuid: string,
  angle: number,
  climbAngleTicks: readonly TickFact[],
  setterId: string | null,
  changesAtClimbAngle = 0,
): string[] {
  return scarcityRaterIds(climbAngleTicks, setterId, changesAtClimbAngle).map((raterId) =>
    raterClimbAngleGroupKey(raterId, boardType, climbUuid, angle),
  );
}

/**
 * `setter_climb`: the setter's weeks of the climb's ranked first sends 1-51
 * (rank 51 can move to 50). Ranked whatever the climb's listed, hidden or
 * draft state: the worker sees only the climb as it is now, so a climb that
 * was just hidden must still reach the weeks its rows sit in, to revoke them.
 */
export function setterClimbExpansion(climb: ClimbFact, climbTicks: readonly TickFact[]): string[] {
  const setterId = climb.setterId;
  if (!setterId) {
    return [];
  }
  return sortedUnique(
    sendersInPickOrder(setterId, climbTicks)
      .filter(({ senderNumber }) => senderNumber <= SETTING_LAST_RANK + 1)
      .map(({ firstSend }) => setterWeekGroupKey(setterId, isoWeek(firstSend.createdAt))),
  );
}

/** `poster_climb`: the week of every attributed beta row on any member of the climb, or only `userId`'s. */
export function posterClimbExpansion(climbBetas: readonly BetaFact[], userId?: string): string[] {
  const keys: string[] = [];
  for (const beta of climbBetas) {
    const timestamp = parseBetaTimestamp(beta.createdAt);
    const posterId = beta.createdByUserId;
    if (posterId !== null && timestamp && (userId === undefined || posterId === userId)) {
      keys.push(posterWeekGroupKey(posterId, isoWeek(timestamp.at)));
    }
  }
  return sortedUnique(keys);
}

/**
 * `grade:<board>:<climb>:<angle>`: the week of every first send of the
 * canonical climb made at that angle (strength reads the first send's angle).
 */
export function gradeExpansion(angle: number, climbTicks: readonly TickFact[]): string[] {
  const ticksByUser = new Map<string, TickFact[]>();
  for (const tick of climbTicks) {
    ticksByUser.set(tick.userId, [...(ticksByUser.get(tick.userId) ?? []), tick]);
  }
  const keys: string[] = [];
  for (const [userId, userTicks] of ticksByUser) {
    const firstSend = firstSendOf(userTicks);
    if (firstSend && firstSend.angle === angle) {
      keys.push(climberWeekGroupKey(userId, isoWeek(firstSend.createdAt)));
    }
  }
  return sortedUnique(keys);
}

/**
 * `climb_state`: every (climber, week) with a fact on the climb, every
 * week holding a rater's counted send there (a superset of their bundle
 * weeks), the setter's climb and the poster climb.
 */
export function climbStateExpansion(climb: ClimbFact, climbTicks: readonly TickFact[]): string[] {
  const keys = climbTicks.flatMap((tick) => [
    climberWeekGroupKey(tick.userId, isoWeek(tick.createdAt)),
    ...(isCountedSend(tick) ? [raterWeekGroupKey(tick.userId, isoWeek(tick.createdAt))] : []),
  ]);
  if (climb.setterId) {
    keys.push(setterClimbGroupKey(climb.boardType, climb.climbUuid));
  }
  keys.push(posterClimbGroupKey(climb.boardType, climb.climbUuid));
  return sortedUnique(keys);
}

/** `referral:<referred user>`: the inviter's signup-month cohort. */
export function referralExpansion(referral: ReferralFact): string[] {
  return [referralCohortGroupKey(referral.referrerId, utcMonth(referral.signedUpAt))];
}
