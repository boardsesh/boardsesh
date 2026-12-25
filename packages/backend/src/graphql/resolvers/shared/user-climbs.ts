import { and, count, eq, or, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import type { ConnectionContext, Climb, BoardName } from '@boardsesh/shared-schema';
import { resolveRenderBoard } from '@boardsesh/board-config';
import { executeRows } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import {
  createPlaylistClimbFilters,
  getClimbStars,
  getGradeLabel,
  sprayClimbVisibilityCondition,
  toConfidenceTier,
  type PlaylistActiveBoard,
  type SerialPlanDb,
} from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { isBlockedBetween } from '../../../services/block-checks';
import { canViewUserActivity } from '../../../services/privacy';
import { fetchOwnerBoards } from './render-board';

const DEFAULT_ANGLE = 40;

/** Which of a user's climbs a list holds (`UserClimbVisibility`). A third, feedback state may join later. */
export type UserClimbVisibility = 'PUBLISHED' | 'DRAFT';

export type UserClimbMapping = { boardType: string; boardUsername: string };

/** Load once so ownership stays an indexable user-id OR setter-name predicate. */
export async function readUserClimbMappings(userId: string, executor: SerialPlanDb = db): Promise<UserClimbMapping[]> {
  const mappings = await executor
    .select({
      boardType: dbSchema.userBoardMappings.boardType,
      boardUsername: dbSchema.userBoardMappings.boardUsername,
    })
    .from(dbSchema.userBoardMappings)
    .where(eq(dbSchema.userBoardMappings.userId, userId));
  return mappings.filter(
    (mapping): mapping is UserClimbMapping => mapping.boardUsername !== null && mapping.boardUsername.length > 0,
  );
}

/**
 * The owner's drafts on every board: the count behind "My drafts (3)" and
 * "8 climbs · 3 drafts". One indexed count with the drafts list's own
 * predicate, so the number always matches the Drafts list. Owner-only by
 * construction: the caller passes the signed-in user's id.
 */
export async function countOwnDraftClimbs(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(dbSchema.boardClimbs)
    .where(
      userClimbsWhereCondition({
        userId,
        viewerUserId: userId,
        isSelf: true,
        linkedMappings: [],
        visibility: 'DRAFT',
      }),
    );
  return Number(row?.count ?? 0);
}

/**
 * Membership shared by profile climbs, the generated list and its card count.
 *
 * `visibility: 'DRAFT'` swaps the published climbs for the owner's drafts.
 * It is honoured only when the viewer is the owner (`isSelf`); for anyone else
 * it matches nothing, so a draft never reaches another climber, a public
 * profile or a signed-out caller. A draft has one owner, the Boardsesh `user_id` on the row, so
 * linked manufacturer logins are not consulted for drafts: the same rule the
 * Climbs list's own-drafts filter uses (`create-climb-filters.ts`).
 */
export function userClimbsWhereCondition({
  userId,
  viewerUserId,
  isSelf,
  linkedMappings,
  boardName,
  visibility = 'PUBLISHED',
}: {
  userId: string;
  viewerUserId: string | null | undefined;
  isSelf: boolean;
  linkedMappings: readonly UserClimbMapping[];
  boardName?: string;
  visibility?: UserClimbVisibility;
}) {
  const climbs = dbSchema.boardClimbs;
  if (visibility === 'DRAFT') {
    if (!isSelf) {
      return sql`false`;
    }
    return and(
      eq(climbs.userId, userId),
      eq(climbs.isDraft, true),
      boardName ? eq(climbs.boardType, boardName) : undefined,
      sprayClimbVisibilityCondition({ boardType: climbs.boardType, layoutId: climbs.layoutId }, viewerUserId),
    );
  }
  return and(
    or(
      eq(climbs.userId, userId),
      ...linkedMappings.map(({ boardType, boardUsername }) =>
        and(eq(climbs.boardType, boardType), eq(climbs.setterUsername, boardUsername)),
      ),
    ),
    eq(climbs.isDraft, false),
    isSelf ? undefined : eq(climbs.isListed, true),
    isSelf ? undefined : eq(climbs.isHidden, false),
    boardName ? eq(climbs.boardType, boardName) : undefined,
    sprayClimbVisibilityCondition({ boardType: climbs.boardType, layoutId: climbs.layoutId }, viewerUserId),
  );
}

/**
 * Published climbs set directly or under the owner's linked board logins, or,
 * with `visibility: 'DRAFT'`, the owner's own drafts, last edited first (empty
 * for every other viewer). Empty across a block.
 */
export async function fetchUserClimbs(
  {
    userId,
    sortBy = 'newest',
    limit = 20,
    offset = 0,
    boardName,
    activeBoard,
    visibility = 'PUBLISHED',
  }: {
    userId: string;
    sortBy?: string;
    limit?: number;
    offset?: number;
    boardName?: string;
    activeBoard?: PlaylistActiveBoard | null;
    visibility?: UserClimbVisibility;
  },
  ctx: ConnectionContext,
): Promise<{ climbs: Climb[]; totalCount: number; hasMore: boolean }> {
  const viewerUserId = ctx.isAuthenticated ? ctx.userId : null;
  const isSelf = !!viewerUserId && viewerUserId === userId;
  const draftsOnly = visibility === 'DRAFT';
  // Drafts are owner-only: answer everyone else without touching the table. The
  // climbs themselves stay public across a block, but this list is asked for by
  // account, and the account on the other side is not there.
  if ((draftsOnly && !isSelf) || (await isBlockedBetween(viewerUserId, userId))) {
    return { climbs: [], totalCount: 0, hasMore: false };
  }
  const includeLinkedLogins = !draftsOnly && (isSelf || (await canViewUserActivity(viewerUserId, userId)));
  const linkedMappings = includeLinkedLogins ? await readUserClimbMappings(userId) : [];
  const tables = { climbs: dbSchema.boardClimbs };
  const boardFilters = activeBoard
    ? createPlaylistClimbFilters(activeBoard, { onlyActiveBoard: true }, viewerUserId ?? undefined)
    : null;
  const whereCondition = and(
    userClimbsWhereCondition({ userId, viewerUserId, isSelf, linkedMappings, boardName, visibility }),
    ...(boardFilters?.allRows ?? []),
    ...(boardFilters?.activeBoardOnly ?? []),
  );

  // 3. Get total count
  const [countResult] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tables.climbs)
    .where(whereCondition);

  const totalCount = Number(countResult?.count ?? 0);

  // 4. Get climbs with stats at the most popular angle, but only compute stats for owned climbs.
  // Build the owned CTE with the same table predicates as the count. This
  // also applies active-board geometry before either pagination query.
  const ownedClimbsQuery = new QueryBuilder()
    .select({
      uuid: tables.climbs.uuid,
      layoutId: tables.climbs.layoutId,
      boardType: tables.climbs.boardType,
      setterUsername: tables.climbs.setterUsername,
      name: tables.climbs.name,
      description: tables.climbs.description,
      frames: tables.climbs.frames,
      framesCount: tables.climbs.framesCount,
      framesPace: tables.climbs.framesPace,
      controllerRouteUuid: tables.climbs.controllerRouteUuid,
      compatibleSizeIds: tables.climbs.compatibleSizeIds,
      missingHoldCount: tables.climbs.missingHoldCount,
      revisionNumber: tables.climbs.revisionNumber,
      holdsRevisionNumber: tables.climbs.holdsRevisionNumber,
      characteristics: tables.climbs.characteristics,
      requiredSetIds: tables.climbs.requiredSetIds,
      isHidden: tables.climbs.isHidden,
      angle: tables.climbs.angle,
      createdAt: tables.climbs.createdAt,
      updatedAt: tables.climbs.updatedAt,
    })
    .from(tables.climbs)
    .where(whereCondition)
    .getSQL();

  // A draft has no stats, so popularity cannot order it: the draft edited
  // last comes first, which is the one a setter most likely wants back.
  const climbOrder = () => {
    if (draftsOnly) {
      return sql`owned_climbs.updated_at DESC`;
    }
    if (sortBy === 'popular') {
      return sql`COALESCE(best.ascensionist_count, 0) DESC`;
    }
    return sql`owned_climbs.created_at DESC NULLS LAST`;
  };
  const orderSql = climbOrder();

  type RawRow = {
    uuid: string;
    layout_id: number | null;
    board_type: string;
    setter_username: string | null;
    name: string | null;
    description: string | null;
    frames: string | null;
    frames_count: number | null;
    frames_pace: number | null;
    controller_route_uuid: string | null;
    compatible_size_ids: number[] | null;
    missing_hold_count: number | null;
    revision_number: number | null;
    holds_revision_number: number | null;
    characteristics: string[] | null;
    required_set_ids: number[] | null;
    is_hidden: boolean | null;
    climb_angle: number | null;
    updated_at: Date | string | null;
    stats_angle: number | null;
    ascensionist_count: number | null;
    difficulty_id: number | null;
    quality_average: number | null;
    difficulty_error: number | null;
    benchmark_difficulty: number | null;
    boardsesh_difficulty: number | null;
    boardsesh_confidence: string | null;
  };

  const rawRows = await executeRows<RawRow>(
    db,
    sql`
      WITH owned_climbs AS (${ownedClimbsQuery}),
      best_angle AS (
        SELECT DISTINCT ON (stats.board_type, stats.climb_uuid)
          stats.board_type,
          stats.climb_uuid,
          stats.angle,
          stats.ascensionist_count,
          stats.display_difficulty,
          stats.quality_average,
          stats.difficulty_average,
          stats.benchmark_difficulty
        FROM board_climb_stats stats
        INNER JOIN owned_climbs
          ON owned_climbs.board_type = stats.board_type
         AND owned_climbs.uuid = stats.climb_uuid
        ORDER BY stats.board_type, stats.climb_uuid, stats.ascensionist_count DESC NULLS LAST, stats.angle ASC
      )
      SELECT
        owned_climbs.uuid,
        owned_climbs.layout_id,
        owned_climbs.board_type,
        owned_climbs.setter_username,
        owned_climbs.name,
        owned_climbs.description,
        owned_climbs.frames,
        owned_climbs.frames_count,
        owned_climbs.frames_pace,
        owned_climbs.controller_route_uuid,
        owned_climbs.compatible_size_ids,
        owned_climbs.missing_hold_count,
        owned_climbs.revision_number,
        owned_climbs.holds_revision_number,
        owned_climbs.characteristics,
        owned_climbs.required_set_ids,
        owned_climbs.is_hidden,
        owned_climbs.angle AS climb_angle,
        owned_climbs.updated_at,
        best.angle AS stats_angle,
        best.ascensionist_count,
        ROUND(best.display_difficulty::numeric, 0)::int AS difficulty_id,
        ROUND(best.quality_average::numeric, 2) AS quality_average,
        ROUND(best.difficulty_average::numeric - best.display_difficulty::numeric, 2) AS difficulty_error,
        best.benchmark_difficulty,
        COALESCE(grades.universal_grade, grades.local_grade) AS boardsesh_difficulty,
        grades.confidence AS boardsesh_confidence
      FROM owned_climbs
      LEFT JOIN best_angle best
        ON best.board_type = owned_climbs.board_type
       AND best.climb_uuid = owned_climbs.uuid
      LEFT JOIN board_climb_grades grades
        ON grades.board_type = owned_climbs.board_type
       AND grades.climb_uuid = owned_climbs.uuid
       AND grades.angle = best.angle
      ORDER BY ${orderSql}, owned_climbs.board_type DESC, owned_climbs.uuid DESC
      LIMIT ${limit + 1}
      OFFSET ${offset}
    `,
  );

  const hasMore = rawRows.length > limit;
  const trimmedResults = hasMore ? rawRows.slice(0, limit) : rawRows;

  // Draw a setter's climbs on their own wall rather than on the biggest size
  // the layout comes in — the profile Climbs tab has no board in its route.
  const ownerBoards = (await fetchOwnerBoards([userId])).get(userId) ?? [];

  const climbs: Climb[] = trimmedResults.map((result) => {
    const boardName = (result.board_type || 'kilter') as BoardName;
    return {
      uuid: result.uuid,
      layoutId: result.layout_id,
      setter_username: result.setter_username || '',
      name: result.name || '',
      description: result.description || '',
      frames: result.frames || '',
      framesCount: result.frames_count ?? null,
      framesPace: result.frames_pace ?? null,
      controllerRouteUuid: result.controller_route_uuid ?? null,
      compatibleSizeIds: result.compatible_size_ids ?? null,
      requiredSetIds: result.required_set_ids ?? null,
      missingHoldCount: result.missing_hold_count ?? null,
      revisionNumber: result.revision_number ?? null,
      holdsRevisionNumber: result.holds_revision_number ?? null,
      characteristics: result.characteristics ?? null,
      is_hidden: result.is_hidden ?? false,
      // The drafts list is the owner's alone: it says what each row is, whose
      // it is (the climb menu offers Delete on an own draft) and when it was
      // last touched.
      ...(draftsOnly
        ? { is_draft: true, userId, updated_at: result.updated_at ? new Date(result.updated_at).toISOString() : null }
        : {}),
      // A draft has no stats; show it at the angle it was saved at.
      angle: result.stats_angle ?? (draftsOnly ? result.climb_angle : null) ?? DEFAULT_ANGLE,
      statsAngle: result.stats_angle ?? null,
      ascensionist_count: Number(result.ascensionist_count || 0),
      difficulty: getGradeLabel(result.difficulty_id, boardName),
      quality_average: result.quality_average?.toString() || '0',
      stars: getClimbStars(result.quality_average),
      difficulty_error: result.difficulty_error?.toString() || '0',
      benchmark_difficulty:
        result.benchmark_difficulty && result.benchmark_difficulty > 0 ? result.benchmark_difficulty.toString() : null,
      boardType: boardName,
      boardseshDifficulty: result.boardsesh_difficulty == null ? null : Number(result.boardsesh_difficulty),
      boardseshConfidence: toConfidenceTier(result.boardsesh_confidence),
      renderBoard: resolveRenderBoard({
        boardType: boardName,
        climbLayoutId: result.layout_id,
        compatibleSizeIds: result.compatible_size_ids,
        requiredSetIds: result.required_set_ids,
        ownerBoards,
      }),
    };
  });

  return { climbs, totalCount, hasMore };
}
