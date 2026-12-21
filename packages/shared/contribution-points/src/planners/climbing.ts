/**
 * Climbing rows (`science-alignment.md` 2.1), counted toward the rung only:
 * - `climb_participation`: 5 for a week with an eligible native tick of any
 *   status, own climbs included (`users.sql:185-190`);
 * - `climb_first_send`: 5 for each first send, the first 30 a week;
 * - `climb_strength`: `min(grade_bonus, 5)` for the top 10 first sends of the
 *   week by grade, ranked among every first-send candidate, past the send cap
 *   too (`model.py:213-242`). Strength is a premium on an eligible first send,
 *   so vetoing the first send vetoes its strength too; a strength-only veto
 *   leaves the first send paid.
 *
 * Facts a scoped run of `climber_week:<user>:<week>` needs: every tick of the
 * climber (a first send's blockers are their own earlier sends on the climb,
 * in any week), the climbs those ticks are on, and the current grades there.
 */
import {
  firstSendOf,
  isEligibleTick,
  isNotSelf,
  isOverridden,
  overrideSet,
  passesClimbFilter,
  withinWeeklyCap,
} from '../guards';
import { climbSourceId, weekSourceId } from '../kinds';
import { compareServerOrder, isoWeek, isoWeekStart } from '../time';
import { priceFor, strengthPriceFor, versionAt, type ContributionPriceVersion } from '../values';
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
  type FactIndex,
} from './facts';

/** A first send that may earn: native, not `only_me`, on a listed climb, not the climber's own climb. */
export type FirstSendCandidate = {
  tick: TickFact;
  sourceId: string;
  week: string;
  gradeBonus: number;
  fromCatalogue: boolean;
};

/** Every first-send candidate of one climber, over all their climbs. */
export function firstSendCandidates(userId: string, index: FactIndex): FirstSendCandidate[] {
  const ticksByClimb = groupBy(index.ticksByUser.get(userId) ?? [], tickClimbKey);
  const candidates: FirstSendCandidate[] = [];
  for (const climbKey of sortedKeys(ticksByClimb)) {
    const firstSend = firstSendOf(ticksByClimb.get(climbKey) ?? []);
    const climb = index.climbsByKey.get(climbKey);
    if (!firstSend || !isEligibleTick(firstSend) || !passesClimbFilter(climb) || !isNotSelf(userId, climb.setterId)) {
      continue;
    }
    const grade = index.gradesByClimbAngle.get(tickClimbAngleKey(firstSend));
    candidates.push({
      tick: firstSend,
      sourceId: climbSourceId(firstSend.boardType, firstSend.canonicalClimbUuid),
      week: isoWeek(firstSend.createdAt),
      gradeBonus: grade?.gradeBonus ?? 0,
      fromCatalogue: grade?.gradeSource === 'catalogue',
    });
  }
  return candidates;
}

function participationRows(
  userId: string,
  index: FactIndex,
  vetoes: ReadonlySet<string>,
  priceVersions: readonly ContributionPriceVersion[],
): DesiredRow[] {
  const eligible = (index.ticksByUser.get(userId) ?? []).filter(
    (tick) => isEligibleTick(tick) && passesClimbFilter(index.climbsByKey.get(tickClimbKey(tick))),
  );
  const rows: DesiredRow[] = [];
  for (const [week, weekTicks] of groupBy(eligible, (tick) => isoWeek(tick.createdAt))) {
    const sourceId = weekSourceId(week);
    if (isOverridden(vetoes, userId, 'climb_participation', sourceId)) {
      continue;
    }
    // Ticks arrive in server order: the week's first qualifying tick is its cause.
    const firstTick = weekTicks[0];
    const input = { userId, actorId: userId, sourceId, earnedAt: firstTick.createdAt, bucket: week };
    rows.push(
      buildRow(
        'climb_participation',
        { ...input, ...placeFromTick(firstTick) },
        priceFor('climb_participation', firstTick.createdAt, priceVersions),
      ),
    );
  }
  return rows;
}

function compareByServerOrder(left: FirstSendCandidate, right: FirstSendCandidate): number {
  return compareServerOrder(left.tick, right.tick);
}

/** Grade bonus descending, then server order. */
function compareByStrength(left: FirstSendCandidate, right: FirstSendCandidate): number {
  return right.gradeBonus - left.gradeBonus || compareByServerOrder(left, right);
}

function weekRows(
  userId: string,
  week: string,
  candidates: readonly FirstSendCandidate[],
  vetoes: ReadonlySet<string>,
  priceVersions: readonly ContributionPriceVersion[],
): DesiredRow[] {
  const { config } = versionAt(isoWeekStart(week), priceVersions);
  const rowInput = (candidate: FirstSendCandidate) => ({
    userId,
    actorId: userId,
    sourceId: candidate.sourceId,
    earnedAt: candidate.tick.createdAt,
    bucket: week,
    ...placeFromTick(candidate.tick),
  });
  const sendCandidates = candidates.filter(
    (candidate) => !isOverridden(vetoes, userId, 'climb_first_send', candidate.sourceId),
  );
  const rows = withinWeeklyCap(sendCandidates, compareByServerOrder, config.sendCap).map((candidate) =>
    buildRow(
      'climb_first_send',
      rowInput(candidate),
      priceFor('climb_first_send', candidate.tick.createdAt, priceVersions),
    ),
  );
  const strengthCandidates = candidates.filter(
    (candidate) =>
      candidate.gradeBonus > 0 &&
      (config.includeCatalogueFallback || !candidate.fromCatalogue) &&
      !isOverridden(vetoes, userId, 'climb_first_send', candidate.sourceId) &&
      !isOverridden(vetoes, userId, 'climb_strength', candidate.sourceId),
  );
  const strengthCap = Math.min(config.strengthCap, config.sendCap);
  for (const candidate of withinWeeklyCap(strengthCandidates, compareByStrength, strengthCap)) {
    const price = strengthPriceFor(candidate.gradeBonus, candidate.tick.createdAt, priceVersions);
    if (price.points > 0) {
      rows.push(buildRow('climb_strength', rowInput(candidate), price));
    }
  }
  return rows;
}

export function planClimbingRows(facts: ContributionFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const priceVersions = priceVersionsOf(facts);
  const rows: DesiredRow[] = [];
  for (const userId of sortedKeys(index.ticksByUser)) {
    rows.push(...participationRows(userId, index, vetoes, priceVersions));
    const candidatesByWeek = groupBy(firstSendCandidates(userId, index), (candidate) => candidate.week);
    for (const week of sortedKeys(candidatesByWeek)) {
      rows.push(...weekRows(userId, week, candidatesByWeek.get(week) ?? [], vetoes, priceVersions));
    }
  }
  return sortRows(rows.filter((row) => inScope(scope, row.userId, row.bucket)));
}
