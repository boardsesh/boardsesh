/**
 * Turns the outbox's source keys (`tick:`, `climb-state:`, `beta:`; see
 * `@boardsesh/db/queries` contribution-dirty.ts) into fact changes the group
 * DAG expands, reading the context a writer never has to know:
 *
 * - `tick:<uuid>`: the tick's fact, as a tick change (its audience feeds every
 *   setting and rating row it causes), plus the climb of any beta row attached
 *   to it, as a beta change (the attached tick's audience is one leg of beta
 *   visibility, even for an attempt that has no fact).
 * - `climb-state:<board>:<climb>`: a climb-state change naming every sender
 *   and every rated angle in the climb's facts.
 * - `beta:<board>:<climb>`: a beta change.
 *
 * Climb-state and beta changes name the posters whose daily first-beta cap can
 * move: every poster with a dated beta row on the climb now, and every poster
 * of a live `help_first_beta` row on it. The live rows are the state before
 * the change, so a poster whose video went still has their other firsts that
 * day replanned.
 *
 * Any other key passes through unchanged.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { boardBetaLinks, contributionPoints, contributionTickFacts } from '@boardsesh/db/schema';
import { parseContributionSourceKey } from '@boardsesh/db/queries';
import { utcDay, type ContributionFactChange, type PosterDay } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbKeyOf, type ClimbRef } from './fact-reader';
import { betaPosterDaysByClimb, describeFactChanges } from './tick-facts';

export type SourceKeyExpansion = {
  changes: ContributionFactChange[];
  /** Keys that are not source keys: group keys, or keys for another version. */
  groupKeys: string[];
};

type ClimbFactsSummary = { senderIds: Set<string>; ratedAngles: Set<number> };

function uniqueClimbs(climbs: Iterable<ClimbRef>): ClimbRef[] {
  return [...new Map([...climbs].map((climb) => [climbKeyOf(climb), climb])).values()];
}

/** Every poster whose first-beta cap a change on these climbs can move, before and after it. */
async function posterDaysByClimb(transaction: FeedTransaction, climbs: readonly ClimbRef[]) {
  const posterDays = await betaPosterDaysByClimb(transaction, climbs);
  if (climbs.length === 0) {
    return posterDays;
  }
  const liveFirsts = await transaction
    .select({
      userId: contributionPoints.userId,
      sourceId: contributionPoints.sourceId,
      earnedAt: contributionPoints.earnedAt,
    })
    .from(contributionPoints)
    .where(
      // A first-beta row carries its poster's send's place, so board and climb let
      // contribution_points_climb_idx serve this read; the source id trims the cross pairs.
      and(
        eq(contributionPoints.kind, 'help_first_beta'),
        inArray(contributionPoints.boardType, [...new Set(climbs.map((climb) => climb.boardType))]),
        inArray(contributionPoints.climbUuid, [...new Set(climbs.map((climb) => climb.climbUuid))]),
        inArray(contributionPoints.sourceId, climbs.map(climbKeyOf)),
        isNull(contributionPoints.revokedAt),
      ),
    );
  for (const row of liveFirsts) {
    const posterDay: PosterDay = { userId: row.userId, day: utcDay(row.earnedAt) };
    posterDays.set(row.sourceId, [...(posterDays.get(row.sourceId) ?? []), posterDay]);
  }
  return posterDays;
}

async function summariseClimbFacts(transaction: FeedTransaction, climbs: readonly ClimbRef[]) {
  const byClimb = new Map<string, ClimbFactsSummary>();
  if (climbs.length === 0) {
    return byClimb;
  }
  const rows = await transaction
    .select({
      boardType: contributionTickFacts.boardType,
      climbUuid: contributionTickFacts.climbUuid,
      userId: contributionTickFacts.userId,
      angle: contributionTickFacts.angle,
      quality: contributionTickFacts.quality,
    })
    .from(contributionTickFacts)
    .where(
      and(
        inArray(contributionTickFacts.boardType, [...new Set(climbs.map((climb) => climb.boardType))]),
        inArray(contributionTickFacts.climbUuid, [...new Set(climbs.map((climb) => climb.climbUuid))]),
      ),
    );
  for (const row of rows) {
    const summary = byClimb.get(climbKeyOf(row)) ?? { senderIds: new Set(), ratedAngles: new Set() };
    summary.senderIds.add(row.userId);
    if (row.quality !== null) {
      summary.ratedAngles.add(row.angle);
    }
    byClimb.set(climbKeyOf(row), summary);
  }
  return byClimb;
}

/** Tick changes for the ticks' facts, and the climbs of beta rows attached to them. */
async function expandTicks(transaction: FeedTransaction, tickUuids: readonly string[]) {
  if (tickUuids.length === 0) {
    return { changes: [], betaClimbs: [] };
  }
  const facts = await transaction
    .select()
    .from(contributionTickFacts)
    .where(inArray(contributionTickFacts.tickUuid, [...tickUuids]));
  const betaClimbs = await transaction
    .selectDistinct({ boardType: boardBetaLinks.boardType, climbUuid: boardBetaLinks.climbUuid })
    .from(boardBetaLinks)
    .where(inArray(boardBetaLinks.tickUuid, [...tickUuids]));
  return { changes: await describeFactChanges(transaction, facts), betaClimbs };
}

export async function expandSourceKeys(
  transaction: FeedTransaction,
  outboxKeys: readonly string[],
): Promise<SourceKeyExpansion> {
  const tickUuids: string[] = [];
  const stateClimbs: ClimbRef[] = [];
  const betaClimbs: ClimbRef[] = [];
  const groupKeys: string[] = [];
  for (const outboxKey of outboxKeys) {
    const source = parseContributionSourceKey(outboxKey);
    if (source?.type === 'tick') {
      tickUuids.push(source.tickUuid);
    } else if (source) {
      (source.type === 'beta' ? betaClimbs : stateClimbs).push({
        boardType: source.boardType,
        climbUuid: source.climbUuid,
      });
    } else {
      groupKeys.push(outboxKey);
    }
  }
  const ticks = await expandTicks(transaction, tickUuids);
  const states = uniqueClimbs(stateClimbs);
  const betas = uniqueClimbs([...betaClimbs, ...ticks.betaClimbs]);
  const posterDays = await posterDaysByClimb(transaction, uniqueClimbs([...states, ...betas]));
  const climbFacts = await summariseClimbFacts(transaction, states);
  const changes: ContributionFactChange[] = [
    ...ticks.changes,
    ...states.map((climb): ContributionFactChange => {
      const summary = climbFacts.get(climbKeyOf(climb));
      return {
        type: 'climb_state',
        ...climb,
        senderIds: [...(summary?.senderIds ?? [])],
        ratedAngles: [...(summary?.ratedAngles ?? [])],
        betaPosterDays: posterDays.get(climbKeyOf(climb)) ?? [],
      };
    }),
    ...betas.map((climb): ContributionFactChange => ({
      type: 'beta',
      ...climb,
      betaPosterDays: posterDays.get(climbKeyOf(climb)) ?? [],
    })),
  ];
  return { changes, groupKeys };
}
