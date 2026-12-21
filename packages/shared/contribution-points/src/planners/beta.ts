/**
 * First-beta rows: `help_first_beta` for the poster of a climb's first
 * verified video, attached to their own native send. Plan 5.3, "Verified
 * video for `help_first_beta`".
 *
 * Facts a scoped run needs: every beta row on each candidate climb, and on
 * every climb where a candidate poster has a beta row (daily cap), the ticks
 * those rows attach to, the climbs and the posters' accounts.
 */
import {
  FIRST_BETA_DAILY_CAP,
  isBetaVisible,
  isCountedSend,
  isOverridden,
  isVerifiedBeta,
  overrideSet,
  parseBetaTimestamp,
  passesClimbFilter,
  passesSharedGuards,
  withinCaps,
  type BetaTimestamp,
  type CapCandidate,
} from '../guards';
import { climbSourceId } from '../kinds';
import { compareKeys, utcDay } from '../time';
import type { BetaFact, DesiredRow, TickFact } from '../types';
import { buildRow, indexFacts, inScope, placeFromTick, sortRows, tickClimbKey, type ContributionFacts } from './facts';

export type FirstBetaFacts = ContributionFacts & { betas: readonly BetaFact[] };

export type FirstBetaPlanScope = {
  /** Plan first beta on these climbs (`board:climb`). */
  climbKeys?: ReadonlySet<string>;
  /** Plan these posters' first-beta rows everywhere (the daily cap spans climbs). */
  posterIds?: ReadonlySet<string>;
};

type FirstBetaCandidate = CapCandidate & {
  posterId: string;
  climbKey: string;
  sourceId: string;
  ownSend: TickFact;
};

type TimedBeta = { beta: BetaFact; timestamp: BetaTimestamp | null };

/** Parsed time first (unparseable last), then the primary key's `link`. */
function compareTimedBetas(left: TimedBeta, right: TimedBeta): number {
  const leftMicros = left.timestamp?.epochMicros ?? Number.POSITIVE_INFINITY;
  const rightMicros = right.timestamp?.epochMicros ?? Number.POSITIVE_INFINITY;
  if (leftMicros !== rightMicros) {
    return leftMicros < rightMicros ? -1 : 1;
  }
  return compareKeys(left.beta.link, right.beta.link);
}

/** The climb's first visible, verified video, whoever posted it. */
export function firstVerifiedBeta(climbBetas: readonly BetaFact[]): TimedBeta | undefined {
  return climbBetas
    .filter((beta) => isBetaVisible(beta) && isVerifiedBeta(beta))
    .map((beta) => ({ beta, timestamp: parseBetaTimestamp(beta.createdAt) }))
    .sort(compareTimedBetas)[0];
}

export function planFirstBetaRows(facts: FirstBetaFacts, scope: FirstBetaPlanScope = {}): DesiredRow[] {
  const index = indexFacts(facts);
  const vetoes = overrideSet(facts.overrides);
  const betasByClimb = new Map<string, BetaFact[]>();
  for (const beta of facts.betas) {
    const key = climbSourceId(beta.boardType, beta.climbUuid);
    betasByClimb.set(key, [...(betasByClimb.get(key) ?? []), beta]);
  }

  const candidatesByPoster = new Map<string, FirstBetaCandidate[]>();
  for (const climbKey of [...betasByClimb.keys()].sort(compareKeys)) {
    const climb = index.climbsByKey.get(climbKey);
    const firstVerified = passesClimbFilter(climb) ? firstVerifiedBeta(betasByClimb.get(climbKey) ?? []) : undefined;
    // If the first video fails the earner guards, nobody earns for the climb until it goes.
    if (
      !climb ||
      !firstVerified?.timestamp ||
      !firstVerified.beta.createdByUserId ||
      isOverridden(vetoes, firstVerified.beta.createdByUserId, 'help_first_beta', climbKey)
    ) {
      continue;
    }
    const posterId = firstVerified.beta.createdByUserId;
    const ownSend = firstVerified.beta.tickUuid ? index.ticksByUuid.get(firstVerified.beta.tickUuid) : undefined;
    const isOwnNativeSend =
      ownSend !== undefined &&
      ownSend.userId === posterId &&
      tickClimbKey(ownSend) === climbKey &&
      isCountedSend(ownSend);
    const passes =
      isOwnNativeSend &&
      passesSharedGuards({
        accountsById: index.accountsById,
        accountIds: [posterId],
        contributorId: posterId,
        ownerId: climb.setterId,
        at: firstVerified.timestamp.at,
        climb,
        audiences: [firstVerified.beta.audience, firstVerified.beta.tickAudience],
      });
    if (!passes || !ownSend) {
      continue;
    }
    const candidate = {
      posterId,
      climbKey,
      sourceId: climbKey,
      ownSend,
      earnedAt: firstVerified.timestamp.at,
      tieKey: climbKey,
    };
    candidatesByPoster.set(posterId, [...(candidatesByPoster.get(posterId) ?? []), candidate]);
  }

  const rows: DesiredRow[] = [];
  for (const posterCandidates of candidatesByPoster.values()) {
    for (const candidate of withinCaps(posterCandidates, utcDay, FIRST_BETA_DAILY_CAP)) {
      if (
        !inScope([
          [scope.climbKeys, candidate.climbKey],
          [scope.posterIds, candidate.posterId],
        ])
      ) {
        continue;
      }
      const input = {
        userId: candidate.posterId,
        actorId: candidate.posterId,
        sourceId: candidate.sourceId,
        earnedAt: candidate.earnedAt,
        ...placeFromTick(candidate.ownSend),
      };
      rows.push(buildRow('help_first_beta', input, facts.priceVersions));
    }
  }
  return sortRows(rows);
}
