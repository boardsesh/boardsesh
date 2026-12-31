import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { rowsFromResult } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import type { BetaLinksGqlRow } from '@boardsesh/shared-schema';
import { videoLogAttributionCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { normalizeBetaThumbnailUrl } from '../../../lib/beta-link-thumbnails';
import { visibleBoardIdentityIds } from '../../../services/privacy';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { betaLogReadable, betaPrivacyCondition } from '../shared/beta-privacy';

type BetaLinkRow = {
  climbUuid: string;
  link: string;
  foreignUsername: string | null;
  angle: number | null;
  thumbnail: string | null;
  isListed: boolean | null;
  createdAt: string | null;
  betaLinkTickUuid: string | null;
  boardId: number | null;
};

export type FeaturedBetaRow = BetaLinkRow & {
  groupId: string;
  tickUuid: string;
};

/** A featured-beta row as raw `execute` returns it: `bl.board_id` is a bigint, so it arrives as a string. */
type RawFeaturedBetaRow = Omit<FeaturedBetaRow, 'boardId'> & { boardId: number | string | null };

/**
 * Number the board id before `blankHiddenBetaBoards` looks it up: its visible
 * set holds numbers, so a string id never matched and every reader, the board's
 * owner included, lost the board.
 */
export function featuredBetaRowsFromResult(result: unknown): FeaturedBetaRow[] {
  return rowsFromResult<RawFeaturedBetaRow>(result).map((row) => ({
    ...row,
    boardId: row.boardId == null ? null : Number(row.boardId),
  }));
}

export function mapBetaLinkRow(row: BetaLinkRow): BetaLinksGqlRow {
  return {
    climbUuid: row.climbUuid,
    link: row.link,
    foreignUsername: row.foreignUsername,
    angle: row.angle,
    thumbnail: normalizeBetaThumbnailUrl(row.thumbnail),
    isListed: row.isListed,
    createdAt: row.createdAt,
    tickUuid: row.betaLinkTickUuid ?? null,
    boardId: row.boardId ?? null,
  };
}

/**
 * The board a clip was filmed on is named only to people who may see that
 * board; the clip itself follows its author. One query for every clip given.
 */
export async function blankHiddenBetaBoards<T extends { boardId: number | null }>(
  rows: readonly T[],
  viewerUserId: string | null | undefined,
): Promise<T[]> {
  const visible = await visibleBoardIdentityIds(
    rows.map((row) => row.boardId),
    viewerUserId,
  );
  return rows.map((row) => (row.boardId == null || visible.has(row.boardId) ? row : { ...row, boardId: null }));
}

/**
 * Batch-fetch beta videos attached to the SESSION'S OWN ticks, for the
 * session-detail beta carousel.
 *
 * Runs ONE query against board_beta_links filtered by `tick_uuid IN (<the
 * session's tick uuids>)` — the direct beta↔tick link added in migration
 * `0128_direct_beta_tick_links.sql`. Because a beta link's `tick_uuid` resolves
 * to exactly one ascent (one user, one session), this returns ONLY the clips the
 * session's own climbers attached to their sends here — not every community clip
 * for the climbs. `board_beta_links_tick_uuid_unique` means at most one clip per
 * tick. Keeps the is_listed + KayaClimb gates, and `betaPrivacyCondition` like
 * every other list of beta: a session page the viewer may open doesn't open the
 * clips of a climb they may not see. A public video does not give access
 * to a restricted log.
 *
 * Returns a Map keyed by `tickUuid`, so each tick reads an O(1) entry. The
 * carousel attributes each clip to the participant who logged that tick.
 *
 * Community beta (every shareable clip for a climb, regardless of who posted it)
 * is intentionally NOT surfaced here — it lives on the climb's play-drawer beta
 * list, where "all the beta for this climb" is the correct scope.
 */
export async function fetchBetaLinksByTick(
  tickUuids: string[],
  viewerUserId: string | null | undefined,
): Promise<Map<string, BetaLinksGqlRow[]>> {
  const map = new Map<string, BetaLinksGqlRow[]>();
  if (tickUuids.length === 0) {
    return map;
  }

  // An audience change must take effect before a replica catches up.
  const betaRows = await db
    .select({
      climbUuid: dbSchema.boardBetaLinks.climbUuid,
      link: dbSchema.boardBetaLinks.link,
      foreignUsername: dbSchema.boardBetaLinks.foreignUsername,
      angle: dbSchema.boardBetaLinks.angle,
      thumbnail: dbSchema.boardBetaLinks.thumbnail,
      isListed: dbSchema.boardBetaLinks.isListed,
      createdAt: dbSchema.boardBetaLinks.createdAt,
      betaLinkTickUuid: dbSchema.boardBetaLinks.tickUuid,
      boardId: dbSchema.boardBetaLinks.boardId,
    })
    .from(dbSchema.boardBetaLinks)
    .where(
      and(
        inArray(dbSchema.boardBetaLinks.tickUuid, tickUuids),
        eq(dbSchema.boardBetaLinks.isListed, true),
        // Match the featured-beta KayaClimb exclusion: drop links pointing at
        // kayaclimb.com (and any subdomain), which aren't shareable video beta.
        sql`${dbSchema.boardBetaLinks.link} !~* '^https?://([a-z0-9-]+\\.)*kayaclimb\\.com/'`,
        betaPrivacyCondition(viewerUserId),
        betaLogReadable(viewerUserId),
      ),
    )
    .orderBy(desc(dbSchema.boardBetaLinks.createdAt));

  for (const row of await blankHiddenBetaBoards(betaRows, viewerUserId)) {
    const tickUuid = row.betaLinkTickUuid;
    if (!tickUuid) {
      continue;
    }
    const existing = map.get(tickUuid);
    const mapped = mapBetaLinkRow(row);
    if (existing) {
      existing.push(mapped);
    } else {
      map.set(tickUuid, [mapped]);
    }
  }
  return map;
}

/**
 * The clips that can stand for a tick `t`, as `bl`. A clip this viewer shouldn't
 * see never competes, so the next one stands in for it.
 *
 * Check the video and the log independently, including a guessed match. The
 * viewer must also be allowed to identify the log's author on this wall.
 */
export function betaCandidateJoinSql(viewerUserId: string | null | undefined) {
  return sql`
    LEFT JOIN board_climb_aliases bca_video
      ON bca_video.board_type = t.board_type
      AND bca_video.alias_uuid = t.climb_uuid
    INNER JOIN board_beta_links bl
      ON bl.board_type = t.board_type
      AND bl.climb_uuid = COALESCE(bca_video.canonical_uuid, t.climb_uuid)
      AND (
        bl.tick_uuid = t.uuid
        OR (
          bl.tick_uuid IS NULL
          AND bl.board_id IS NULL
          AND bl.created_by_user_id = t.user_id
          AND (bl.angle IS NULL OR bl.angle = t.angle)
        )
      )
      AND bl.is_listed IS TRUE
      AND bl.link !~* '^https?://([a-z0-9-]+\\.)*kayaclimb\\.com/'
      AND ${betaPrivacyCondition(viewerUserId, alias(dbSchema.boardBetaLinks, 'bl'))}
      AND ${tickPrivacyCondition(viewerUserId, alias(dbSchema.boardseshTicks, 't'))}
      AND ${videoLogAttributionCondition(viewerUserId, alias(dbSchema.boardseshTicks, 't'))}
  `;
}

export function betaCandidateRankSql(partitionExpression: SQL) {
  // The clip attached to the tick first. A guessed clip (no tick) compares as
  // NULL, and PostgreSQL sorts NULL first under DESC, so it must read as false.
  return sql`
    ROW_NUMBER() OVER (
      PARTITION BY ${partitionExpression}
      ORDER BY
        COALESCE(bl.tick_uuid = t.uuid, false) DESC,
        COALESCE(t.difficulty, ROUND(bcs_beta.display_difficulty)::int, -1) DESC,
        t.climbed_at DESC,
        t.id DESC,
        bl.created_at DESC NULLS LAST
    ) AS rank
  `;
}
