/**
 * Rating rows (`science-alignment.md` 2.2.1-2.2.2), counted toward the rung
 * and karma:
 * - one bundle per (rater, climb, angle) where the rater has an eligible
 *   native send and is not the setter; its opportunity is the earliest such
 *   send in pick order, and the bundle is bucketed and ranked by the
 *   opportunity's server time (`users.sql:116-138`);
 * - `help_rating_quality` / `help_rating_grade` (2 each) at the rater's
 *   earliest counted send there carrying that opinion, in pick order
 *   (`users.sql:74-83`);
 * - a `_scarce` bonus (+1) when fewer than 10 distinct other raters, setter
 *   left out, gave that same opinion there earlier in server order (D4);
 * - 30 bundles a week; a bundle takes a slot only when a field earns.
 *
 * Facts a scoped run of `rater_week:<user>:<week>` needs: every tick of the
 * rater, every tick at each of their climb-angles (scarcity), and the climbs.
 */
import {
  hasGradeOpinion,
  hasQualityOpinion,
  isCountedSend,
  isNotSelf,
  isOverridden,
  overrideSet,
  passesClimbFilter,
  RATING_SCARCE_BELOW,
  withinWeeklyCap,
} from '../guards';
import type { LiveContributionKind } from '../kinds';
import { comparePickOrder, compareServerOrder, isoWeek, isoWeekStart } from '../time';
import { priceFor, versionAt } from '../values';
import type { DesiredRow, TickFact } from '../types';
import {
  buildRow,
  groupBy,
  indexFacts,
  inScope,
  placeFromTick,
  priceVersionsOf,
  sortedKeys,
  sortRows,
  tickClimbAngleKey,
  tickClimbKey,
  type ContributionFacts,
  type ContributionPlanScope,
} from './facts';

type RatingDimension = {
  kind: Extract<LiveContributionKind, 'help_rating_quality' | 'help_rating_grade'>;
  scarceKind: Extract<LiveContributionKind, 'help_rating_quality_scarce' | 'help_rating_grade_scarce'>;
  hasOpinion: (tick: TickFact) => boolean;
};

const DIMENSIONS: readonly RatingDimension[] = [
  { kind: 'help_rating_quality', scarceKind: 'help_rating_quality_scarce', hasOpinion: hasQualityOpinion },
  { kind: 'help_rating_grade', scarceKind: 'help_rating_grade_scarce', hasOpinion: hasGradeOpinion },
];

type RatingField = { dimension: RatingDimension; tick: TickFact };

type RatingBundle = {
  sourceId: string;
  setterId: string | null;
  opportunity: TickFact;
  week: string;
  /** Unvetoed fields. An empty bundle takes no cap slot. */
  fields: RatingField[];
};

function earliestInPickOrder(ticks: readonly TickFact[]): TickFact | undefined {
  return [...ticks].sort(comparePickOrder)[0];
}

/**
 * Distinct raters other than the earner and the setter who gave this opinion
 * at the climb-angle strictly before `fieldTick` in server order.
 */
export function earlierDistinctRaters(
  fieldTick: TickFact,
  climbAngleTicks: readonly TickFact[],
  setterId: string | null,
  hasOpinion: (tick: TickFact) => boolean,
): number {
  const raters = new Set<string>();
  for (const tick of climbAngleTicks) {
    if (compareServerOrder(tick, fieldTick) >= 0) {
      break;
    }
    if (tick.userId !== fieldTick.userId && isNotSelf(tick.userId, setterId) && hasOpinion(tick)) {
      raters.add(tick.userId);
    }
  }
  return raters.size;
}

function bundlesOf(
  userId: string,
  userTicks: readonly TickFact[],
  climbsByKey: ReturnType<typeof indexFacts>['climbsByKey'],
  vetoes: ReadonlySet<string>,
): RatingBundle[] {
  const ticksByClimbAngle = groupBy(userTicks, tickClimbAngleKey);
  const bundles: RatingBundle[] = [];
  for (const sourceId of sortedKeys(ticksByClimbAngle)) {
    const climbAngleTicks = ticksByClimbAngle.get(sourceId) ?? [];
    const climb = climbsByKey.get(tickClimbKey(climbAngleTicks[0]));
    const opportunity = earliestInPickOrder(climbAngleTicks.filter(isCountedSend));
    if (!opportunity || !passesClimbFilter(climb) || !isNotSelf(userId, climb.setterId)) {
      continue;
    }
    const fields: RatingField[] = [];
    for (const dimension of DIMENSIONS) {
      const fieldTick = earliestInPickOrder(climbAngleTicks.filter(dimension.hasOpinion));
      if (fieldTick && !isOverridden(vetoes, userId, dimension.kind, sourceId)) {
        fields.push({ dimension, tick: fieldTick });
      }
    }
    bundles.push({ sourceId, setterId: climb.setterId, opportunity, week: isoWeek(opportunity.createdAt), fields });
  }
  return bundles;
}

export function planRatingRows(facts: ContributionFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const priceVersions = priceVersionsOf(facts);
  const ticksByClimbAngle = groupBy(facts.ticks, tickClimbAngleKey, compareServerOrder);
  const rows: DesiredRow[] = [];
  for (const userId of sortedKeys(index.ticksByUser)) {
    const bundles = bundlesOf(userId, index.ticksByUser.get(userId) ?? [], index.climbsByKey, vetoes);
    const bundlesByWeek = groupBy(
      bundles.filter((bundle) => bundle.fields.length > 0),
      (bundle) => bundle.week,
    );
    for (const week of sortedKeys(bundlesByWeek)) {
      if (!inScope(scope, userId, week)) {
        continue;
      }
      const { config } = versionAt(isoWeekStart(week), priceVersions);
      const kept = withinWeeklyCap(
        bundlesByWeek.get(week) ?? [],
        (left, right) => compareServerOrder(left.opportunity, right.opportunity),
        config.ratingBundleCap,
      );
      for (const bundle of kept) {
        for (const { dimension, tick } of bundle.fields) {
          const input = {
            userId,
            actorId: userId,
            sourceId: bundle.sourceId,
            earnedAt: tick.createdAt,
            bucket: week,
            ...placeFromTick(tick),
          };
          rows.push(buildRow(dimension.kind, input, priceFor(dimension.kind, tick.createdAt, priceVersions)));
          const raters = earlierDistinctRaters(
            tick,
            ticksByClimbAngle.get(bundle.sourceId) ?? [],
            bundle.setterId,
            dimension.hasOpinion,
          );
          if (raters < RATING_SCARCE_BELOW && !isOverridden(vetoes, userId, dimension.scarceKind, bundle.sourceId)) {
            rows.push(
              buildRow(dimension.scarceKind, input, priceFor(dimension.scarceKind, tick.createdAt, priceVersions)),
            );
          }
        }
      }
    }
  }
  return sortRows(rows);
}
