/**
 * Setting rows: `setting_send`, `setting_early` and `setting_star`, earned by a
 * climb's Boardsesh author when another climber sends it. Plan 5.3.
 *
 * Facts a scoped run needs: every tick of each candidate sender (catch-up,
 * diversity, pair caps), every tick on each candidate climb (early rank), the
 * climbs of all those ticks, and the accounts of their senders and setters.
 */
import {
  catchUpBatchTickUuids,
  isNativeSend,
  isOverridden,
  overrideSet,
  passesSharedGuards,
  senderDiversityVestsAt,
  SETTING_EARLY_RANKS,
  SETTING_STAR_MIN_QUALITY,
  withinSetterPairCaps,
  type CapCandidate,
} from '../guards';
import { climbSenderSourceId } from '../kinds';
import { compareKeys, laterOf } from '../time';
import type { ClimbFact, DesiredRow, TickFact } from '../types';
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

export type SettingPlanScope = {
  /** Plan every sender's rows on these climbs (`board:climb`). */
  climbKeys?: ReadonlySet<string>;
  /** Plan these senders' rows on every climb. */
  senderIds?: ReadonlySet<string>;
};

type SettingCandidate = CapCandidate & {
  climb: ClimbFact;
  climbKey: string;
  senderId: string;
  setterId: string;
  sourceId: string;
  /** The sender's first eligible send: the cause of `setting_send` and `setting_early`. */
  firstSend: TickFact;
  /** The sender's latest eligible send: the cause of `setting_star`. */
  latestSend: TickFact;
};

/** The sender's first send that passes the shared guards decides their early rank; caps and sender-wide guards don't. */
function earlySenderIdsFor(climbKey: string, index: FactIndex): Set<string> {
  const climb = index.climbsByKey.get(climbKey);
  const setterId = climb?.setterId ?? null;
  const firstSendBySender = new Map<string, TickFact>();
  for (const tick of index.ticksByClimb.get(climbKey) ?? []) {
    if (firstSendBySender.has(tick.userId) || !setterId || !isNativeSend(tick)) {
      continue;
    }
    const passes = passesSharedGuards({
      accountsById: index.accountsById,
      accountIds: [setterId, tick.userId],
      contributorId: tick.userId,
      ownerId: setterId,
      at: tick.createdAt,
      climb,
      audiences: [tick.audience],
    });
    if (passes) {
      firstSendBySender.set(tick.userId, tick);
    }
  }
  // Ticks arrive in server order, so insertion order is the rank.
  return new Set([...firstSendBySender.keys()].slice(0, SETTING_EARLY_RANKS));
}

function candidatesForSender(
  senderId: string,
  senderTicks: readonly TickFact[],
  index: FactIndex,
  vetoes: ReadonlySet<string>,
): SettingCandidate[] {
  const diversityVestsAt = senderDiversityVestsAt(senderTicks, index.climbsByKey);
  if (!diversityVestsAt) {
    return [];
  }
  const batchTickUuids = catchUpBatchTickUuids(senderTicks);
  const ticksByClimb = new Map<string, TickFact[]>();
  for (const tick of senderTicks) {
    const climbTicks = ticksByClimb.get(tickClimbKey(tick)) ?? [];
    climbTicks.push(tick);
    ticksByClimb.set(tickClimbKey(tick), climbTicks);
  }
  const candidates: SettingCandidate[] = [];
  for (const climbKey of [...ticksByClimb.keys()].sort(compareKeys)) {
    const climb = index.climbsByKey.get(climbKey);
    const setterId = climb?.setterId;
    if (!climb || !setterId) {
      continue;
    }
    const eligibleSends = (ticksByClimb.get(climbKey) ?? []).filter(
      (tick) =>
        isNativeSend(tick) &&
        !batchTickUuids.has(tick.tickUuid) &&
        passesSharedGuards({
          accountsById: index.accountsById,
          accountIds: [setterId, senderId],
          contributorId: senderId,
          ownerId: setterId,
          at: tick.createdAt,
          climb,
          audiences: [tick.audience],
        }),
    );
    const sourceId = climbSenderSourceId(climb.boardType, climb.climbUuid, senderId);
    if (eligibleSends.length === 0 || isOverridden(vetoes, setterId, 'setting_send', sourceId)) {
      continue;
    }
    candidates.push({
      climb,
      climbKey,
      senderId,
      setterId,
      sourceId,
      firstSend: eligibleSends[0],
      latestSend: eligibleSends[eligibleSends.length - 1],
      earnedAt: laterOf(eligibleSends[0].createdAt, diversityVestsAt),
      tieKey: climbKey,
    });
  }
  return candidates;
}

/** Candidates that survive the (sender, setter) month and lifetime caps. */
function countedCandidates(candidates: readonly SettingCandidate[]): SettingCandidate[] {
  const bySetter = new Map<string, SettingCandidate[]>();
  for (const candidate of candidates) {
    bySetter.set(candidate.setterId, [...(bySetter.get(candidate.setterId) ?? []), candidate]);
  }
  return [...bySetter.values()].flatMap((pairCandidates) => withinSetterPairCaps(pairCandidates));
}

function rowsForCandidate(
  candidate: SettingCandidate,
  isEarly: boolean,
  vetoes: ReadonlySet<string>,
  facts: ContributionFacts,
): DesiredRow[] {
  const { setterId, senderId, sourceId, firstSend, latestSend } = candidate;
  const rowIdentity = { userId: setterId, actorId: senderId, sourceId };
  const rows = [
    buildRow(
      'setting_send',
      { ...rowIdentity, earnedAt: candidate.earnedAt, ...placeFromTick(firstSend) },
      facts.priceVersions,
    ),
  ];
  if (isEarly && !isOverridden(vetoes, setterId, 'setting_early', sourceId)) {
    rows.push(
      buildRow(
        'setting_early',
        { ...rowIdentity, earnedAt: candidate.earnedAt, ...placeFromTick(firstSend) },
        facts.priceVersions,
      ),
    );
  }
  const starred = (latestSend.quality ?? 0) >= SETTING_STAR_MIN_QUALITY;
  if (starred && !isOverridden(vetoes, setterId, 'setting_star', sourceId)) {
    const earnedAt = laterOf(candidate.earnedAt, latestSend.createdAt);
    rows.push(
      buildRow('setting_star', { ...rowIdentity, earnedAt, ...placeFromTick(latestSend) }, facts.priceVersions),
    );
  }
  return rows;
}

/**
 * Plan setting rows from facts. Each (climb, sender) pair is evaluated whole:
 * shared guards on every send, catch-up batches and sender diversity over the
 * sender's facts, then the pair caps, then the early rank and the star.
 */
export function planSettingRows(facts: ContributionFacts, scope: SettingPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const earlyByClimb = new Map<string, Set<string>>();
  const rows: DesiredRow[] = [];
  for (const senderId of [...index.ticksByUser.keys()].sort(compareKeys)) {
    const candidates = candidatesForSender(senderId, index.ticksByUser.get(senderId) ?? [], index, vetoes);
    for (const candidate of countedCandidates(candidates)) {
      if (
        !inScope([
          [scope.climbKeys, candidate.climbKey],
          [scope.senderIds, senderId],
        ])
      ) {
        continue;
      }
      const earlySenderIds = earlyByClimb.get(candidate.climbKey) ?? earlySenderIdsFor(candidate.climbKey, index);
      earlyByClimb.set(candidate.climbKey, earlySenderIds);
      rows.push(...rowsForCandidate(candidate, earlySenderIds.has(senderId), vetoes, facts));
    }
  }
  return sortRows(rows);
}
