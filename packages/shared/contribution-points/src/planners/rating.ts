/**
 * Rating rows: `help_rating` for the rater's earliest rated send at a climb
 * and angle, and `help_rating_scarce` when fewer than 10 rated sends came
 * before it there. Plan 5.3. Guards run on that earliest send only: if the
 * daily cap, the streak or the age gate blocks it, the climb-angle earns
 * nothing for this rater, and a later re-send can't earn it back. A send
 * whose audience is `only_me` is not a rated send, so it never blocks.
 *
 * Facts a scoped run needs: every tick of each candidate rater (daily cap and
 * same-value streak), every tick at each candidate climb-angle (scarcity), the
 * climbs, and the raters' accounts.
 */
import {
  isOverridden,
  isRatedSend,
  overrideSet,
  passesSharedGuards,
  RATING_SCARCE_BELOW,
  ratingWindowBlockedTickUuids,
} from '../guards';
import { climbAngleSourceId } from '../kinds';
import { compareKeys, compareTicks } from '../time';
import type { DesiredRow, TickFact } from '../types';
import {
  buildRow,
  indexFacts,
  inScope,
  placeFromTick,
  sortRows,
  tickClimbKey,
  type ContributionFacts,
  type FactIndex,
} from './facts';

export type RatingPlanScope = {
  /** Plan every rater's rows at these climb-angles (`board:climb:angle`). */
  climbAngleKeys?: ReadonlySet<string>;
  /** Plan these raters' rows everywhere. */
  raterIds?: ReadonlySet<string>;
};

function climbAngleKey(tick: TickFact): string {
  return climbAngleSourceId(tick.boardType, tick.climbUuid, tick.angle);
}

/** Each climb-angle's earliest rated send by the rater, kept when it passes every guard. */
function earningRatedSends(raterId: string, index: FactIndex): Map<string, TickFact> {
  const raterTicks = index.ticksByUser.get(raterId) ?? [];
  const earliestByClimbAngle = new Map<string, TickFact>();
  for (const tick of raterTicks.filter(isRatedSend)) {
    const key = climbAngleKey(tick);
    if (!earliestByClimbAngle.has(key)) {
      earliestByClimbAngle.set(key, tick);
    }
  }
  const blockedTickUuids = ratingWindowBlockedTickUuids(raterTicks);
  const earningByClimbAngle = new Map<string, TickFact>();
  for (const [key, ratedSend] of earliestByClimbAngle) {
    const climb = index.climbsByKey.get(tickClimbKey(ratedSend));
    const passes =
      !blockedTickUuids.has(ratedSend.tickUuid) &&
      passesSharedGuards({
        accountsById: index.accountsById,
        accountIds: [raterId],
        contributorId: raterId,
        ownerId: climb?.setterId ?? null,
        at: ratedSend.createdAt,
        climb,
        audiences: [ratedSend.audience],
      });
    if (passes) {
      earningByClimbAngle.set(key, ratedSend);
    }
  }
  return earningByClimbAngle;
}

/** Rated sends by every climber at the tick's climb-angle strictly before it, earning or not. */
function earlierRatedSendCount(ratedSend: TickFact, index: FactIndex): number {
  return (index.ticksByClimb.get(tickClimbKey(ratedSend)) ?? []).filter(
    (tick) => tick.angle === ratedSend.angle && isRatedSend(tick) && compareTicks(tick, ratedSend) < 0,
  ).length;
}

export function planRatingRows(facts: ContributionFacts, scope: RatingPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const rows: DesiredRow[] = [];
  for (const raterId of [...index.ticksByUser.keys()].sort(compareKeys)) {
    const earliestByClimbAngle = earningRatedSends(raterId, index);
    for (const sourceId of [...earliestByClimbAngle.keys()].sort(compareKeys)) {
      const ratedSend = earliestByClimbAngle.get(sourceId);
      if (
        !ratedSend ||
        !inScope([
          [scope.climbAngleKeys, sourceId],
          [scope.raterIds, raterId],
        ])
      ) {
        continue;
      }
      if (isOverridden(vetoes, raterId, 'help_rating', sourceId)) {
        continue;
      }
      const input = {
        userId: raterId,
        actorId: raterId,
        sourceId,
        earnedAt: ratedSend.createdAt,
        ...placeFromTick(ratedSend),
      };
      rows.push(buildRow('help_rating', input, facts.priceVersions));
      const scarce = earlierRatedSendCount(ratedSend, index) < RATING_SCARCE_BELOW;
      if (scarce && !isOverridden(vetoes, raterId, 'help_rating_scarce', sourceId)) {
        rows.push(buildRow('help_rating_scarce', input, facts.priceVersions));
      }
    }
  }
  return sortRows(rows);
}
