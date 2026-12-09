import {
  commentPrivacyCondition,
  listedSessionCondition,
  sessionTickVisibleCondition,
  tickPrivacyCondition,
} from '../shared/activity-privacy';
import { alias } from 'drizzle-orm/pg-core';
import {
  anonymousOnBoardUserIdsByBoard,
  canAccessResource,
  canViewActivityIdentity,
  visibleActivityUserIdsByBoard,
  visibleBoardIdentityIds,
} from '../../../services/privacy';
import { eq, and, desc, sql, count as drizzleCount, isNull, inArray, notExists, type SQL } from 'drizzle-orm';
import { db, dbRead } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { sessionCoMemberTickCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { sprayTickClimbExistsCondition, sprayTickVisibleSql } from '../shared/spray-tick-visibility';
import { getGradeLabel, toConfidenceTier, withSerialPlan } from '@boardsesh/db/queries';
import { rowsFromResult } from '@boardsesh/db/client';
import { requireAuthenticated, validateInput, resolveClimbNoMatch } from '../shared/helpers';
import { fetchOwnerBoards, toTickBoardCandidate } from '../shared/render-board';
import { resolveRenderBoard, type RenderBoardCandidate } from '@boardsesh/board-config';
import { boardseshDifficultyExpr, boardseshConfidenceExpr, boardseshGradeTickJoin } from '../shared/sql-expressions';
import { ActivityFeedInputSchema } from '../../../validation/schemas';
import { encodeOffsetCursor, decodeOffsetCursor } from '../../../utils/feed-cursor';
import type {
  SessionFeedItem,
  SessionFeedBetaHighlight,
  SessionDetail,
  SessionGradeDistributionItem,
  SessionFeedParticipant,
  SessionFeedTickHighlight,
  SessionDetailTick,
  BetaLinksGqlRow,
  ConnectionContext,
} from '@boardsesh/shared-schema';
import { logger } from '../../../utils/logger';
import { normalizeBetaThumbnailUrl } from '../../../lib/beta-link-thumbnails';
import { eligiblePartnerSessionCondition, recordedSessionDuration } from '../../../services/public-api/sessions';
import {
  canViewBoardTickOverride,
  sessionAnonymousUserIds,
  sessionParticipantId,
  sessionsCoMemberIds,
  sessionVisibleUserIds,
} from '../../../services/board-session-privacy';
import { buildGradeDistributionFromTicks, computeSessionAggregates } from './session-feed-utils';

type SessionFeedFilterOptions = {
  boardIdFilter: number | null;
  snapshotAt?: string;
  // Single-climber scope ("your sessions" surfaces): aggregates count only this
  // climber's ticks. null on social/following feeds (whole-session). participants[]
  // stays whole-session regardless; it is the leaderboard, not the viewer's stats.
  userIdFilter: string | null;
};

function tickSnapshotFilter(snapshotAt?: string): SQL {
  return snapshotAt ? sql`AND t.climbed_at <= ${snapshotAt}::timestamptz AT TIME ZONE 'UTC'` : sql``;
}

/**
 * Whether the viewer may open the session that tick `tickAlias` was logged in
 * as a session card: the session's own policy without the unlisted link, plus
 * its host and anyone who joined it (`listedSessionCondition`). A feed is a
 * listing, so an unlisted session's link alone never puts it there.
 */
function openableSessionSql(tickAlias: string, viewerUserId: string | null | undefined): SQL {
  const sessionId = sql`${sql.identifier(tickAlias)}.session_id`;
  return sql`(${sessionId} IS NOT NULL AND ${listedSessionCondition(sessionId, viewerUserId)})`;
}

/**
 * A tick that belongs on its climber's daily card: the viewer may read it (its
 * author decides), and no session card the viewer can open holds it. A tick in
 * a session the viewer cannot open still shows, without that session.
 */
function dailyCardTickSql(tickAlias: string, viewerUserId: string | null | undefined): SQL {
  return sql`(NOT ${openableSessionSql(tickAlias, viewerUserId)}
    AND ${tickPrivacyCondition(viewerUserId, alias(dbSchema.boardseshTicks, tickAlias))})`;
}

function tickScopeFilter(boardIdFilter: number | null, snapshotAt?: string): SQL {
  return sql`${boardIdFilter !== null ? sql`AND t.board_id = ${boardIdFilter}` : sql``} ${tickSnapshotFilter(snapshotAt)}`;
}

export type SessionFeedRow = {
  candidate_time?: string;
  session_id: string;
  session_type: string;
  session_first_tick: string | Date;
  session_last_tick: string | Date;
  tick_count: number;
  total_sends: number;
  total_flashes: number;
  total_attempts: number;
  vote_score: number;
  vote_up: number;
  vote_down: number;
  comment_count: number;
  daily_user_id: string | null;
  daily_date: string | null;
  daily_display_name: string | null;
  daily_avatar_url: string | null;
  daily_board_types: string[] | null;
  highlight_tick_uuid: string | null;
  /** False when the day's highlight tick is an attempt — nothing was sent. */
  highlight_is_send: boolean | null;
};

type DailyHighlightKey = {
  sessionId: string;
  userId: string;
  day: string;
};

type DailySessionId = {
  userId: string;
  day: string;
  boardId?: number;
};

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

type FeaturedBetaRow = BetaLinkRow & {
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
function featuredBetaRowsFromResult(result: unknown): FeaturedBetaRow[] {
  return rowsFromResult<RawFeaturedBetaRow>(result).map((row) => ({
    ...row,
    boardId: row.boardId == null ? null : Number(row.boardId),
  }));
}

function parseDailySessionId(sessionId: string): DailySessionId | null {
  const match = /^daily:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(sessionId);
  if (!match) {
    return null;
  }
  return { userId: match[1], day: match[2] };
}

async function resolveBoardDailySession(
  boardUuid: string,
  tickUuid: string,
  viewerUserId: string | null,
): Promise<DailySessionId | null> {
  if (!(await canAccessResource('board', boardUuid, viewerUserId))) {
    return null;
  }
  // The anchor is a readable log on this exact wall. Resolve its author and
  // date on the primary so a copied card cannot restore a moved or private log.
  const [anchor] = await db
    .select({
      userId: dbSchema.boardseshTicks.userId,
      day: sql<string>`${dbSchema.boardseshTicks.climbedAt}::date::text`,
      boardId: dbSchema.userBoards.id,
    })
    .from(dbSchema.boardseshTicks)
    .innerJoin(dbSchema.userBoards, eq(dbSchema.boardseshTicks.boardId, dbSchema.userBoards.id))
    .where(
      and(
        eq(dbSchema.boardseshTicks.uuid, tickUuid),
        eq(dbSchema.userBoards.uuid, boardUuid),
        dailyCardTickSql('boardsesh_ticks', viewerUserId),
      ),
    )
    .limit(1);
  return anchor ?? null;
}

export type SessionFeedPagination = {
  snapshotAt: string;
  before?: { occurredAt: string; id: string } | null;
  selectRows: (rows: SessionFeedRow[]) => SessionFeedRow[];
};

/**
 * Session-grouped activity feed (public, no auth required).
 * Groups ticks by explicitly-created board sessions, with optional daily
 * fallback highlights for readable logs outside the viewer's session cards.
 * Always chronological (newest first). Uses offset pagination.
 */
export async function getSessionFeed(
  input: Record<string, unknown> | undefined,
  ctx?: ConnectionContext,
  pagination?: SessionFeedPagination,
) {
  const validatedInput = validateInput(ActivityFeedInputSchema, input || {}, 'input');
  const limit = validatedInput.limit ?? 20;
  const userId = validatedInput.userId || null;
  const followingOnly = validatedInput.followingOnly === true;
  const includeDailyHighlights = validatedInput.includeDailyHighlights === true;
  const participantFilterEnabled = !!userId || followingOnly;

  if (followingOnly) {
    if (!ctx) {
      throw new Error('Authentication required to perform this operation');
    }
    requireAuthenticated(ctx);
  }
  const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
  if (userId && !(await canViewActivityIdentity(userId, viewerUserId))) {
    return { sessions: [], cursor: null, hasMore: false };
  }
  if (validatedInput.boardUuid && !(await canAccessResource('board', validatedInput.boardUuid, viewerUserId))) {
    return { sessions: [], cursor: null, hasMore: false };
  }

  const offset = !pagination && validatedInput.cursor ? (decodeOffsetCursor(validatedInput.cursor) ?? 0) : 0;

  // Board filter — scope to the EXACT board (user_boards.id), not the board
  // type + layout. A layout is shared by 1,000+ gyms, so the old type+layout
  // filter surfaced every gym on that layout. boardsesh_ticks.board_id points
  // at the specific board, and the (board_id, climbed_at) / (board_id, user_id)
  // indexes back the filter.
  let boardIdFilter: number | null = null;
  if (validatedInput.boardUuid) {
    const board = await dbRead
      .select({ id: dbSchema.userBoards.id })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.uuid, validatedInput.boardUuid))
      .limit(1)
      .then((rows) => rows[0]);

    if (board) {
      boardIdFilter = board.id;
    }
  }

  let sessionRows;
  try {
    const tickScope = tickScopeFilter(boardIdFilter, pagination?.snapshotAt);
    const readableTick = sql`AND ${tickPrivacyCondition(viewerUserId, alias(dbSchema.boardseshTicks, 't'))}`;
    // Session cards: sessions the viewer may open. A per-user feed counts only
    // that climber's readable logs; the social feeds keep whole-session totals.
    const sessionCardFilter = sql`
        AND ${openableSessionSql('t', viewerUserId)}
        ${userId ? readableTick : sql``}
        ${tickScope}
      `;
    // Per-user scope: a single userId ("your sessions") counts only that
    // climber's ticks per session. Empty on social/home/following feeds, which
    // keep whole-session aggregates. Mirrors boardIdFilter's null guard.
    const sessionUserFilter = userId !== null ? sql`AND t.user_id = ${userId}` : sql``;
    // Home's selected-board feed also needs logs outside listed sessions.
    // Keep the unscoped Everyone feed from aggregating daily logs globally.
    const shouldIncludeDailyHighlights = includeDailyHighlights && (participantFilterEnabled || boardIdFilter !== null);
    const resolveEligibleUsersCte = () => {
      if (userId) {
        return sql`eligible_users AS (SELECT ${userId}::text AS user_id),`;
      }
      if (followingOnly) {
        return sql`eligible_users AS (SELECT following_id AS user_id FROM user_follows WHERE follower_id = ${viewerUserId}),`;
      }
      return sql``;
    };
    const eligibleUsersCte = resolveEligibleUsersCte();
    const eligibleSessionsCte = participantFilterEnabled
      ? sql`
        eligible_sessions AS (
          SELECT DISTINCT t.session_id
          FROM boardsesh_ticks t
          INNER JOIN eligible_users eu ON eu.user_id = t.user_id
          WHERE t.session_id IS NOT NULL
            AND ${openableSessionSql('t', viewerUserId)}
            -- A card is eligible through a log the viewer may read.
            ${readableTick}
            ${tickScope}
        ),
        `
      : sql``;
    const dailyHighlightCtes = shouldIncludeDailyHighlights
      ? sql`
        daily_ticks AS (
          SELECT
            t.*,
            t.climbed_at::date AS day,
            COALESCE(t.difficulty, ROUND(bcs.display_difficulty)::int) AS effective_difficulty
          FROM boardsesh_ticks t
          ${participantFilterEnabled ? sql`INNER JOIN eligible_users eu ON eu.user_id = t.user_id` : sql``}
          LEFT JOIN board_climb_aliases bca_stats ON bca_stats.board_type = t.board_type AND bca_stats.alias_uuid = t.climb_uuid
          LEFT JOIN board_climb_stats bcs
            ON bcs.climb_uuid = COALESCE(bca_stats.canonical_uuid, t.climb_uuid)
            AND bcs.board_type = t.board_type
            AND bcs.angle = t.angle
          -- Logs outside any session the viewer can open, each one its author's
          -- to show: a log in somebody else's restricted session lands here too.
          WHERE ${dailyCardTickSql('t', viewerUserId)}
            ${tickScope}
        ),
        daily_base AS (
          SELECT
            user_id,
            day,
            MIN(climbed_at) AS session_first_tick,
            MAX(climbed_at) AS session_last_tick,
            COUNT(*)::int AS tick_count,
            COUNT(*) FILTER (WHERE status IN ('flash', 'send'))::int AS total_sends,
            COUNT(*) FILTER (WHERE status = 'flash')::int AS total_flashes,
            (
              COALESCE(SUM(GREATEST(attempt_count - 1, 0)) FILTER (WHERE status = 'send'), 0)
              + COALESCE(SUM(attempt_count) FILTER (WHERE status = 'attempt'), 0)
            )::int AS total_attempts,
            ARRAY_AGG(DISTINCT board_type) AS board_types
          FROM daily_ticks
          GROUP BY user_id, day
        ),
        daily_hardest AS (
          SELECT *
          FROM (
            SELECT
              dt.*,
              ROW_NUMBER() OVER (
                PARTITION BY dt.user_id, dt.day
                ORDER BY
                  -- Sends first, so a day that has any keeps the highlight it always
                  -- had. Attempts are ranked too, rather than filtered out, so a day
                  -- spent projecting still produces a row: the INNER JOIN below used to
                  -- drop it entirely and the climber saw "No sessions yet" despite
                  -- having logged climbs (~1,343 days across 385 climbers).
                  (dt.status IN ('flash', 'send')) DESC,
                  COALESCE(dt.effective_difficulty, -1) DESC, dt.climbed_at DESC, dt.id DESC
              ) AS rank
            FROM daily_ticks dt
            -- The wall rule goes HERE, where the highlight is chosen: a log on a
            -- spray climb the viewer cannot see is never the highlight, and the
            -- next one is picked instead. The card anchors its votes and comments
            -- on this tick's uuid, so the uuid itself must be one they may see. A
            -- day of nothing else produces no card (the INNER JOIN below).
            WHERE ${sprayTickVisibleSql('dt', viewerUserId)}
          ) ranked
          WHERE rank = 1
        ),
        daily_scored AS (
          SELECT
            ('daily:' || db.user_id || ':' || db.day::text) AS session_id,
            'daily_highlight'::text AS session_type,
            db.session_first_tick,
            db.session_last_tick,
            db.tick_count,
            db.total_sends,
            db.total_flashes,
            db.total_attempts,
            COALESCE(vc.score, 0) AS vote_score,
            COALESCE(vc.upvotes, 0) AS vote_up,
            COALESCE(vc.downvotes, 0) AS vote_down,
            COALESCE(cc.comment_count, 0) AS comment_count,
            db.user_id AS daily_user_id,
            db.day::text AS daily_date,
            COALESCE(up.display_name, u.name) AS daily_display_name,
            COALESCE(up.avatar_url, u.image) AS daily_avatar_url,
            db.board_types AS daily_board_types,
            dh.uuid AS highlight_tick_uuid,
            (dh.status IN ('flash', 'send')) AS highlight_is_send
          FROM daily_base db
          INNER JOIN daily_hardest dh ON dh.user_id = db.user_id AND dh.day = db.day
          LEFT JOIN users u ON u.id = db.user_id
          LEFT JOIN user_profiles up ON up.user_id = db.user_id
          LEFT JOIN vote_counts vc
            ON vc.entity_type = 'tick' AND vc.entity_id = dh.uuid
          LEFT JOIN (
            SELECT entity_id, COUNT(*) AS comment_count
            FROM comments
            WHERE entity_type = 'tick' AND deleted_at IS NULL AND ${commentPrivacyCondition(ctx?.userId)}
            GROUP BY entity_id
          ) cc ON cc.entity_id = dh.uuid
        ),
        `
      : sql``;
    const combinedCte = shouldIncludeDailyHighlights
      ? sql`
        combined AS (
          SELECT
            session_id,
            session_type,
            session_first_tick,
            session_last_tick,
            tick_count,
            total_sends,
            total_flashes,
            total_attempts,
            vote_score,
            vote_up,
            vote_down,
            comment_count,
            NULL::text AS daily_user_id,
            NULL::text AS daily_date,
            NULL::text AS daily_display_name,
            NULL::text AS daily_avatar_url,
            NULL::text[] AS daily_board_types,
            NULL::text AS highlight_tick_uuid,
            NULL::boolean AS highlight_is_send
          FROM scored
          UNION ALL
          SELECT
            session_id,
            session_type,
            session_first_tick,
            session_last_tick,
            tick_count,
            total_sends,
            total_flashes,
            total_attempts,
            vote_score,
            vote_up,
            vote_down,
            comment_count,
            daily_user_id,
            daily_date,
            daily_display_name,
            daily_avatar_url,
            daily_board_types,
            highlight_tick_uuid,
            highlight_is_send
          FROM daily_scored
        )
        `
      : sql`
        combined AS (
          SELECT
            session_id,
            session_type,
            session_first_tick,
            session_last_tick,
            tick_count,
            total_sends,
            total_flashes,
            total_attempts,
            vote_score,
            vote_up,
            vote_down,
            comment_count,
            NULL::text AS daily_user_id,
            NULL::text AS daily_date,
            NULL::text AS daily_display_name,
            NULL::text AS daily_avatar_url,
            NULL::text[] AS daily_board_types,
            NULL::text AS highlight_tick_uuid,
            NULL::boolean AS highlight_is_send
          FROM scored
        )
        `;

    // session_base hash-aggregates the ENTIRE boardsesh_ticks table by
    // session_id whenever no user/board filter is set — i.e. the public home
    // feed — and with daily highlights adds a second pass plus a window
    // function. That is exactly the parallel-hash shape that exhausts /dev/shm,
    // on an unauthenticated endpoint with no rate limit (#4105).
    sessionRows = await withSerialPlan(dbRead, (tx) =>
      tx.execute(sql`
        WITH
        ${eligibleUsersCte}
        ${eligibleSessionsCte}
        session_base AS (
          SELECT
            t.session_id AS session_id,
            'party'::text AS session_type,
            MIN(t.climbed_at) AS session_first_tick,
            MAX(t.climbed_at) AS session_last_tick,
            COUNT(*)::int AS tick_count,
            COUNT(*) FILTER (WHERE t.status IN ('flash', 'send'))::int AS total_sends,
            COUNT(*) FILTER (WHERE t.status = 'flash')::int AS total_flashes,
            (
              COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
              + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0)
            )::int AS total_attempts
          FROM boardsesh_ticks t
          ${participantFilterEnabled ? sql`INNER JOIN eligible_sessions es ON es.session_id = t.session_id` : sql``}
          WHERE t.session_id IS NOT NULL
            ${sessionCardFilter}
            ${sessionUserFilter}
          GROUP BY t.session_id
        ),
        scored AS (
          SELECT
            sb.*,
            COALESCE(vc.score, 0) AS vote_score,
            COALESCE(vc.upvotes, 0) AS vote_up,
            COALESCE(vc.downvotes, 0) AS vote_down,
            COALESCE(cc.comment_count, 0) AS comment_count
          FROM session_base sb
          LEFT JOIN vote_counts vc
            ON vc.entity_type = 'session' AND vc.entity_id = sb.session_id
          LEFT JOIN (
            SELECT entity_id, COUNT(*) AS comment_count
            FROM comments
            WHERE entity_type = 'session' AND deleted_at IS NULL AND ${commentPrivacyCondition(ctx?.userId)}
            GROUP BY entity_id
          ) cc ON cc.entity_id = sb.session_id
        ),
        ${dailyHighlightCtes}
        ${combinedCte}
        SELECT * ${pagination ? sql`, to_char(session_last_tick, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS candidate_time` : sql``}
        FROM combined
        ${pagination?.before ? sql`WHERE (session_last_tick, ('session:' || session_id) COLLATE "C") < (${pagination.before.occurredAt}::timestamptz AT TIME ZONE 'UTC', ${pagination.before.id} COLLATE "C")` : sql``}
        ORDER BY session_last_tick DESC, session_id COLLATE "C" DESC
        OFFSET ${offset}
        LIMIT ${limit + 1}
      `),
    );
  } catch (err) {
    logger.error('[sessionGroupedFeed] SQL error:', err);
    throw err;
  }

  const rows = rowsFromResult<SessionFeedRow>(sessionRows);

  const hasMore = rows.length > limit;
  const resolveResultRows = () => {
    if (pagination) {
      return pagination.selectRows(rows);
    }
    if (hasMore) {
      return rows.slice(0, limit);
    }
    return rows;
  };
  const resultRows = resolveResultRows();

  // Batch enrichment keeps session cards to a fixed number of follow-up
  // queries instead of scanning ticks once per feed row.
  const sessionIds = resultRows.filter((r) => r.session_type === 'party').map((r) => r.session_id);
  const dailyHighlightKeys: DailyHighlightKey[] = resultRows
    .filter(
      (row): row is SessionFeedRow & { daily_user_id: string; daily_date: string } =>
        row.session_type === 'daily_highlight' && !!row.daily_user_id && !!row.daily_date,
    )
    .map((row) => ({ sessionId: row.session_id, userId: row.daily_user_id, day: row.daily_date }));
  const dailyHighlightTickUuids = resultRows
    .filter((row) => row.session_type === 'daily_highlight' && !!row.highlight_tick_uuid)
    .map((row) => row.highlight_tick_uuid as string);
  const filterOptions: SessionFeedFilterOptions = {
    boardIdFilter,
    userIdFilter: userId,
    snapshotAt: pagination?.snapshotAt,
  };

  const [
    participantMap,
    dailyParticipantMap,
    gradeDistMap,
    dailyGradeDistMap,
    metaMap,
    boardTypesMap,
    { highlights: hardestSendMap, coMemberVisible: hardestSendCoMemberSessions },
    dailyHardestSendMap,
    featuredBetaMap,
  ] = await Promise.all([
    fetchParticipantsBatch(sessionIds, filterOptions, viewerUserId),
    fetchDailyParticipantsBatch(dailyHighlightKeys, filterOptions, viewerUserId),
    fetchGradeDistributionBatch(sessionIds, filterOptions),
    fetchDailyGradeDistributionBatch(dailyHighlightKeys, filterOptions, viewerUserId),
    fetchSessionMetaBatch(sessionIds),
    fetchBoardTypesBatch(sessionIds, filterOptions),
    fetchHardestSendsBatch(sessionIds, filterOptions, viewerUserId),
    fetchTickHighlightsByUuid(dailyHighlightTickUuids, viewerUserId, pagination?.snapshotAt),
    fetchFeaturedBetaBatch(sessionIds, dailyHighlightKeys, filterOptions, viewerUserId),
  ]);

  // A board's own feed (Home's gym mode) is board-facing: a climber who stays
  // anonymous on boards they don't own is unnamed on its cards when this board
  // is not theirs, as on its wall feed. Their cards and totals stay. The crew
  // and per-climber feeds follow the account alone. One query for the page.
  const boardFacingRows =
    boardIdFilter !== null && !participantFilterEnabled
      ? resultRows.map((row) => ({
          userIds: [
            metaMap.get(row.session_id)?.ownerUserId,
            row.daily_user_id,
            ...(dailyParticipantMap.get(row.session_id) ?? []).map((participant) => participant.userId),
            dailyHardestSendMap.get(row.highlight_tick_uuid ?? '')?.userId,
            ...(participantMap.get(row.session_id) ?? []).map((participant) => participant.userId),
            hardestSendMap.get(row.session_id)?.userId,
            featuredBetaMap.get(row.session_id)?.tick.userId,
          ],
          // A party card is judged as that live session; a daily card's
          // synthetic id names no session, and its logs are the climber's own
          // on this board.
          onBoard: { boardId: boardIdFilter, sessionId: row.session_type === 'party' ? row.session_id : undefined },
        }))
      : [];
  // A fellow member of a card's session sees everyone in it by name (#6582),
  // on every feed, gym mode included. One statement for the page; daily cards
  // name no session.
  const coMemberRows = resultRows.map((row) => ({
    sessionId: row.session_id,
    userIds:
      row.session_type === 'party'
        ? [
            metaMap.get(row.session_id)?.ownerUserId,
            ...(participantMap.get(row.session_id) ?? []).map((participant) => participant.userId),
            hardestSendMap.get(row.session_id)?.userId,
            featuredBetaMap.get(row.session_id)?.tick.userId,
          ]
        : [],
  }));
  const [anonymousOnBoardRows, visibleOnBoardRows, coMemberIdRows] = await Promise.all([
    anonymousOnBoardUserIdsByBoard(boardFacingRows, viewerUserId),
    visibleActivityUserIdsByBoard(boardFacingRows, viewerUserId),
    sessionsCoMemberIds(coMemberRows, viewerUserId),
  ]);

  const sessions: SessionFeedItem[] = await Promise.all(
    resultRows.map(async (row, rowIndex) => {
      const coMember = (userId: string | null | undefined) => !!userId && coMemberIdRows[rowIndex].has(userId);
      const namedOnBoard = (userId: string | null | undefined) =>
        !!userId && (!anonymousOnBoardRows[rowIndex]?.has(userId) || coMember(userId));
      const boardMemberNames = (userId: string | null | undefined) =>
        !!userId && !!visibleOnBoardRows[rowIndex]?.has(userId);
      const memberNames = (userId: string | null | undefined) => boardMemberNames(userId) || coMember(userId);
      const isDailyHighlight = row.session_type === 'daily_highlight';
      const participants = isDailyHighlight
        ? (dailyParticipantMap.get(row.session_id) ?? [])
        : (participantMap.get(row.session_id) ?? []);
      const gradeDistribution = isDailyHighlight
        ? (dailyGradeDistMap.get(row.session_id) ?? [])
        : (gradeDistMap.get(row.session_id) ?? []);
      const sessionMeta = metaMap.get(row.session_id) ?? null;
      const boardTypes = isDailyHighlight ? (row.daily_board_types ?? []) : (boardTypesMap.get(row.session_id) ?? []);
      const resolveHardestSend = () => {
        if (isDailyHighlight) {
          if (row.highlight_is_send) {
            return dailyHardestSendMap.get(row.highlight_tick_uuid ?? '') ?? null;
          }
          return null;
        }
        return hardestSendMap.get(row.session_id) ?? null;
      };
      const hardestSend = resolveHardestSend();
      const featuredBeta = featuredBetaMap.get(row.session_id) ?? null;
      // Board members may see an actor's default identity, while notes and
      // clips still follow that tick's ordinary author/item permissions.
      const hardestTickReadable =
        !!hardestSend &&
        (await canViewActivityIdentity(hardestSend.userId, viewerUserId, {
          entityType: 'tick',
          entityId: hardestSend.uuid,
        }));
      const hardestMemberIdentity =
        !!hardestSend &&
        boardMemberNames(hardestSend.userId) &&
        (await canViewBoardTickOverride(hardestSend.userId, hardestSend.uuid, viewerUserId));
      // A fellow member's send from their time in the session, without its note
      // unless the viewer may read that too. The flag comes with the replica's
      // ranking and only places the tick in the session's time and boards; the
      // membership itself is the primary's answer (`coMember`).
      const hardestCoMemberSend =
        !isDailyHighlight && hardestSendCoMemberSessions.has(row.session_id) && coMember(hardestSend?.userId);
      const featuredTickReadable =
        !!featuredBeta &&
        (await canViewActivityIdentity(featuredBeta.tick.userId, viewerUserId, {
          entityType: 'tick',
          entityId: featuredBeta.tick.uuid,
        }));

      const firstTime = new Date(row.session_first_tick).getTime();
      const lastTime = new Date(row.session_last_tick).getTime();
      const durationMinutes = Math.round((lastTime - firstTime) / 60000) || null;

      const resolveHardestSend2 = () => {
        if (
          hardestSend &&
          namedOnBoard(hardestSend.userId) &&
          (hardestMemberIdentity || hardestTickReadable || hardestCoMemberSend)
        ) {
          if (hardestTickReadable) {
            return hardestSend;
          }
          return {
            ...hardestSend,
            comment: null,
          };
        }
        return null;
      };
      const candidateOwnerUserId = isDailyHighlight ? row.daily_user_id : sessionMeta?.ownerUserId;
      let visibleOwnerUserId: string | null = null;
      if (
        candidateOwnerUserId &&
        namedOnBoard(candidateOwnerUserId) &&
        (memberNames(candidateOwnerUserId) || (await canViewActivityIdentity(candidateOwnerUserId, viewerUserId)))
      ) {
        visibleOwnerUserId = candidateOwnerUserId;
      }
      return {
        sessionId:
          isDailyHighlight && boardIdFilter !== null && !participantFilterEnabled
            ? `daily:board:${validatedInput.boardUuid}:${row.highlight_tick_uuid}`
            : row.session_id,
        sessionType: isDailyHighlight ? 'daily_highlight' : 'party',
        sessionName: isDailyHighlight ? null : sessionMeta?.name || null,
        ownerUserId: visibleOwnerUserId,
        participants: (
          await Promise.all(
            participants.map(async (participant) =>
              namedOnBoard(participant.userId) &&
              (memberNames(participant.userId) || (await canViewActivityIdentity(participant.userId, viewerUserId)))
                ? participant
                : null,
            ),
          )
        ).filter((participant): participant is SessionFeedParticipant => participant !== null),
        totalSends: Number(row.total_sends),
        totalFlashes: Number(row.total_flashes),
        totalAttempts: Number(row.total_attempts),
        tickCount: Number(row.tick_count),
        gradeDistribution,
        boardTypes,
        hardestGrade: hardestSend?.difficultyName ?? (gradeDistribution.length > 0 ? gradeDistribution[0].grade : null),
        hardestSend: resolveHardestSend2(),
        featuredBeta:
          featuredBeta && namedOnBoard(featuredBeta.tick.userId) && featuredTickReadable ? featuredBeta : null,
        socialEntityType: isDailyHighlight ? 'tick' : 'session',
        socialEntityId: isDailyHighlight ? (row.highlight_tick_uuid ?? row.session_id) : row.session_id,
        firstTickAt:
          typeof row.session_first_tick === 'object'
            ? (row.session_first_tick as unknown as Date).toISOString()
            : String(row.session_first_tick),
        lastTickAt:
          typeof row.session_last_tick === 'object'
            ? (row.session_last_tick as unknown as Date).toISOString()
            : String(row.session_last_tick),
        durationMinutes,
        goal: isDailyHighlight ? null : sessionMeta?.goal || null,
        notes: isDailyHighlight ? null : sessionMeta?.notes || null,
        upvotes: Number(row.vote_up),
        downvotes: Number(row.vote_down),
        voteScore: Number(row.vote_score),
        commentCount: Number(row.comment_count),
      };
    }),
  );

  const nextCursor = !pagination && hasMore ? encodeOffsetCursor(offset + limit) : null;

  return { sessions, cursor: nextCursor, hasMore };
}

export const sessionFeedQueries = {
  sessionGroupedFeed: async (_: unknown, { input }: { input?: Record<string, unknown> }, ctx?: ConnectionContext) =>
    getSessionFeed(input, ctx),

  /**
   * Get full detail for a single session.
   */
  sessionDetail: async (
    _: unknown,
    { sessionId, aggregateOnly = false }: { sessionId: string; aggregateOnly?: boolean },
    ctx?: ConnectionContext,
  ): Promise<SessionDetail | null> => {
    if (!sessionId) {
      return null;
    }
    const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
    const boardDailyMatch = /^daily:board:([^:]+):([^:]+)$/.exec(sessionId);
    if (sessionId.startsWith('daily:board:') && !boardDailyMatch) {
      return null;
    }
    const dailySession = boardDailyMatch
      ? await resolveBoardDailySession(boardDailyMatch[1], boardDailyMatch[2], viewerUserId)
      : parseDailySessionId(sessionId);
    if (boardDailyMatch && !dailySession) {
      return null;
    }
    if (dailySession) {
      if (dailySession.boardId == null && !(await canViewActivityIdentity(dailySession.userId, viewerUserId))) {
        return null;
      }
    } else if (!aggregateOnly && !(await canAccessResource('session', sessionId, ctx?.userId))) {
      return null;
    }

    const [partySession] = dailySession
      ? []
      : await dbRead.select().from(dbSchema.boardSessions).where(eq(dbSchema.boardSessions.id, sessionId)).limit(1);

    // A daily card holds the same logs the feed put on it: the climber's readable
    // logs that day outside any session the viewer can open.
    const tickWhere = dailySession
      ? and(
          eq(dbSchema.boardseshTicks.userId, dailySession.userId),
          sql`${dbSchema.boardseshTicks.climbedAt}::date = ${dailySession.day}::date`,
          dailySession.boardId != null ? eq(dbSchema.boardseshTicks.boardId, dailySession.boardId) : undefined,
          dailyCardTickSql('boardsesh_ticks', viewerUserId),
        )
      : eq(dbSchema.boardseshTicks.sessionId, sessionId);

    // Fetch ticks for this session
    const detailReadDb = dailySession?.boardId != null ? db : dbRead;
    const tickRows = await detailReadDb
      .select({
        tick: dbSchema.boardseshTicks,
        climbName: dbSchema.boardClimbs.name,
        climbDescription: dbSchema.boardClimbs.description,
        climbCharacteristics: dbSchema.boardClimbs.characteristics,
        setterUsername: dbSchema.boardClimbs.setterUsername,
        layoutId: dbSchema.boardClimbs.layoutId,
        frames: dbSchema.boardClimbs.frames,
        // Which sizes/sets the climb physically fits — drives renderBoard below.
        compatibleSizeIds: dbSchema.boardClimbs.compatibleSizeIds,
        requiredSetIds: dbSchema.boardClimbs.requiredSetIds,
        // The board each tick was logged against, for renderBoard's first rung.
        boardLayoutId: dbSchema.userBoards.layoutId,
        boardSizeId: dbSchema.userBoards.sizeId,
        boardSetIds: dbSchema.userBoards.setIds,
        difficultyName: dbSchema.boardDifficultyGrades.boulderName,
        consensusDifficulty: dbSchema.boardClimbStats.displayDifficulty,
        boardseshDifficulty: boardseshDifficultyExpr,
        boardseshConfidence: boardseshConfidenceExpr,
        // Canonical climb UUID (alias-resolved) so beta links — which are stored
        // against the canonical climb — resolve for ticks pointing at an alias.
        canonicalClimbUuid: sql<string>`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid})`,
      })
      .from(dbSchema.boardseshTicks)
      .leftJoin(dbSchema.userBoards, eq(dbSchema.boardseshTicks.boardId, dbSchema.userBoards.id))
      // Resolve dedup-merged climbs to their canonical UUID before joining
      // board_climbs / board_climb_stats. A tick may point at an alias UUID that
      // was deduplicated away (no board_climbs row); the alias table maps it to
      // the canonical, where both the climb row and its stats live. Ticks already
      // on a canonical have no alias row, so COALESCE falls back to the tick's own
      // climb_uuid. The PK (board_type, alias_uuid) keeps the join to ≤1 row.
      .leftJoin(
        dbSchema.boardClimbAliases,
        and(
          eq(dbSchema.boardseshTicks.climbUuid, dbSchema.boardClimbAliases.aliasUuid),
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbAliases.boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbs,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid}) = ${dbSchema.boardClimbs.uuid}`,
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbs.boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardDifficultyGrades,
        and(
          eq(dbSchema.boardseshTicks.difficulty, dbSchema.boardDifficultyGrades.difficulty),
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardDifficultyGrades.boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbStats,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid}) = ${dbSchema.boardClimbStats.climbUuid}`,
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbStats.boardType),
          eq(dbSchema.boardseshTicks.angle, dbSchema.boardClimbStats.angle),
        ),
      )
      // Boardsesh grade at each tick's OWN angle (aliases resolved above). LEFT
      // JOIN keeps ungraded ticks; grade fields come back NULL (safe fallback).
      // Tables are unaliased here, so pass their real names to the shared join.
      .leftJoin(
        dbSchema.boardClimbGrades,
        boardseshGradeTickJoin({
          ticks: 'boardsesh_ticks',
          grades: 'board_climb_grades',
          aliases: 'board_climb_aliases',
        }),
      )
      .where(
        and(
          tickWhere,
          // The rows carry the climb's name and frames, and session access does not
          // imply wall access — a session's participants are not the same set as a
          // private wall's viewers.
          sprayClimbVisibilityCondition(
            { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
            viewerUserId,
          ),
          // …and a spray log whose climb was hard-deleted is its author's alone.
          // A session of nothing but those answers null below, like any session
          // the viewer can see no tick of.
          sprayTickClimbExistsCondition(viewerUserId),
        ),
      )
      .orderBy(desc(dbSchema.boardseshTicks.climbedAt));

    if (tickRows.length === 0) {
      if (!viewerUserId || dailySession || aggregateOnly) {
        return null;
      }
      // Partner history includes completed sessions without ticks. Keep those
      // readable by their owner/recorded participants without making sessions
      // whose ticks were privacy-filtered into empty public pages.
      const [emptySession] = await db
        .select()
        .from(dbSchema.boardSessions)
        .where(
          and(
            eq(dbSchema.boardSessions.id, sessionId),
            eligiblePartnerSessionCondition(viewerUserId),
            notExists(
              db
                .select({ uuid: dbSchema.boardseshTicks.uuid })
                .from(dbSchema.boardseshTicks)
                .where(eq(dbSchema.boardseshTicks.sessionId, dbSchema.boardSessions.id)),
            ),
          ),
        )
        .limit(1);
      if (!emptySession) {
        return null;
      }
      const ownsSession = emptySession.createdByUserId === viewerUserId;
      const durationSeconds = recordedSessionDuration(emptySession.startedAt, emptySession.endedAt);
      return {
        sessionId,
        sessionType: 'party',
        sessionName: ownsSession ? emptySession.name : null,
        ownerUserId: ownsSession ? viewerUserId : null,
        participants: [],
        totalSends: 0,
        totalFlashes: 0,
        totalAttempts: 0,
        tickCount: 0,
        gradeDistribution: [],
        boardTypes: [],
        hardestGrade: null,
        firstTickAt: (emptySession.startedAt ?? emptySession.createdAt).toISOString(),
        lastTickAt: (emptySession.endedAt ?? emptySession.startedAt ?? emptySession.createdAt).toISOString(),
        durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
        goal: ownsSession ? emptySession.goal : null,
        notes: ownsSession ? emptySession.notes : null,
        ticks: [],
        upvotes: 0,
        downvotes: 0,
        voteScore: 0,
        commentCount: 0,
        healthKitWorkoutId: null,
      };
    }

    // Batch-fetch tick vote counts
    const tickUuids = tickRows.map((r) => r.tick.uuid);
    // The ticks this viewer may see listed: ones they may read, and, in a party
    // session, a fellow member's ticks from their time in it (#6582), shown
    // without the note or clips unless the viewer may read those too. A policy
    // read, so the primary: a lagging replica must not restore a removed
    // member's ticks or a revoked follow.
    const readableTickRows = aggregateOnly
      ? []
      : await db
          .select({
            uuid: dbSchema.boardseshTicks.uuid,
            noteReadable: sql<boolean>`${tickPrivacyCondition(ctx?.userId)}`,
          })
          .from(dbSchema.boardseshTicks)
          .where(
            and(
              inArray(dbSchema.boardseshTicks.uuid, tickUuids),
              dailySession ? tickPrivacyCondition(ctx?.userId) : sessionTickVisibleCondition(viewerUserId),
            ),
          );
    const readableTickIds = new Set(readableTickRows.map((row) => row.uuid));
    const noteReadableTickIds = new Set(readableTickRows.filter((row) => row.noteReadable).map((row) => row.uuid));
    const tickVoteCounts =
      tickUuids.length > 0
        ? await dbRead
            .select({
              entityId: dbSchema.voteCounts.entityId,
              upvotes: sql<number>`COALESCE(${dbSchema.voteCounts.upvotes}, 0)`,
            })
            .from(dbSchema.voteCounts)
            .where(and(eq(dbSchema.voteCounts.entityType, 'tick'), inArray(dbSchema.voteCounts.entityId, tickUuids)))
        : [];
    const tickVoteMap = new Map(tickVoteCounts.map((v) => [v.entityId, Number(v.upvotes)]));

    // Batch-fetch the beta videos attached to THIS session's own ticks in one
    // query, keyed by tickUuid so each tick reads an O(1) Map entry. Scoped by
    // the direct beta↔tick link, so the carousel shows only the crew's own clips
    // (not every community video for the climbs).
    const betaLinksByTick = await fetchBetaLinksByTick(tickUuids, viewerUserId);

    // A session can be a crew, so each tick is drawn on ITS climber's board, not
    // the session owner's. One query covers everyone in the session.
    const ownerBoardsByUserId = await fetchOwnerBoards(tickRows.map((row) => row.tick.userId));

    // Build ticks (totalAttempts added below)
    const ticks: SessionDetailTick[] = tickRows.map((row) => {
      const effectiveDifficulty =
        row.tick.difficulty ?? (row.consensusDifficulty != null ? Math.round(row.consensusDifficulty) : null);
      const effectiveDifficultyName =
        row.difficultyName ||
        (effectiveDifficulty != null ? getGradeLabel(effectiveDifficulty, row.tick.boardType) : null) ||
        null;
      return {
        uuid: row.tick.uuid,
        userId: row.tick.userId,
        climbUuid: row.tick.climbUuid,
        climbName: row.climbName || null,
        boardType: row.tick.boardType,
        layoutId: row.layoutId,
        renderBoard: resolveRenderBoard({
          boardType: row.tick.boardType,
          climbLayoutId: row.layoutId,
          compatibleSizeIds: row.compatibleSizeIds,
          requiredSetIds: row.requiredSetIds,
          tickBoard: toTickBoardCandidate({
            boardType: row.tick.boardType,
            layoutId: row.boardLayoutId,
            sizeId: row.boardSizeId,
            setIds: row.boardSetIds,
          }),
          ownerBoards: ownerBoardsByUserId.get(row.tick.userId) ?? [],
        }),
        angle: row.tick.angle,
        status: row.tick.status,
        attemptCount: row.tick.attemptCount,
        difficulty: effectiveDifficulty,
        difficultyName: effectiveDifficultyName,
        quality: row.tick.quality,
        isMirror: row.tick.isMirror ?? false,
        isBenchmark: row.tick.isBenchmark ?? false,
        isNoMatch: resolveClimbNoMatch(row.tick.boardType, row.climbCharacteristics, row.climbDescription),
        characteristics: row.climbCharacteristics ?? null,
        comment: row.tick.comment || null,
        frames: row.frames || null,
        setterUsername: row.setterUsername || null,
        climbedAt: row.tick.climbedAt,
        upvotes: tickVoteMap.get(row.tick.uuid) ?? 0,
        totalAttempts: null,
        boardseshDifficulty: row.boardseshDifficulty == null ? null : Number(row.boardseshDifficulty),
        boardseshConfidence: toConfidenceTier(row.boardseshConfidence),
        betaLinks: betaLinksByTick.get(row.tick.uuid) ?? [],
      };
    });

    // Compute totalAttempts for each tick: sum of attemptCount since last
    // successful ascent (flash/send) by the same user on the same climb.
    // Build unique combos of (userId, climbUuid, boardType, angle) from ticks
    const comboSet = new Set<string>();
    const comboValues: Array<{
      userId: string;
      climbUuid: string;
      boardType: string;
      angle: number;
    }> = [];
    for (const row of tickRows) {
      const key = `${row.tick.userId}|${row.tick.climbUuid}|${row.tick.boardType}|${row.tick.angle}`;
      if (!comboSet.has(key)) {
        comboSet.add(key);
        comboValues.push({
          userId: row.tick.userId,
          climbUuid: row.tick.climbUuid,
          boardType: row.tick.boardType,
          angle: row.tick.angle,
        });
      }
    }

    if (comboValues.length > 0) {
      const boardDailyAttemptScope =
        dailySession?.boardId != null
          ? sql`AND t.board_id = ${dailySession.boardId} AND t.climbed_at::date = ${dailySession.day}::date
              AND ${dailyCardTickSql('t', viewerUserId)}`
          : sql``;
      // Build VALUES clause for the combos
      const valuesSql = sql.join(
        comboValues.map((c) => sql`(${c.userId}, ${c.climbUuid}, ${c.boardType}, ${c.angle})`),
        sql`, `,
      );

      const totalAttemptsResult = await detailReadDb.execute(sql`
        WITH combos(user_id, climb_uuid, board_type, angle) AS (
          VALUES ${valuesSql}
        ),
        last_success AS (
          SELECT
            t.user_id,
            t.climb_uuid,
            t.board_type,
            t.angle,
            MAX(t.climbed_at) AS last_success_at
          FROM boardsesh_ticks t
          INNER JOIN combos c
            ON t.user_id = c.user_id
            AND t.climb_uuid = c.climb_uuid
            AND t.board_type = c.board_type
            AND t.angle = c.angle::int
          WHERE t.status IN ('flash', 'send') AND ${tickPrivacyCondition(ctx?.userId, alias(dbSchema.boardseshTicks, 't'))}
            ${boardDailyAttemptScope}
          GROUP BY t.user_id, t.climb_uuid, t.board_type, t.angle
        ),
        attempts_since AS (
          SELECT
            t.user_id,
            t.climb_uuid,
            t.board_type,
            t.angle,
            SUM(t.attempt_count)::int AS total
          FROM boardsesh_ticks t
          INNER JOIN combos c
            ON t.user_id = c.user_id
            AND t.climb_uuid = c.climb_uuid
            AND t.board_type = c.board_type
            AND t.angle = c.angle::int
          LEFT JOIN last_success ls
            ON t.user_id = ls.user_id
            AND t.climb_uuid = ls.climb_uuid
            AND t.board_type = ls.board_type
            AND t.angle = ls.angle
          WHERE t.climbed_at >= COALESCE(ls.last_success_at, '1970-01-01'::timestamp) AND ${tickPrivacyCondition(ctx?.userId, alias(dbSchema.boardseshTicks, 't'))}
            ${boardDailyAttemptScope}
          GROUP BY t.user_id, t.climb_uuid, t.board_type, t.angle
        )
        SELECT * FROM attempts_since
      `);

      const attemptsRows = rowsFromResult<{
        user_id: string;
        climb_uuid: string;
        board_type: string;
        angle: number;
        total: number;
      }>(totalAttemptsResult);

      // Build lookup map
      const attemptsMap = new Map<string, number>();
      for (const r of attemptsRows) {
        attemptsMap.set(`${r.user_id}|${r.climb_uuid}|${r.board_type}|${r.angle}`, r.total);
      }

      // Attach totalAttempts to each tick
      for (const tick of ticks) {
        const key = `${tick.userId}|${tick.climbUuid}|${tick.boardType}|${tick.angle}`;
        tick.totalAttempts = attemptsMap.get(key) ?? null;
      }
    }

    // Compute aggregates
    const userIds = [...new Set(tickRows.map((r) => r.tick.userId))];
    const boardTypes = [...new Set(tickRows.map((r) => r.tick.boardType))];

    const { totalSends, totalFlashes, totalAttempts } = computeSessionAggregates(tickRows);

    const participants = dailySession
      ? await fetchDailyDetailParticipants(dailySession.userId, totalSends, totalFlashes, totalAttempts)
      : await fetchParticipants(sessionId, userIds, viewerUserId);
    const gradeDistribution = buildGradeDistributionFromTicks(tickRows);

    // Timestamps
    const sortedTicks = [...tickRows].sort(
      (a, b) => new Date(a.tick.climbedAt).getTime() - new Date(b.tick.climbedAt).getTime(),
    );
    const firstTickAt = sortedTicks[0].tick.climbedAt;
    const lastTickAt = sortedTicks[sortedTicks.length - 1].tick.climbedAt;
    const durationMinutes =
      Math.round((new Date(lastTickAt).getTime() - new Date(firstTickAt).getTime()) / 60000) || null;

    // Hardest grade (use effective difficulty with consensus fallback)
    const gradesSorted = tickRows
      .map((r) => {
        const effDiff = r.tick.difficulty ?? (r.consensusDifficulty != null ? Math.round(r.consensusDifficulty) : null);
        const effName = r.difficultyName || (effDiff != null ? getGradeLabel(effDiff, r.tick.boardType) : null) || null;
        return { ...r, effDiff, effName };
      })
      .filter((r) => r.effName && (r.tick.status === 'flash' || r.tick.status === 'send'))
      .sort((a, b) => (b.effDiff ?? 0) - (a.effDiff ?? 0));
    const hardestGrade = gradesSorted.length > 0 ? gradesSorted[0].effName : null;

    // Vote/comment counts
    const [voteData] = dailySession
      ? []
      : await dbRead
          .select({
            upvotes: sql<number>`COALESCE(upvotes, 0)`,
            downvotes: sql<number>`COALESCE(downvotes, 0)`,
            score: sql<number>`COALESCE(score, 0)`,
          })
          .from(dbSchema.voteCounts)
          .where(and(sql`${dbSchema.voteCounts.entityType} = 'session'`, eq(dbSchema.voteCounts.entityId, sessionId)))
          .limit(1);

    const [commentData] = dailySession
      ? []
      : await dbRead
          .select({ count: drizzleCount() })
          .from(dbSchema.comments)
          .where(
            and(
              sql`${dbSchema.comments.entityType} = 'session'`,
              eq(dbSchema.comments.entityId, sessionId),
              isNull(dbSchema.comments.deletedAt),
              commentPrivacyCondition(ctx?.userId),
            ),
          );

    // Session metadata
    const sessionName = dailySession ? null : partySession?.name || null;
    const goal = dailySession ? null : partySession?.goal || null;
    const notes = dailySession ? null : partySession?.notes || null;
    const ownerUserId = dailySession ? dailySession.userId : partySession?.createdByUserId || null;
    // A live session's leaderboard and logs follow its roster: a climber who
    // stays anonymous on boards they don't own is unnamed here when the
    // session's board is not theirs, unless the viewer is a fellow member of the
    // session. Their rows and counts stay, under the session's opaque
    // participant id, without name, avatar, note or clips. Board daily cards
    // follow that wall's identity policy; personal and crew daily cards follow
    // their author as before.
    const boardDailyRows =
      dailySession?.boardId != null && !aggregateOnly
        ? [{ userIds: [...userIds, ownerUserId], onBoard: { boardId: dailySession.boardId } }]
        : [];
    const [boardDailyAnonymous, boardDailyVisible] = await Promise.all([
      anonymousOnBoardUserIdsByBoard(boardDailyRows, viewerUserId),
      visibleActivityUserIdsByBoard(boardDailyRows, viewerUserId),
    ]);
    let anonymous: ReadonlySet<string>;
    if (aggregateOnly) {
      anonymous = new Set<string>();
    } else if (dailySession?.boardId != null) {
      anonymous = boardDailyAnonymous[0];
    } else if (dailySession) {
      anonymous = new Set<string>();
    } else {
      anonymous = await sessionAnonymousUserIds([...userIds, ownerUserId], viewerUserId, sessionId);
    }
    const anonymousId = (userId: string) => sessionParticipantId(sessionId, userId);
    const [healthKitWorkout] =
      viewerUserId && !dailySession
        ? await dbRead
            .select({ workoutId: dbSchema.sessionHealthKitWorkouts.workoutId })
            .from(dbSchema.sessionHealthKitWorkouts)
            .where(
              and(
                eq(dbSchema.sessionHealthKitWorkouts.sessionId, sessionId),
                eq(dbSchema.sessionHealthKitWorkouts.userId, viewerUserId),
              ),
            )
            .limit(1)
        : [];

    let visibleOwnerUserId: string | null = null;
    if (!aggregateOnly && ownerUserId && !anonymous.has(ownerUserId)) {
      let ownerIdentityIsVisible: boolean | undefined;
      if (dailySession) {
        if (dailySession.boardId != null) {
          ownerIdentityIsVisible = boardDailyVisible[0]?.has(ownerUserId);
        } else {
          ownerIdentityIsVisible = await canViewActivityIdentity(ownerUserId, viewerUserId);
        }
      } else {
        ownerIdentityIsVisible = (await sessionVisibleUserIds([ownerUserId], viewerUserId, sessionId)).has(ownerUserId);
      }
      if (ownerIdentityIsVisible) {
        visibleOwnerUserId = ownerUserId;
      }
    }
    return {
      sessionId,
      sessionType: dailySession ? 'daily_highlight' : 'party',
      sessionName,
      ownerUserId: visibleOwnerUserId,
      participants: aggregateOnly
        ? []
        : participants.map((participant) =>
            anonymous.has(participant.userId) ||
            (dailySession?.boardId != null && !boardDailyVisible[0]?.has(participant.userId))
              ? { ...participant, userId: anonymousId(participant.userId), displayName: null, avatarUrl: null }
              : participant,
          ),
      totalSends,
      totalFlashes,
      totalAttempts,
      tickCount: tickRows.length,
      gradeDistribution,
      boardTypes,
      hardestGrade,
      firstTickAt,
      lastTickAt,
      durationMinutes,
      goal,
      notes,
      ticks: ticks
        .filter((tick) => readableTickIds.has(tick.uuid))
        .map((tick) => {
          if (anonymous.has(tick.userId)) {
            return {
              ...tick,
              userId: anonymousId(tick.userId),
              comment: null,
              betaLinks: [],
            };
          } else {
            if (noteReadableTickIds.has(tick.uuid)) {
              return tick;
            } else {
              return {
                ...tick,
                comment: null,
                betaLinks: [],
              };
            }
          }
        }),
      upvotes: voteData ? Number(voteData.upvotes) : 0,
      downvotes: voteData ? Number(voteData.downvotes) : 0,
      voteScore: voteData ? Number(voteData.score) : 0,
      commentCount: commentData ? Number(commentData.count) : 0,
      healthKitWorkoutId: healthKitWorkout?.workoutId ?? null,
    };
  },
};

/**
 * Fetch participant info for a session
 */
async function fetchParticipants(
  sessionId: string,
  userIds: string[],
  viewerUserId: string | null | undefined,
): Promise<SessionFeedParticipant[]> {
  if (userIds.length === 0) {
    return [];
  }

  // A policy read (who appears, by the same rule as the tick list), so the primary.
  const participantRows = await db.execute(sql`
    SELECT
      t.user_id AS "userId",
      COALESCE(up.display_name, u.name) AS "displayName",
      COALESCE(up.avatar_url, u.image) AS "avatarUrl",
      COUNT(*) FILTER (WHERE t.status IN ('flash', 'send'))::int AS sends,
      COUNT(*) FILTER (WHERE t.status = 'flash')::int AS flashes,
      (
        COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
        + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0)
      )::int AS attempts
    FROM boardsesh_ticks t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN user_profiles up ON up.user_id = t.user_id
    WHERE t.session_id = ${sessionId}
      AND ${sessionTickVisibleCondition(viewerUserId, alias(dbSchema.boardseshTicks, 't'))}
      AND t.user_id IN (${sql.join(
        userIds.map((userId) => sql`${userId}`),
        sql`, `,
      )})
      AND ${sprayTickVisibleSql('t', viewerUserId)}
    GROUP BY t.user_id, up.display_name, u.name, up.avatar_url, u.image
    ORDER BY sends DESC
  `);

  const participantArray = rowsFromResult<{
    userId: string;
    displayName: string | null;
    avatarUrl: string | null;
    sends: number;
    flashes: number;
    attempts: number;
  }>(participantRows);
  return participantArray.map((r) => ({
    userId: r.userId,
    displayName: r.displayName,
    avatarUrl: r.avatarUrl,
    sends: r.sends,
    flashes: r.flashes,
    attempts: r.attempts,
  }));
}

async function fetchDailyDetailParticipants(
  userId: string,
  sends: number,
  flashes: number,
  attempts: number,
): Promise<SessionFeedParticipant[]> {
  const [participant] = await dbRead
    .select({
      displayName: sql<string | null>`COALESCE(${dbSchema.userProfiles.displayName}, ${dbSchema.users.name})`,
      avatarUrl: sql<string | null>`COALESCE(${dbSchema.userProfiles.avatarUrl}, ${dbSchema.users.image})`,
    })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(eq(dbSchema.users.id, userId))
    .limit(1);

  return [
    {
      userId,
      displayName: participant?.displayName ?? null,
      avatarUrl: participant?.avatarUrl ?? null,
      sends,
      flashes,
      attempts,
    },
  ];
}

// buildGradeDistributionFromTicks and computeSessionAggregates are imported from ./session-feed-utils

// ============================================
// Batched enrichment functions for feed (3 queries instead of 3×N)
// ============================================

/**
 * Fetch participants for multiple sessions in a single query.
 * Returns a Map from sessionId to participants array.
 */
async function fetchParticipantsBatch(
  sessionIds: string[],
  { boardIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<Map<string, SessionFeedParticipant[]>> {
  if (sessionIds.length === 0) {
    return new Map();
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);

  const result = await dbRead.execute(sql`
    SELECT
      t.session_id,
      t.user_id AS "userId",
      COALESCE(up.display_name, u.name) AS "displayName",
      COALESCE(up.avatar_url, u.image) AS "avatarUrl",
      COUNT(*) FILTER (WHERE t.status IN ('flash', 'send'))::int AS sends,
      COUNT(*) FILTER (WHERE t.status = 'flash')::int AS flashes,
      (
        COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
        + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0)
      )::int AS attempts
    FROM boardsesh_ticks t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN user_profiles up ON up.user_id = t.user_id
    WHERE t.session_id IN ${sql`(${sql.join(
      sessionIds.map((id) => sql`${id}`),
      sql`, `,
    )})`}
      ${batchTickFilter}
      AND ${sessionTickVisibleCondition(viewerUserId, alias(dbSchema.boardseshTicks, 't'))}
      AND ${sprayTickVisibleSql('t', viewerUserId)}
    GROUP BY t.session_id, t.user_id, up.display_name, u.name, up.avatar_url, u.image
    ORDER BY sends DESC
  `);

  const rows = rowsFromResult<{
    session_id: string;
    userId: string;
    displayName: string | null;
    avatarUrl: string | null;
    sends: number;
    flashes: number;
    attempts: number;
  }>(result);

  const map = new Map<string, SessionFeedParticipant[]>();
  for (const r of rows) {
    const participants = map.get(r.session_id) ?? [];
    participants.push({
      userId: r.userId,
      displayName: r.displayName,
      avatarUrl: r.avatarUrl,
      sends: r.sends,
      flashes: r.flashes,
      attempts: r.attempts,
    });
    map.set(r.session_id, participants);
  }
  return map;
}

type GradeDistributionRow = {
  session_id: string;
  board_type: string;
  diff_num: number;
  flash: number;
  send: number;
  attempt: number;
};

/**
 * Turn per-(session, board, difficulty) count rows into each session's grade
 * distribution. Rows are grouped by board so each one is labelled on its own
 * board's scale (MoonBoard calls difficulty 16 "6a/V2", everyone else "6a/V3");
 * rows from different boards that land on the same label merge into one bucket,
 * so a Kilter + Tension session still shows one bar per grade. Input must be
 * ordered by difficulty descending; output keeps that order.
 */
function foldGradeDistributionRows(rows: GradeDistributionRow[]): Map<string, SessionGradeDistributionItem[]> {
  const bucketsBySession = new Map<string, Map<string, SessionGradeDistributionItem>>();
  for (const row of rows) {
    const grade = getGradeLabel(row.diff_num, row.board_type);
    if (!grade) {
      continue;
    }
    const buckets = bucketsBySession.get(row.session_id) ?? new Map<string, SessionGradeDistributionItem>();
    const bucket = buckets.get(grade);
    if (bucket) {
      bucket.flash += row.flash;
      bucket.send += row.send;
      bucket.attempt += row.attempt;
    } else {
      buckets.set(grade, { grade, flash: row.flash, send: row.send, attempt: row.attempt });
    }
    bucketsBySession.set(row.session_id, buckets);
  }
  return new Map([...bucketsBySession].map(([sessionId, buckets]) => [sessionId, [...buckets.values()]]));
}

/**
 * Fetch grade distributions for multiple sessions in a single query.
 * Returns a Map from sessionId to grade distribution array.
 */
async function fetchGradeDistributionBatch(
  sessionIds: string[],
  { boardIdFilter, userIdFilter, snapshotAt }: SessionFeedFilterOptions,
): Promise<Map<string, SessionGradeDistributionItem[]>> {
  if (sessionIds.length === 0) {
    return new Map();
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);
  const batchUserFilter = userIdFilter !== null ? sql`AND t.user_id = ${userIdFilter}` : sql``;

  const result = await dbRead.execute(sql`
    SELECT
      t.session_id,
      t.board_type,
      COALESCE(t.difficulty, ROUND(bcs.display_difficulty)::int) AS diff_num,
      COUNT(*) FILTER (WHERE t.status = 'flash')::int AS flash,
      COUNT(*) FILTER (WHERE t.status = 'send')::int AS send,
      (
        COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
        + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0)
      )::int AS attempt
    FROM boardsesh_ticks t
    -- Resolve a tick on a deduped-away alias UUID to the canonical, where its
    -- board_climb_stats row lives, so the consensus-grade fallback below works.
    LEFT JOIN board_climb_aliases bca ON bca.board_type = t.board_type AND bca.alias_uuid = t.climb_uuid
    LEFT JOIN board_climb_stats bcs ON bcs.climb_uuid = COALESCE(bca.canonical_uuid, t.climb_uuid) AND bcs.board_type = t.board_type AND bcs.angle = t.angle
    WHERE t.session_id IN ${sql`(${sql.join(
      sessionIds.map((id) => sql`${id}`),
      sql`, `,
    )})`}
      ${batchTickFilter}
      ${batchUserFilter}
      AND COALESCE(t.difficulty, ROUND(bcs.display_difficulty)::int) IS NOT NULL
    GROUP BY t.session_id, t.board_type, diff_num
    ORDER BY diff_num DESC
  `);

  return foldGradeDistributionRows(rowsFromResult<GradeDistributionRow>(result));
}

/**
 * Fetch session metadata (name, goal, ownerUserId) for multiple sessions.
 * Returns a Map from sessionId to metadata.
 */
async function fetchSessionMetaBatch(
  sessionIds: string[],
): Promise<
  Map<string, { name: string | null; goal: string | null; notes: string | null; ownerUserId: string | null }>
> {
  if (sessionIds.length === 0) {
    return new Map();
  }

  const map = new Map<
    string,
    { name: string | null; goal: string | null; notes: string | null; ownerUserId: string | null }
  >();

  const partyRows = await dbRead
    .select({
      id: dbSchema.boardSessions.id,
      name: dbSchema.boardSessions.name,
      goal: dbSchema.boardSessions.goal,
      notes: dbSchema.boardSessions.notes,
      createdByUserId: dbSchema.boardSessions.createdByUserId,
    })
    .from(dbSchema.boardSessions)
    .where(inArray(dbSchema.boardSessions.id, sessionIds));

  for (const r of partyRows) {
    map.set(r.id, { name: r.name, goal: r.goal, notes: r.notes, ownerUserId: r.createdByUserId });
  }

  return map;
}

/**
 * Fetch distinct board types for multiple sessions in a single query.
 * Returns a Map from sessionId to board types array.
 */
async function fetchBoardTypesBatch(
  sessionIds: string[],
  { boardIdFilter, userIdFilter, snapshotAt }: SessionFeedFilterOptions,
): Promise<Map<string, string[]>> {
  if (sessionIds.length === 0) {
    return new Map();
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);
  const batchUserFilter = userIdFilter !== null ? sql`AND t.user_id = ${userIdFilter}` : sql``;

  const result = await dbRead.execute(sql`
    SELECT
      t.session_id,
      ARRAY_AGG(DISTINCT t.board_type) AS board_types
    FROM boardsesh_ticks t
    WHERE t.session_id IN ${sql`(${sql.join(
      sessionIds.map((id) => sql`${id}`),
      sql`, `,
    )})`}
      ${batchTickFilter}
      ${batchUserFilter}
    GROUP BY t.session_id
  `);

  const rows = rowsFromResult<{
    session_id: string;
    board_types: string[];
  }>(result);

  const map = new Map<string, string[]>();
  for (const r of rows) {
    map.set(r.session_id, r.board_types);
  }
  return map;
}

async function fetchDailyParticipantsBatch(
  keys: DailyHighlightKey[],
  { boardIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<Map<string, SessionFeedParticipant[]>> {
  if (keys.length === 0) {
    return new Map();
  }
  const dailyRows = await dbRead.execute(sql`
    WITH daily_keys(session_id, user_id, day) AS (VALUES ${sql.join(
      keys.map((key) => sql`(${key.sessionId}, ${key.userId}, ${key.day}::date)`),
      sql`, `,
    )})
    SELECT daily_keys.session_id,
      t.user_id AS "userId", COALESCE(up.display_name, u.name) AS "displayName",
      COALESCE(up.avatar_url, u.image) AS "avatarUrl",
      COUNT(*) FILTER (WHERE t.status IN ('flash', 'send'))::int AS sends,
      COUNT(*) FILTER (WHERE t.status = 'flash')::int AS flashes,
      (COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
        + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0))::int AS attempts
    FROM daily_keys
    JOIN boardsesh_ticks t ON t.user_id = daily_keys.user_id AND t.climbed_at::date = daily_keys.day
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN user_profiles up ON up.user_id = t.user_id
    WHERE ${dailyCardTickSql('t', viewerUserId)}
      AND ${sprayTickVisibleSql('t', viewerUserId)} ${tickScopeFilter(boardIdFilter, snapshotAt)}
    GROUP BY daily_keys.session_id, t.user_id, up.display_name, u.name, up.avatar_url, u.image
  `);
  const participantsBySession = new Map<string, SessionFeedParticipant[]>();
  for (const participant of rowsFromResult<SessionFeedParticipant & { session_id: string }>(dailyRows)) {
    const { session_id: sessionId, ...details } = participant;
    participantsBySession.set(sessionId, [details]);
  }
  return participantsBySession;
}

type TickHighlightRow = {
  group_id?: string | null;
  uuid: string;
  userId: string;
  climbUuid: string;
  climbName: string | null;
  climbDescription: string | null;
  climbCharacteristics: string[] | null;
  boardType: string;
  layoutId: number | null;
  compatibleSizeIds: number[] | null;
  requiredSetIds: number[] | null;
  boardLayoutId: number | null;
  boardSizeId: number | null;
  boardSetIds: string | null;
  angle: number;
  status: string;
  attemptCount: number;
  difficulty: number | null;
  consensusDifficulty: number | null;
  boardseshDifficulty: number | null;
  boardseshConfidence: string | null;
  difficultyName: string | null;
  quality: number | null;
  isMirror: boolean | null;
  isBenchmark: boolean | null;
  comment: string | null;
  frames: string | null;
  setterUsername: string | null;
  climbedAt: string | Date;
};

function formatFeedTimestamp(timestamp: string | Date): string {
  return timestamp instanceof Date ? timestamp.toISOString() : String(timestamp);
}

function mapTickHighlightRow(row: TickHighlightRow, ownerBoards: RenderBoardCandidate[]): SessionFeedTickHighlight {
  const effectiveDifficulty =
    row.difficulty ?? (row.consensusDifficulty != null ? Math.round(row.consensusDifficulty) : null);
  const effectiveDifficultyName =
    row.difficultyName ||
    (effectiveDifficulty != null ? getGradeLabel(effectiveDifficulty, row.boardType) : null) ||
    null;

  return {
    uuid: row.uuid,
    userId: row.userId,
    climbUuid: row.climbUuid,
    climbName: row.climbName,
    boardType: row.boardType,
    layoutId: row.layoutId,
    renderBoard: resolveRenderBoard({
      boardType: row.boardType,
      climbLayoutId: row.layoutId,
      compatibleSizeIds: row.compatibleSizeIds,
      requiredSetIds: row.requiredSetIds,
      tickBoard: toTickBoardCandidate({
        boardType: row.boardType,
        layoutId: row.boardLayoutId,
        sizeId: row.boardSizeId,
        setIds: row.boardSetIds,
      }),
      ownerBoards,
    }),
    angle: row.angle,
    status: row.status,
    attemptCount: Number(row.attemptCount),
    difficulty: effectiveDifficulty,
    difficultyName: effectiveDifficultyName,
    quality: row.quality,
    isMirror: row.isMirror ?? false,
    isBenchmark: row.isBenchmark ?? false,
    isNoMatch: resolveClimbNoMatch(row.boardType, row.climbCharacteristics, row.climbDescription),
    characteristics: row.climbCharacteristics ?? null,
    comment: row.comment || null,
    frames: row.frames,
    setterUsername: row.setterUsername,
    climbedAt: formatFeedTimestamp(row.climbedAt),
    boardseshDifficulty: row.boardseshDifficulty == null ? null : Number(row.boardseshDifficulty),
    boardseshConfidence: toConfidenceTier(row.boardseshConfidence),
  };
}

function tickHighlightSelectSql(groupIdExpression: SQL = sql`NULL::text`) {
  return sql`
    ${groupIdExpression} AS group_id,
    t.uuid,
    t.user_id AS "userId",
    t.climb_uuid AS "climbUuid",
    cf.name AS "climbName",
    cf.description AS "climbDescription",
    cf.characteristics AS "climbCharacteristics",
    t.board_type AS "boardType",
    cf.layout_id AS "layoutId",
    cf.compatible_size_ids AS "compatibleSizeIds",
    cf.required_set_ids AS "requiredSetIds",
    ub.layout_id AS "boardLayoutId",
    ub.size_id AS "boardSizeId",
    ub.set_ids AS "boardSetIds",
    t.angle,
    t.status,
    t.attempt_count AS "attemptCount",
    t.difficulty,
    bcs.display_difficulty AS "consensusDifficulty",
    COALESCE(bcg.universal_grade, bcg.local_grade) AS "boardseshDifficulty",
    bcg.confidence AS "boardseshConfidence",
    bdg.boulder_name AS "difficultyName",
    t.quality,
    t.is_mirror AS "isMirror",
    t.is_benchmark AS "isBenchmark",
    t.comment,
    cf.frames,
    cf.setter_username AS "setterUsername",
    t.climbed_at AS "climbedAt"
  `;
}

async function fetchTickHighlightsByUuid(
  tickUuids: string[],
  viewerUserId: string | null | undefined,
  snapshotAt?: string,
): Promise<Map<string, SessionFeedTickHighlight>> {
  if (tickUuids.length === 0) {
    return new Map();
  }

  const result = await dbRead.execute(sql`
    SELECT
      ${tickHighlightSelectSql()}
    FROM boardsesh_ticks t
    LEFT JOIN board_climb_aliases bca ON bca.board_type = t.board_type AND bca.alias_uuid = t.climb_uuid
    LEFT JOIN board_climbs cf
      ON cf.uuid = COALESCE(bca.canonical_uuid, t.climb_uuid)
      AND cf.board_type = t.board_type
      -- In the ON, not the WHERE: a spray climb the viewer may not see then comes
      -- back as NULL cf.* and the tick renders as "Unknown Climb" — the shape this
      -- feed already supports — instead of the row vanishing and shorting the page.
      AND ${sprayClimbVisibilityCondition({ boardType: sql`cf.board_type`, layoutId: sql`cf.layout_id` }, viewerUserId)}
    LEFT JOIN board_difficulty_grades bdg
      ON bdg.difficulty = t.difficulty
      AND bdg.board_type = t.board_type
    LEFT JOIN board_climb_stats bcs
      ON bcs.climb_uuid = COALESCE(bca.canonical_uuid, t.climb_uuid)
      AND bcs.board_type = t.board_type
      AND bcs.angle = t.angle
    -- The board the tick was logged against, so renderBoard can draw the climb
    -- on the wall it was actually climbed on.
    LEFT JOIN user_boards ub ON ub.id = t.board_id
    -- Boardsesh grade join. Single source of truth: boardseshGradeTickJoin in
    -- ../shared/sql-expressions.ts, given this query's short aliases (t/bcg/bca).
    LEFT JOIN board_climb_grades bcg
      ON ${boardseshGradeTickJoin({ ticks: 't', grades: 'bcg', aliases: 'bca' })}
    WHERE t.uuid IN ${sql`(${sql.join(
      tickUuids.map((uuid) => sql`${uuid}`),
      sql`, `,
    )})`}
    ${tickSnapshotFilter(snapshotAt)}
    -- Callers choose these uuids with the wall rule already applied. Repeated
    -- here so a uuid that reaches this function some other way cannot be
    -- hydrated into a row the viewer may not see.
    AND ${sprayTickVisibleSql('t', viewerUserId)}
  `);

  const rows = rowsFromResult<TickHighlightRow>(result);
  const ownerBoardsByUserId = await fetchOwnerBoards(rows.map((row) => row.userId));
  return new Map(rows.map((row) => [row.uuid, mapTickHighlightRow(row, ownerBoardsByUserId.get(row.userId) ?? [])]));
}

async function fetchHardestSendsBatch(
  sessionIds: string[],
  { boardIdFilter, userIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<{ highlights: Map<string, SessionFeedTickHighlight>; coMemberVisible: Set<string> }> {
  const coMemberVisible = new Set<string>();
  if (sessionIds.length === 0) {
    return { highlights: new Map(), coMemberVisible };
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);
  const batchUserFilter = userIdFilter !== null ? sql`AND t.user_id = ${userIdFilter}` : sql``;

  const result = await dbRead.execute(sql`
    WITH ranked AS (
      SELECT
        t.uuid,
        t.session_id,
        ROW_NUMBER() OVER (
          PARTITION BY t.session_id
          ORDER BY COALESCE(t.difficulty, ROUND(bcs_rank.display_difficulty)::int, -1) DESC, t.climbed_at DESC, t.id DESC
        ) AS rank
      FROM boardsesh_ticks t
      LEFT JOIN board_climb_aliases bca_rank ON bca_rank.board_type = t.board_type AND bca_rank.alias_uuid = t.climb_uuid
      LEFT JOIN board_climb_stats bcs_rank
        ON bcs_rank.climb_uuid = COALESCE(bca_rank.canonical_uuid, t.climb_uuid)
        AND bcs_rank.board_type = t.board_type
        AND bcs_rank.angle = t.angle
      WHERE t.session_id IN ${sql`(${sql.join(
        sessionIds.map((id) => sql`${id}`),
        sql`, `,
      )})`}
        ${batchTickFilter}
        ${batchUserFilter}
        AND t.status IN ('flash', 'send')
        -- In the ranking, not only in the hydrating join below: that join nulls
        -- the CLIMB's columns, and the tick row itself carries its uuid, climb
        -- uuid and comment. A send on a spray climb the viewer cannot see is not
        -- a candidate, so the hardest send they CAN see is picked.
        AND ${sprayTickVisibleSql('t', viewerUserId)}
    )
    SELECT
      ${tickHighlightSelectSql(sql`ranked.session_id`)},
      -- Whether a fellow member of the session may see this send (#6582).
      ${sessionCoMemberTickCondition(alias(dbSchema.boardseshTicks, 't'), viewerUserId)} AS "coMemberVisible"
    FROM ranked
    INNER JOIN boardsesh_ticks t ON t.uuid = ranked.uuid
    LEFT JOIN board_climb_aliases bca ON bca.board_type = t.board_type AND bca.alias_uuid = t.climb_uuid
    LEFT JOIN board_climbs cf
      ON cf.uuid = COALESCE(bca.canonical_uuid, t.climb_uuid)
      AND cf.board_type = t.board_type
      -- In the ON, not the WHERE: a spray climb the viewer may not see then comes
      -- back as NULL cf.* and the tick renders as "Unknown Climb" — the shape this
      -- feed already supports — instead of the row vanishing and shorting the page.
      AND ${sprayClimbVisibilityCondition({ boardType: sql`cf.board_type`, layoutId: sql`cf.layout_id` }, viewerUserId)}
    LEFT JOIN board_difficulty_grades bdg
      ON bdg.difficulty = t.difficulty
      AND bdg.board_type = t.board_type
    LEFT JOIN board_climb_stats bcs
      ON bcs.climb_uuid = COALESCE(bca.canonical_uuid, t.climb_uuid)
      AND bcs.board_type = t.board_type
      AND bcs.angle = t.angle
    -- The board the tick was logged against, so renderBoard can draw the climb
    -- on the wall it was actually climbed on.
    LEFT JOIN user_boards ub ON ub.id = t.board_id
    -- Boardsesh grade join. Single source of truth: boardseshGradeTickJoin in
    -- ../shared/sql-expressions.ts, given this query's short aliases (t/bcg/bca).
    LEFT JOIN board_climb_grades bcg
      ON ${boardseshGradeTickJoin({ ticks: 't', grades: 'bcg', aliases: 'bca' })}
    WHERE ranked.rank = 1
  `);

  const rows = rowsFromResult<TickHighlightRow & { coMemberVisible: boolean }>(result);
  const ownerBoardsByUserId = await fetchOwnerBoards(rows.map((row) => row.userId));
  const highlights = new Map<string, SessionFeedTickHighlight>();
  for (const row of rows) {
    if (!row.group_id) {
      continue;
    }
    highlights.set(row.group_id, mapTickHighlightRow(row, ownerBoardsByUserId.get(row.userId) ?? []));
    if (row.coMemberVisible) {
      coMemberVisible.add(row.group_id);
    }
  }
  return { highlights, coMemberVisible };
}

async function fetchDailyGradeDistributionBatch(
  dailyHighlightKeys: DailyHighlightKey[],
  { boardIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<Map<string, SessionGradeDistributionItem[]>> {
  if (dailyHighlightKeys.length === 0) {
    return new Map();
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);

  const valuesSql = sql.join(
    dailyHighlightKeys.map((key) => sql`(${key.sessionId}, ${key.userId}, ${key.day}::date)`),
    sql`, `,
  );

  const result = await dbRead.execute(sql`
    WITH keys(session_id, user_id, day) AS (
      VALUES ${valuesSql}
    )
    SELECT
      keys.session_id,
      t.board_type,
      COALESCE(t.difficulty, ROUND(bcs.display_difficulty)::int) AS diff_num,
      COUNT(*) FILTER (WHERE t.status = 'flash')::int AS flash,
      COUNT(*) FILTER (WHERE t.status = 'send')::int AS send,
      (
        COALESCE(SUM(GREATEST(t.attempt_count - 1, 0)) FILTER (WHERE t.status = 'send'), 0)
        + COALESCE(SUM(t.attempt_count) FILTER (WHERE t.status = 'attempt'), 0)
      )::int AS attempt
    FROM keys
    INNER JOIN boardsesh_ticks t
      ON t.user_id = keys.user_id
      AND t.climbed_at::date = keys.day
      AND ${dailyCardTickSql('t', viewerUserId)}
    LEFT JOIN board_climb_aliases bca ON bca.board_type = t.board_type AND bca.alias_uuid = t.climb_uuid
    LEFT JOIN board_climb_stats bcs
      ON bcs.climb_uuid = COALESCE(bca.canonical_uuid, t.climb_uuid)
      AND bcs.board_type = t.board_type
      AND bcs.angle = t.angle
    WHERE COALESCE(t.difficulty, ROUND(bcs.display_difficulty)::int) IS NOT NULL
      ${batchTickFilter}
    GROUP BY keys.session_id, t.board_type, diff_num
    ORDER BY diff_num DESC
  `);

  return foldGradeDistributionRows(rowsFromResult<GradeDistributionRow>(result));
}

/**
 * The board a clip was filmed on is named only to people who may see that
 * board; the clip itself follows its author. One query for every clip given.
 */
async function blankHiddenBetaBoards<T extends { boardId: number | null }>(
  rows: readonly T[],
  viewerUserId: string | null | undefined,
): Promise<T[]> {
  const visible = await visibleBoardIdentityIds(
    rows.map((row) => row.boardId),
    viewerUserId,
  );
  return rows.map((row) => (row.boardId == null || visible.has(row.boardId) ? row : { ...row, boardId: null }));
}

function mapBetaLinkRow(row: BetaLinkRow): BetaLinksGqlRow {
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
 * Batch-fetch beta videos attached to the SESSION'S OWN ticks, for the
 * session-detail beta carousel.
 *
 * Runs ONE query against board_beta_links filtered by `tick_uuid IN (<the
 * session's tick uuids>)` — the direct beta↔tick link added in migration
 * `0128_direct_beta_tick_links.sql`. Because a beta link's `tick_uuid` resolves
 * to exactly one ascent (one user, one session), this returns ONLY the clips the
 * session's own climbers attached to their sends here — not every community clip
 * for the climbs. `board_beta_links_tick_uuid_unique` means at most one clip per
 * tick. Keeps the is_listed + KayaClimb gates.
 *
 * Returns a Map keyed by `tickUuid`, so each tick reads an O(1) entry. The
 * carousel attributes each clip to the participant who logged that tick.
 *
 * Community beta (every shareable clip for a climb, regardless of who posted it)
 * is intentionally NOT surfaced here — it lives on the climb's play-drawer beta
 * list, where "all the beta for this climb" is the correct scope.
 */
async function fetchBetaLinksByTick(
  tickUuids: string[],
  viewerUserId: string | null | undefined,
): Promise<Map<string, BetaLinksGqlRow[]>> {
  const map = new Map<string, BetaLinksGqlRow[]>();
  if (tickUuids.length === 0) {
    return map;
  }

  const betaRows = await dbRead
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

async function fetchFeaturedBetaBatch(
  sessionIds: string[],
  dailyHighlightKeys: DailyHighlightKey[],
  filterOptions: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<Map<string, SessionFeedBetaHighlight>> {
  const [sessionBetaRows, dailyBetaRows] = await Promise.all([
    fetchSessionFeaturedBetaRows(sessionIds, filterOptions, viewerUserId),
    fetchDailyFeaturedBetaRows(dailyHighlightKeys, filterOptions, viewerUserId),
  ]);
  const betaRows = await blankHiddenBetaBoards([...sessionBetaRows, ...dailyBetaRows], viewerUserId);
  if (betaRows.length === 0) {
    return new Map();
  }

  const tickHighlights = await fetchTickHighlightsByUuid(
    [...new Set(betaRows.map((row) => row.tickUuid))],
    viewerUserId,
    filterOptions.snapshotAt,
  );
  const map = new Map<string, SessionFeedBetaHighlight>();
  for (const row of betaRows) {
    const tick = tickHighlights.get(row.tickUuid);
    if (!tick) {
      continue;
    }
    map.set(row.groupId, { tick, betaLink: mapBetaLinkRow(row) });
  }
  return map;
}

function betaCandidateJoinSql() {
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
          AND bl.created_by_user_id = t.user_id
          AND (bl.angle IS NULL OR bl.angle = t.angle)
        )
      )
      AND bl.is_listed IS TRUE
      AND bl.link !~* '^https?://([a-z0-9-]+\\.)*kayaclimb\\.com/'
  `;
}

function betaCandidateRankSql(partitionExpression: SQL) {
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

async function fetchSessionFeaturedBetaRows(
  sessionIds: string[],
  { boardIdFilter, userIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<FeaturedBetaRow[]> {
  if (sessionIds.length === 0) {
    return [];
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);
  const batchUserFilter = userIdFilter !== null ? sql`AND t.user_id = ${userIdFilter}` : sql``;

  const result = await dbRead.execute(sql`
    WITH ranked AS (
      SELECT
        t.session_id AS "groupId",
        t.uuid AS "tickUuid",
        bl.climb_uuid AS "climbUuid",
        bl.link,
        bl.foreign_username AS "foreignUsername",
        bl.angle,
        bl.thumbnail,
        bl.is_listed AS "isListed",
        bl.created_at AS "createdAt",
        bl.tick_uuid AS "betaLinkTickUuid",
        bl.board_id AS "boardId",
        ${betaCandidateRankSql(sql`t.session_id`)}
      FROM boardsesh_ticks t
      ${betaCandidateJoinSql()}
      LEFT JOIN board_climb_aliases bca_beta ON bca_beta.board_type = t.board_type AND bca_beta.alias_uuid = t.climb_uuid
      LEFT JOIN board_climb_stats bcs_beta
        ON bcs_beta.climb_uuid = COALESCE(bca_beta.canonical_uuid, t.climb_uuid)
        AND bcs_beta.board_type = t.board_type
        AND bcs_beta.angle = t.angle
      WHERE t.session_id IN ${sql`(${sql.join(
        sessionIds.map((id) => sql`${id}`),
        sql`, `,
      )})`}
        ${batchTickFilter}
        ${batchUserFilter}
        AND t.status IN ('flash', 'send')
        -- The row carries the beta link's url and climb uuid, so a link on a
        -- spray climb the viewer cannot see is not a candidate.
        AND ${sprayTickVisibleSql('t', viewerUserId)}
    )
    SELECT *
    FROM ranked
    WHERE rank = 1
  `);

  return featuredBetaRowsFromResult(result);
}

async function fetchDailyFeaturedBetaRows(
  dailyHighlightKeys: DailyHighlightKey[],
  { boardIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerUserId: string | null | undefined,
): Promise<FeaturedBetaRow[]> {
  if (dailyHighlightKeys.length === 0) {
    return [];
  }

  const batchTickFilter = tickScopeFilter(boardIdFilter, snapshotAt);
  const valuesSql = sql.join(
    dailyHighlightKeys.map((key) => sql`(${key.sessionId}, ${key.userId}, ${key.day}::date)`),
    sql`, `,
  );

  const result = await dbRead.execute(sql`
    WITH keys(session_id, user_id, day) AS (
      VALUES ${valuesSql}
    ),
    ranked AS (
      SELECT
        keys.session_id AS "groupId",
        t.uuid AS "tickUuid",
        bl.climb_uuid AS "climbUuid",
        bl.link,
        bl.foreign_username AS "foreignUsername",
        bl.angle,
        bl.thumbnail,
        bl.is_listed AS "isListed",
        bl.created_at AS "createdAt",
        bl.tick_uuid AS "betaLinkTickUuid",
        bl.board_id AS "boardId",
        ${betaCandidateRankSql(sql`keys.session_id`)}
      FROM keys
      INNER JOIN boardsesh_ticks t
        ON t.user_id = keys.user_id
        AND t.climbed_at::date = keys.day
        AND ${dailyCardTickSql('t', viewerUserId)}
      ${betaCandidateJoinSql()}
      LEFT JOIN board_climb_aliases bca_beta ON bca_beta.board_type = t.board_type AND bca_beta.alias_uuid = t.climb_uuid
      LEFT JOIN board_climb_stats bcs_beta
        ON bcs_beta.climb_uuid = COALESCE(bca_beta.canonical_uuid, t.climb_uuid)
        AND bcs_beta.board_type = t.board_type
        AND bcs_beta.angle = t.angle
      WHERE t.status IN ('flash', 'send')
        ${batchTickFilter}
        -- Same rule as the session query above.
        AND ${sprayTickVisibleSql('t', viewerUserId)}
    )
    SELECT *
    FROM ranked
    WHERE rank = 1
  `);

  return featuredBetaRowsFromResult(result);
}
