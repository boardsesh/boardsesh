/**
 * Beta rows (`science-alignment.md` 2.2.3), counted toward the rung and karma.
 * Mirrors `beta_window` and `beta_classification` (`users.sql:36-50,149-160`):
 * - an earning row is attributed, listed, on a listed climb, not posted by
 *   the setter, verified, visible (D5) and has a parsed `created_at`. No own
 *   send is needed: filming a friend earns;
 * - `help_beta_first` (20) when no other listed row on any member of the
 *   canonical climb, at a compatible angle, comes earlier in beta order or has
 *   no usable time. Unverified, unattributed and Aurora rows all block;
 * - `help_beta_wanted` (30) when first and at least 5 distinct non-setter
 *   climbers had a counted send there before it (server time, D7);
 * - `help_beta_alternative` (10) for every other earning row;
 * - one video identity earns once per canonical climb: the earliest listed
 *   row carrying it wins, and earns only if it is an earning row (D12);
 * - 3 rows a week per poster, in beta order.
 *
 * Facts a scoped run of `poster_week:<user>:<week>` needs: every beta row on
 * each canonical climb the poster has a row on, the ticks there (wanted
 * counts), and the climbs.
 */
import {
  anglesCompatible,
  BETA_WANTED_MIN_SENDERS,
  isBetaVisible,
  isCompetingBeta,
  isCountedSend,
  isFamilyOverridden,
  isNotSelf,
  overrideSet,
  parseBetaTimestamp,
  passesClimbFilter,
  withinWeeklyCap,
  type BetaTimestamp,
} from '../guards';
import { betaSourceId, climbSourceId, CONTRIBUTION_KIND_FAMILIES, type LiveContributionKind } from '../kinds';
import { compareBetaOrder, isoWeek, isoWeekStart } from '../time';
import { priceFor, versionAt } from '../values';
import type { BetaFact, ClimbFact, DesiredRow, TickFact } from '../types';
import {
  buildRow,
  earnerBucketKey,
  groupBy,
  indexFacts,
  inScope,
  NO_PLACE,
  priceVersionsOf,
  sortedKeys,
  sortRows,
  type ContributionFacts,
  type ContributionPlanScope,
} from './facts';

export type BetaPlanFacts = ContributionFacts & { betas: readonly BetaFact[] };

type BetaKind = Extract<LiveContributionKind, 'help_beta_first' | 'help_beta_wanted' | 'help_beta_alternative'>;

type TimedBeta = { beta: BetaFact; timestamp: BetaTimestamp | null };

type BetaCandidate = TimedBeta & {
  posterId: string;
  kind: BetaKind;
  sourceId: string;
  at: Date;
  week: string;
};

function compareTimedBetas(left: TimedBeta, right: TimedBeta): number {
  return compareBetaOrder(
    { ...left.beta, epochMicros: left.timestamp?.epochMicros ?? null },
    { ...right.beta, epochMicros: right.timestamp?.epochMicros ?? null },
  );
}

function isSameRow(left: BetaFact, right: BetaFact): boolean {
  return left.boardType === right.boardType && left.climbUuid === right.climbUuid && left.link === right.link;
}

/** No other competing row at a compatible angle comes earlier, or lacks a usable time. */
export function isFirstBeta(candidate: TimedBeta, climbBetas: readonly TimedBeta[]): boolean {
  return !climbBetas.some(
    (other) =>
      !isSameRow(other.beta, candidate.beta) &&
      isCompetingBeta(other.beta) &&
      anglesCompatible(other.beta.angle, candidate.beta.angle) &&
      (other.timestamp === null || compareTimedBetas(other, candidate) < 0),
  );
}

/** Distinct climbers other than the setter with a counted send at the video's angle before it. */
export function sendersBefore(
  at: Date,
  angle: number | null,
  climbTicks: readonly TickFact[],
  setterId: string | null,
) {
  const senders = new Set<string>();
  for (const tick of climbTicks) {
    if (
      isCountedSend(tick) &&
      tick.createdAt.getTime() < at.getTime() &&
      (angle === null || tick.angle === angle) &&
      isNotSelf(tick.userId, setterId)
    ) {
      senders.add(tick.userId);
    }
  }
  return senders.size;
}

function betaKindFor(first: boolean, wanted: boolean): BetaKind {
  if (!first) {
    return 'help_beta_alternative';
  }
  return wanted ? 'help_beta_wanted' : 'help_beta_first';
}

/** An attributed, listed, verified, visible row with a usable time, not by the setter. */
function isEarningRow(timed: TimedBeta, climb: ClimbFact): timed is TimedBeta & { timestamp: BetaTimestamp } {
  const { beta } = timed;
  return (
    beta.createdByUserId !== null &&
    isCompetingBeta(beta) &&
    isNotSelf(beta.createdByUserId, climb.setterId) &&
    beta.verified &&
    isBetaVisible(beta) &&
    timed.timestamp !== null
  );
}

/** The earning rows on one canonical climb, each classified, one per video identity. */
function candidatesOnClimb(
  climbBetas: readonly TimedBeta[],
  climb: ClimbFact | undefined,
  climbTicks: readonly TickFact[],
): BetaCandidate[] {
  const winnerByIdentity = new Map<string, TimedBeta>();
  for (const timed of [...climbBetas].sort(compareTimedBetas)) {
    const identity = timed.beta.videoIdentity;
    if (identity !== null && isCompetingBeta(timed.beta) && !winnerByIdentity.has(identity)) {
      winnerByIdentity.set(identity, timed);
    }
  }
  const candidates: BetaCandidate[] = [];
  if (!passesClimbFilter(climb)) {
    return candidates;
  }
  for (const [identity, winner] of winnerByIdentity) {
    const posterId = winner.beta.createdByUserId;
    if (posterId === null || !isEarningRow(winner, climb)) {
      continue;
    }
    const first = isFirstBeta(winner, climbBetas);
    const wanted =
      first &&
      sendersBefore(winner.timestamp.at, winner.beta.angle, climbTicks, climb.setterId) >= BETA_WANTED_MIN_SENDERS;
    candidates.push({
      ...winner,
      posterId,
      kind: betaKindFor(first, wanted),
      sourceId: betaSourceId(winner.beta.boardType, winner.beta.canonicalClimbUuid, identity),
      at: winner.timestamp.at,
      week: isoWeek(winner.timestamp.at),
    });
  }
  return candidates;
}

export function planBetaRows(facts: BetaPlanFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const priceVersions = priceVersionsOf(facts);
  const betasByClimb = groupBy(
    facts.betas.map((beta): TimedBeta => ({ beta, timestamp: parseBetaTimestamp(beta.createdAt) })),
    (timed) => climbSourceId(timed.beta.boardType, timed.beta.canonicalClimbUuid),
  );
  const candidates = sortedKeys(betasByClimb).flatMap((climbKey) =>
    candidatesOnClimb(
      betasByClimb.get(climbKey) ?? [],
      index.climbsByKey.get(climbKey),
      index.ticksByClimb.get(climbKey) ?? [],
    ).filter(
      (candidate) =>
        !isFamilyOverridden(vetoes, candidate.posterId, CONTRIBUTION_KIND_FAMILIES.beta, candidate.sourceId),
    ),
  );
  const rows: DesiredRow[] = [];
  const candidatesByBucket = groupBy(candidates, (candidate) => earnerBucketKey(candidate.posterId, candidate.week));
  for (const bucketCandidates of candidatesByBucket.values()) {
    const { posterId, week } = bucketCandidates[0];
    if (!inScope(scope, posterId, week)) {
      continue;
    }
    const { config } = versionAt(isoWeekStart(week), priceVersions);
    for (const candidate of withinWeeklyCap(bucketCandidates, compareTimedBetas, config.betaCap)) {
      const attached = candidate.beta.attachedTick;
      const input = {
        userId: posterId,
        actorId: posterId,
        sourceId: candidate.sourceId,
        earnedAt: candidate.at,
        bucket: week,
        ...NO_PLACE,
        boardType: candidate.beta.boardType,
        climbUuid: candidate.beta.canonicalClimbUuid,
        layoutId: attached?.layoutId ?? null,
        boardId: attached?.boardId ?? null,
        gymId: attached?.gymId ?? null,
        tickUuid: attached?.tickUuid ?? null,
      };
      rows.push(buildRow(candidate.kind, input, priceFor(candidate.kind, candidate.at, priceVersions)));
    }
  }
  return sortRows(rows);
}
