/**
 * Setting rows (`science-alignment.md` 2.3), counted toward the rung only.
 * Mirrors `setter_events` (`users.sql:169-184`):
 * 1. take each sender's first send of the climb (pick order, 1.3);
 * 2. keep it only if it is native and not `only_me`, the climb has a
 *    Boardsesh author and passes the climb filter, and the sender is not the
 *    setter;
 * 3. number the survivors in pick order: `sender_number`.
 * Senders 1-10 earn `setting_early` (3), 11-50 `setting_later` (1). The
 * setter's points are capped at 50 a week, bucketed and ranked by the
 * sender's first-send server time. No account-age gate.
 *
 * Facts a scoped run of `setter_week:<setter>:<week>` needs: every tick on
 * each climb the setter has a ranked sender on in that week, and the climbs.
 */
import {
  firstSendOf,
  isEligibleTick,
  isFamilyOverridden,
  isNotSelf,
  overrideSet,
  passesClimbFilter,
  SETTING_EARLY_RANKS,
  SETTING_LAST_RANK,
  withinPointsCap,
} from '../guards';
import { climbSenderSourceId, CONTRIBUTION_KIND_FAMILIES, type LiveContributionKind } from '../kinds';
import { comparePickOrder, compareServerOrder, isoWeek, isoWeekStart } from '../time';
import { priceFor, versionAt } from '../values';
import type { ClimbFact, DesiredRow, TickFact } from '../types';
import {
  buildRow,
  earnerBucketKey,
  groupBy,
  indexFacts,
  inScope,
  placeFromTick,
  priceVersionsOf,
  sortedKeys,
  sortRows,
  type ContributionFacts,
  type ContributionPlanScope,
} from './facts';

/** One ranked sender of a climb. */
export type RankedSender = { senderId: string; firstSend: TickFact; senderNumber: number };

/**
 * Each sender's first send of the climb, kept when native and visible and
 * not the setter's, numbered in pick order. A sender whose first send was
 * imported or `only_me` takes no rank (the window runs after the filter).
 * The climb's own state is not read here.
 */
export function sendersInPickOrder(setterId: string, climbTicks: readonly TickFact[]): RankedSender[] {
  const ticksBySender = groupBy(climbTicks, (tick) => tick.userId);
  const firstSends: TickFact[] = [];
  for (const senderId of sortedKeys(ticksBySender)) {
    const firstSend = firstSendOf(ticksBySender.get(senderId) ?? []);
    if (firstSend && isEligibleTick(firstSend) && isNotSelf(senderId, setterId)) {
      firstSends.push(firstSend);
    }
  }
  return firstSends
    .sort(comparePickOrder)
    .map((firstSend, rank) => ({ senderId: firstSend.userId, firstSend, senderNumber: rank + 1 }));
}

/** The climb's ranked senders: none unless the climb has an author and passes the climb filter. */
export function rankedSenders(climb: ClimbFact, climbTicks: readonly TickFact[]): RankedSender[] {
  if (!climb.setterId || !passesClimbFilter(climb)) {
    return [];
  }
  return sendersInPickOrder(climb.setterId, climbTicks);
}

type SettingCandidate = {
  setterId: string;
  kind: Extract<LiveContributionKind, 'setting_early' | 'setting_later'>;
  sourceId: string;
  firstSend: TickFact;
  week: string;
  points: number;
  configVersion: number;
};

function candidatesOnClimb(climb: ClimbFact, climbTicks: readonly TickFact[], facts: ContributionFacts) {
  const setterId = climb.setterId;
  if (!setterId) {
    return [];
  }
  return rankedSenders(climb, climbTicks)
    .filter(({ senderNumber }) => senderNumber <= SETTING_LAST_RANK)
    .map(({ senderId, firstSend, senderNumber }): SettingCandidate => {
      const kind = senderNumber <= SETTING_EARLY_RANKS ? 'setting_early' : 'setting_later';
      return {
        setterId,
        kind,
        sourceId: climbSenderSourceId(climb.boardType, climb.climbUuid, senderId),
        firstSend,
        week: isoWeek(firstSend.createdAt),
        ...priceFor(kind, firstSend.createdAt, priceVersionsOf(facts)),
      };
    });
}

export function planSettingRows(facts: ContributionFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const candidates = sortedKeys(index.climbsByKey).flatMap((climbKey) => {
    const climb = index.climbsByKey.get(climbKey);
    return climb ? candidatesOnClimb(climb, index.ticksByClimb.get(climbKey) ?? [], facts) : [];
  });
  const unvetoed = candidates.filter(
    (candidate) =>
      !isFamilyOverridden(vetoes, candidate.setterId, CONTRIBUTION_KIND_FAMILIES.setting, candidate.sourceId),
  );
  const rows: DesiredRow[] = [];
  for (const bucketCandidates of groupBy(unvetoed, (candidate) =>
    earnerBucketKey(candidate.setterId, candidate.week),
  ).values()) {
    const { setterId, week } = bucketCandidates[0];
    if (!inScope(scope, setterId, week)) {
      continue;
    }
    const { config } = versionAt(isoWeekStart(week), priceVersionsOf(facts));
    const paid = withinPointsCap(
      bucketCandidates,
      (left, right) => compareServerOrder(left.firstSend, right.firstSend),
      config.setterWeeklyCap,
    );
    for (const candidate of paid) {
      const input = {
        userId: setterId,
        actorId: candidate.firstSend.userId,
        sourceId: candidate.sourceId,
        earnedAt: candidate.firstSend.createdAt,
        bucket: week,
        ...placeFromTick(candidate.firstSend),
      };
      rows.push(buildRow(candidate.kind, input, candidate));
    }
  }
  return sortRows(rows);
}
