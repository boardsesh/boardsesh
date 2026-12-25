/**
 * Reads `board_beta_links` for the beta planner (`science-alignment.md`
 * 2.2.3). Every row on every member of a canonical climb is a fact, earning or
 * not: unattributed, Aurora, unlisted and unverified rows all take part in who
 * is "first", so nothing is filtered here but the climb and the take-off rule.
 *
 * A link an admin took off (`beta_link_removals`, `linkNotTakenOff`) keeps its
 * row in `board_beta_links`, but every reader hides it. Here it counts as
 * deleted: it neither earns nor stands ahead of a later video for first.
 *
 * Rows are matched by canonical members (canonical-climb.ts), never by the raw
 * `climb_uuid` alone, so a video logged on an alias competes with one on the
 * canonical climb.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { boardBetaLinks, boardClimbs, boardseshTicks, contentPrivacy } from '@boardsesh/db/schema';
import { linkNotTakenOff } from '@boardsesh/db/queries';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import { isoWeek, isVerifiedBetaLink, parseBetaTimestamp, type BetaFact } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { canonicalClimbSql, climbMembers } from './canonical-climb';
import { climbKeyOf, unique, type ClimbRef, type UserWeekRef } from './fact-reader';
import { ownedAudience } from './fact-selection';

const betaPrivacy = alias(contentPrivacy, 'contribution_beta_privacy');
const betaTick = alias(boardseshTicks, 'contribution_beta_tick');
const betaTickPrivacy = alias(contentPrivacy, 'contribution_beta_tick_privacy');
const betaTickClimb = alias(boardClimbs, 'contribution_beta_tick_climb');

const betaCanonicalClimb = () => canonicalClimbSql(boardBetaLinks.boardType, boardBetaLinks.climbUuid);

export function createBetaReader(transaction: FeedTransaction) {
  /** Every beta row on any member of the canonical climbs, with its audience and attached tick. */
  async function betasOnClimbs(refs: readonly ClimbRef[]): Promise<BetaFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const members = await climbMembers(transaction, refs);
    const memberUuids = unique([...members.values()].flat());
    if (memberUuids.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbKeyOf));
    const rows = await transaction
      .select({
        boardType: boardBetaLinks.boardType,
        climbUuid: boardBetaLinks.climbUuid,
        canonicalClimbUuid: betaCanonicalClimb(),
        link: boardBetaLinks.link,
        angle: boardBetaLinks.angle,
        isListed: boardBetaLinks.isListed,
        createdAt: boardBetaLinks.createdAt,
        createdByUserId: boardBetaLinks.createdByUserId,
        thumbnail: boardBetaLinks.thumbnail,
        foreignUsername: boardBetaLinks.foreignUsername,
        privacyOwnerId: betaPrivacy.ownerId,
        audience: betaPrivacy.audience,
        tickUuid: betaTick.uuid,
        tickUserId: betaTick.userId,
        tickBoardId: betaTick.reportingBoardId,
        tickGymId: betaTick.reportingGymId,
        tickLayoutId: betaTickClimb.layoutId,
        tickPrivacyOwnerId: betaTickPrivacy.ownerId,
        tickAudience: betaTickPrivacy.audience,
      })
      .from(boardBetaLinks)
      .leftJoin(
        betaPrivacy,
        and(
          eq(betaPrivacy.entityType, 'beta'),
          eq(
            betaPrivacy.entityId,
            sql`${boardBetaLinks.boardType} || ':' || ${boardBetaLinks.climbUuid} || ':' || ${boardBetaLinks.link}`,
          ),
        ),
      )
      .leftJoin(betaTick, eq(betaTick.uuid, boardBetaLinks.tickUuid))
      .leftJoin(
        betaTickClimb,
        and(eq(betaTickClimb.uuid, betaTick.climbUuid), eq(betaTickClimb.boardType, betaTick.boardType)),
      )
      .leftJoin(
        betaTickPrivacy,
        and(eq(betaTickPrivacy.entityType, 'tick'), eq(betaTickPrivacy.entityId, boardBetaLinks.tickUuid)),
      )
      .where(
        and(
          inArray(boardBetaLinks.boardType, unique(refs.map((ref) => ref.boardType))),
          inArray(boardBetaLinks.climbUuid, memberUuids),
          linkNotTakenOff(boardBetaLinks),
        ),
      );
    return rows
      .filter((row) => wanted.has(climbKeyOf({ boardType: row.boardType, climbUuid: row.canonicalClimbUuid })))
      .map((row): BetaFact => {
        const videoIdentity = betaLinkIdentity(row.link);
        return {
          boardType: row.boardType,
          climbUuid: row.climbUuid,
          canonicalClimbUuid: row.canonicalClimbUuid,
          link: row.link,
          angle: row.angle,
          isListed: row.isListed,
          createdAt: row.createdAt,
          createdByUserId: row.createdByUserId,
          videoIdentity,
          verified: isVerifiedBetaLink({
            origin: row.createdByUserId ? 'user' : 'aurora',
            videoIdentity,
            thumbnail: row.thumbnail,
            foreignUsername: row.foreignUsername,
          }),
          audience: ownedAudience(row.privacyOwnerId, row.audience, row.createdByUserId),
          attachedTick:
            row.tickUuid === null
              ? null
              : {
                  tickUuid: row.tickUuid,
                  layoutId: row.tickLayoutId,
                  boardId: row.tickBoardId,
                  gymId: row.tickGymId,
                  audience: ownedAudience(row.tickPrivacyOwnerId, row.tickAudience, row.tickUserId),
                },
        };
      });
  }

  /**
   * The canonical climbs where each poster has a row dated in that poster's
   * week. `created_at` is text in two formats, so it is parsed here, not
   * compared in SQL.
   */
  async function betaClimbsOfPosterWeeks(refs: readonly UserWeekRef[]): Promise<ClimbRef[]> {
    if (refs.length === 0) {
      return [];
    }
    const wantedWeeks = new Set(refs.map((ref) => `${ref.userId}\u0000${ref.week}`));
    const rows = await transaction
      .select({
        boardType: boardBetaLinks.boardType,
        climbUuid: betaCanonicalClimb(),
        createdAt: boardBetaLinks.createdAt,
        createdByUserId: boardBetaLinks.createdByUserId,
      })
      .from(boardBetaLinks)
      .where(inArray(boardBetaLinks.createdByUserId, unique(refs.map((ref) => ref.userId))));
    const climbsByKey = new Map<string, ClimbRef>();
    for (const row of rows) {
      const postedAt = parseBetaTimestamp(row.createdAt)?.at;
      if (postedAt && wantedWeeks.has(`${row.createdByUserId}\u0000${isoWeek(postedAt)}`)) {
        climbsByKey.set(climbKeyOf(row), { boardType: row.boardType, climbUuid: row.climbUuid });
      }
    }
    return [...climbsByKey.values()];
  }

  return { betasOnClimbs, betaClimbsOfPosterWeeks };
}

export type BetaReader = ReturnType<typeof createBetaReader>;
