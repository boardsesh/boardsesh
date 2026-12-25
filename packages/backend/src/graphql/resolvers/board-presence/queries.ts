import { getGradeColor } from '@boardsesh/board-constants';
import { isAuroraBoardName } from '@boardsesh/aurora-sync/api';
import { BOARD_HISTORY_WINDOW_MS, filterRecentBoardHistory, isNativeBoardClimb } from '@boardsesh/board-presence';
import { supportsLayerOverlapFiltering } from '@boardsesh/board-config';
import { withRecentSenderBoardContext } from '../shared/board-session-privacy';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { redactBoardClimbs, redactBoardStats, redactBoardHolder } from '../../../services/board-session-privacy';
import { visibleActivityUserIds } from '../../../services/privacy';
import { and, asc, desc, eq, gte, inArray, isNull, lt, max, or } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type {
  BoardClimbRecentSender,
  ConnectionContext,
  BoardPresenceClimb,
  BoardPresenceStats,
  BoardConnectionHolder,
  BoardLayersSnapshot,
} from '@boardsesh/shared-schema';
import { resolveCanonicalClimbUuid } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { pubsub } from '../../../pubsub/index';
import { readBoardHistoryPage, readMergedRecentHistory } from '../../../services/board-history';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { BoardClimbRecentSendersArgsSchema, BoardPresenceClimbGradesArgsSchema } from '../../../validation/schemas';
import { readBoardPresenceClimbGrades } from '../../../services/board-presence-climb-grades';
import { RECENT_CLIMB_SENDERS_FETCH_LIMIT, toRecentSenders } from './recent-senders';
import {
  assertAnonReadableBoard,
  requireActiveBoardWithVisibilityById,
  requireReadablePresenceBoard,
  resolveBoardHolder,
} from './shared';
import { assertSprayBoardIsReadable, readViewerIdForBoard } from '../climbs/spray-read-access';
import { computeBoardPresenceStats, getCachedBoardPresenceStats, setCachedBoardPresenceStats } from './stats';

export const boardPresenceQueries = {
  boardPresenceClimbGrades: async (
    _: unknown,
    {
      boardId,
      boardUuid,
      angle,
      climbUuids,
    }: { boardId: number; boardUuid?: string | null; angle: number; climbUuids: string[] },
    ctx: ConnectionContext,
  ) => {
    await applyRateLimit(ctx, 60, 'boardPresenceClimbGrades');
    const board = await requireActiveBoardWithVisibilityById(boardId);
    const readerId = await readViewerIdForBoard(ctx, board);
    await assertAnonReadableBoard(board, readerId, boardUuid);
    await assertSprayBoardIsReadable(board, readerId, boardUuid, db);
    const validated = validateInput(
      BoardPresenceClimbGradesArgsSchema,
      { boardType: board.boardType, angle, climbUuids },
      'boardPresenceClimbGrades',
    );
    return readBoardPresenceClimbGrades(board, validated.angle, validated.climbUuids);
  },
  boardRecentHistory: async (
    _: unknown,
    {
      boardId,
      boardUuid,
      includeAurora,
    }: { boardId: number; boardUuid?: string | null; includeAurora?: boolean | null },
    ctx: ConnectionContext,
  ) => {
    await applyRateLimit(ctx, 60, 'boardRecentHistory');
    const board = await requireActiveBoardWithVisibilityById(boardId);
    // The backfill half of boardNowPlaying, so it reads the same way: a wall
    // device's key reads as its owner on the owner's own board, names stay as a
    // signed-out viewer sees them.
    const readerId = await readViewerIdForBoard(ctx, board);
    await assertAnonReadableBoard(board, readerId, boardUuid);
    await assertSprayBoardIsReadable(board, readerId, boardUuid, db);
    return redactBoardClimbs(
      await readMergedRecentHistory(
        boardId,
        includeAurora === true && board.boardType !== 'kilter' && isAuroraBoardName(board.boardType),
      ),
      ctx.userId,
      boardId,
      boardUuid,
      readerId,
    );
  },
  boardHistoryPage: async (
    _: unknown,
    {
      boardId,
      boardUuid,
      limit,
      before,
      includeAurora,
    }: {
      boardId: number;
      boardUuid?: string | null;
      limit?: number | null;
      before?: string | null;
      includeAurora?: boolean | null;
    },
    ctx: ConnectionContext,
  ) => {
    await applyRateLimit(ctx, 60, 'boardHistoryPage');
    const board = await requireActiveBoardWithVisibilityById(boardId);
    await assertAnonReadableBoard(board, ctx.userId, boardUuid);
    await assertSprayBoardIsReadable(board, ctx.userId, boardUuid, db);
    const page = await readBoardHistoryPage(boardId, limit ?? 50, before, includeAurora === true);
    return { ...page, entries: await redactBoardClimbs(page.entries, ctx.userId, boardId, boardUuid) };
  },
  /**
   * Backfill the recent "now on the wall" history for a board from the Redis
   * FIFO (last ~50, 1-week window). Used by late joiners before the live
   * `boardNowPlaying` subscription takes over. Empty without Redis.
   *
   * Auth-optional: this is the backfill half of the live "now on the wall" feed,
   * which anonymous viewers are first-class for (same surface as
   * `boardNowPlaying` / `boardConnection`). Rate-limited and bounded to an
   * existing board; reads only the shared live feed, never private data.
   */
  boardRecentClimbs: async (
    _: unknown,
    { boardId, boardUuid }: { boardId: number; boardUuid?: string | null },
    ctx: ConnectionContext,
  ): Promise<BoardPresenceClimb[]> => {
    await applyRateLimit(ctx, 60, 'boardRecentClimbs');
    // One by-id lookup covers both the existence check and the uuid the board
    // gate below reads the policy by. The id alone is the no-link reading; an
    // Unlisted board's backfill needs its uuid as well (`boardUuid`).
    const visibilityBoard = await requireActiveBoardWithVisibilityById(boardId);
    // A wall device's key reads as its owner on the owner's own board
    // (readViewerIdForBoard), so a device on a private wall gets the current climb
    // on connect. Names stay on ctx.userId.
    const readerId = await readViewerIdForBoard(ctx, visibilityBoard);
    await assertAnonReadableBoard(visibilityBoard, readerId, boardUuid);
    // The anon gate above waves every authenticated caller through; a spray wall is
    // somebody's home and needs the wall's own rule. See assertSprayBoardIsReadable.
    await assertSprayBoardIsReadable(visibilityBoard, readerId, boardUuid, db);
    return redactBoardClimbs(
      filterRecentBoardHistory(
        (await pubsub.getRecentBoardClimbs(String(boardId))).filter(isNativeBoardClimb),
        Date.now(),
      ),
      ctx.userId,
      boardId,
      boardUuid,
      readerId,
    );
  },

  /**
   * Last seven days of what was pushed to a board, from `board_climb_events`.
   * Newest sequence first, keyset-paged via
   * `before`: an opaque cursor that is the `seq` of the last row of the
   * previous page.
   *
   * Ordering and the cursor are both on `seq`, which is unique and monotonic
   * per board (`board_climb_events_board_seq_unique`). That makes paging
   * tie-free — ordering by the second-granular `confirmedAt` could put several
   * rows at the same timestamp, where a `confirmedAt`-only cursor would repeat
   * or skip rows across pages.
   *
   * Intentionally public: a board's send log is shared, leaderboard-style data,
   * so any authenticated user may read any active board's history (no
   * membership check). Proof-of-presence gates *writes* (see reportBoardClimb),
   * not reads. `boardRecentClimbs` is the hot 1-week cache for the same data.
   *
   * Auth-optional: anonymous viewers read this same shared history for
   * public / system-shared boards (same gate as `boardRecentClimbs` /
   * `boardConnection`); a private board is masked as NOT_FOUND for them, same
   * as a nonexistent board.
   */
  boardHistory: async (
    _: unknown,
    {
      boardId,
      boardUuid,
      limit,
      before,
    }: { boardId: number; boardUuid?: string | null; limit?: number | null; before?: string | null },
    ctx: ConnectionContext,
  ): Promise<BoardPresenceClimb[]> => {
    await applyRateLimit(ctx, 60, 'boardHistory');
    // One by-id lookup covers both the existence check and the uuid the board
    // gate below reads the policy by. The id alone is the no-link reading; an
    // Unlisted board's history needs its uuid as well (`boardUuid`).
    const visibilityBoard = await requireActiveBoardWithVisibilityById(boardId);
    await assertAnonReadableBoard(visibilityBoard, ctx.userId, boardUuid);
    // The anon gate above waves every authenticated caller through; a spray wall is
    // somebody's home and needs the wall's own rule. See assertSprayBoardIsReadable.
    await assertSprayBoardIsReadable(visibilityBoard, ctx.userId, boardUuid, db);

    // Parse + validate the cursor before it reaches SQL, so a malformed value
    // returns a clean error instead of a leaked Postgres parse error. Trim
    // first and require digits only: `Number()` coerces whitespace/odd inputs
    // (" " -> 0, "1e3" -> 1000, "0x10" -> 16), which would silently return a
    // wrong/empty page. A blank/whitespace cursor is treated as "no cursor".
    let beforeSeq: number | null = null;
    const trimmedCursor = before?.trim();
    if (trimmedCursor) {
      if (!/^\d+$/.test(trimmedCursor)) {
        throw new GraphQLError('Invalid history cursor', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      beforeSeq = Number(trimmedCursor);
    }

    const cappedLimit = Math.min(Math.max(limit ?? 50, 1), 100);
    const boardMatch = and(
      eq(dbSchema.boardClimbEvents.boardId, boardId),
      eq(dbSchema.boardClimbEvents.source, 'boardsesh'),
      gte(dbSchema.boardClimbEvents.confirmedAt, new Date(Date.now() - BOARD_HISTORY_WINDOW_MS).toISOString()),
    );
    // Join the sender (nullable — a user can be deleted, leaving userId null) so
    // history rows carry the same display identity + profile link as the live
    // feed. Profile fields win over the auth-account name/image, matching the
    // attribution precedence in reportBoardClimb.
    const rows = await db
      .select({
        climbUuid: dbSchema.boardClimbEvents.climbUuid,
        name: dbSchema.boardClimbEvents.name,
        grade: dbSchema.boardClimbEvents.grade,
        frames: dbSchema.boardClimbEvents.frames,
        angle: dbSchema.boardClimbEvents.angle,
        setter: dbSchema.boardClimbEvents.setter,
        confirmedAt: dbSchema.boardClimbEvents.confirmedAt,
        seq: dbSchema.boardClimbEvents.seq,
        sentByUserId: dbSchema.boardClimbEvents.userId,
        senderName: dbSchema.users.name,
        senderImage: dbSchema.users.image,
        profileDisplayName: dbSchema.userProfiles.displayName,
        profileAvatarUrl: dbSchema.userProfiles.avatarUrl,
      })
      .from(dbSchema.boardClimbEvents)
      .leftJoin(dbSchema.users, eq(dbSchema.boardClimbEvents.userId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardClimbEvents.userId, dbSchema.userProfiles.userId))
      .where(beforeSeq !== null ? and(boardMatch, lt(dbSchema.boardClimbEvents.seq, beforeSeq)) : boardMatch)
      .orderBy(desc(dbSchema.boardClimbEvents.seq))
      .limit(cappedLimit);

    return redactBoardClimbs(
      rows.map((row) => ({
        climbUuid: row.climbUuid,
        queueItemUuid: null,
        name: row.name,
        grade: row.grade,
        gradeColor: getGradeColor(row.grade) ?? null,
        frames: row.frames,
        angle: row.angle,
        setter: row.setter,
        sentByDisplayName: row.profileDisplayName ?? row.senderName ?? null,
        sentByAvatarUrl: row.profileAvatarUrl ?? row.senderImage ?? null,
        sentByUserId: row.sentByUserId ?? null,
        sentAt: row.confirmedAt,
        seq: Number(row.seq),
      })),
      ctx.userId,
      boardId,
      boardUuid,
    );
  },

  /**
   * The latest successful climbers for one climb on this physical wall.
   * "Recent" is deliberately a fixed, newest-first distinct-user cap rather
   * than a time window: a quiet wall still shows useful history, while the
   * response and avatar row stay bounded.
   *
   * Ticks can retain an Aurora/Kilter alias UUID after catalog deduplication,
   * so resolve the requested climb to its canonical UUID and include every
   * known alias. Angle is exact; mirror is intentionally not filtered: the
   * sender list is per climb and angle, so a send on either orientation
   * counts, and the query takes no mirror argument.
   */
  boardClimbRecentSenders: async (
    _: unknown,
    {
      boardId,
      boardUuid,
      climbUuid,
      angle,
    }: { boardId: number; boardUuid?: string | null; climbUuid: string; angle: number },
    ctx: ConnectionContext,
  ): Promise<BoardClimbRecentSender[]> => {
    await applyRateLimit(ctx, 60, 'boardClimbRecentSenders');
    const board = await requireActiveBoardWithVisibilityById(boardId);
    await assertAnonReadableBoard(board, ctx.userId, boardUuid);
    await assertSprayBoardIsReadable(board, ctx.userId, boardUuid, db);
    // `boardType` comes from the bound board row, not the client: whether a
    // negative tilt exists at all is a property of the hardware, so the angle
    // bound cannot be checked without it.
    const validated = validateInput(
      BoardClimbRecentSendersArgsSchema,
      { boardType: board.boardType, climbUuid, angle },
      'recent senders',
    );

    const canonicalClimbUuid = await resolveCanonicalClimbUuid(db, board.boardType, validated.climbUuid);
    // The alias fan-out stays a subquery rather than its own round-trip: a
    // merged climb can carry an unbounded number of aliases, and this way the
    // resolver is two DB calls per kiosk refresh instead of three.
    const aliasedClimbUuids = db
      .select({ aliasUuid: dbSchema.boardClimbAliases.aliasUuid })
      .from(dbSchema.boardClimbAliases)
      .where(
        and(
          eq(dbSchema.boardClimbAliases.boardType, board.boardType),
          eq(dbSchema.boardClimbAliases.canonicalUuid, canonicalClimbUuid),
        ),
      );
    const latestSentAt = max(dbSchema.boardseshTicks.climbedAt);
    const rows = await db
      .select({
        userId: dbSchema.boardseshTicks.userId,
        senderName: dbSchema.users.name,
        senderImage: dbSchema.users.image,
        profileDisplayName: dbSchema.userProfiles.displayName,
        profileAvatarUrl: dbSchema.userProfiles.avatarUrl,
        lastSentAt: latestSentAt,
      })
      .from(dbSchema.boardseshTicks)
      .innerJoin(dbSchema.users, eq(dbSchema.boardseshTicks.userId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardseshTicks.userId, dbSchema.userProfiles.userId))
      .where(
        and(
          eq(dbSchema.boardseshTicks.boardId, boardId),
          eq(dbSchema.boardseshTicks.boardType, board.boardType),
          or(
            eq(dbSchema.boardseshTicks.climbUuid, canonicalClimbUuid),
            inArray(dbSchema.boardseshTicks.climbUuid, aliasedClimbUuids),
          ),
          eq(dbSchema.boardseshTicks.angle, validated.angle),
          inArray(dbSchema.boardseshTicks.status, ['flash', 'send']),
          tickPrivacyCondition(ctx.userId),
        ),
      )
      .groupBy(
        dbSchema.boardseshTicks.userId,
        dbSchema.users.name,
        dbSchema.users.image,
        dbSchema.userProfiles.displayName,
        dbSchema.userProfiles.avatarUrl,
      )
      .orderBy(desc(latestSentAt), asc(dbSchema.boardseshTicks.userId))
      .limit(RECENT_CLIMB_SENDERS_FETCH_LIMIT);

    // Each sender is named by their account, and not when they stay anonymous
    // on boards they don't own and this one is not theirs. One query.
    const senders = toRecentSenders(rows);
    const visibleSenders = await visibleActivityUserIds(
      senders.map((sender) => sender.userId),
      ctx.userId,
      { boardId },
    );
    return senders.map((sender) =>
      withRecentSenderBoardContext(
        !sender.userId || visibleSenders.has(sender.userId)
          ? sender
          : { ...sender, userId: null, displayName: null, avatarUrl: null },
        boardId,
      ),
    );
  },

  /**
   * Durable stats for a board's wall feed, derived from `boardsesh_ticks`
   * stamped with this board_id.
   *
   * Includes the representative hardest send so the board sheet can show the
   * climber + climb that established the wall's hardest logged grade.
   *
   * Cached for 60s (`boardsesh:board-stats:v1:{boardId}`, best-effort — a
   * Redis miss or outage just falls through to a fresh compute) since the
   * underlying aggregate scans every tick on the board. Every write path that
   * changes these stats (`saveTick` / `updateTick` / `deleteTick` via
   * `queueBoardStatsPublish`) refreshes the cache within its own debounce
   * window, so a cache hit is never more than ~60s + the debounce stale.
   *
   * Auth-optional: anonymous viewers read these same stats for public /
   * system-shared boards (same gate as `boardHistory` / `boardRecentClimbs`
   * / `boardConnection`); a private board is masked as NOT_FOUND for them,
   * same as a nonexistent board.
   */
  boardPresenceStats: async (
    _: unknown,
    { boardId, boardUuid }: { boardId: number; boardUuid?: string | null },
    ctx: ConnectionContext,
  ): Promise<BoardPresenceStats> => {
    // Multiple gym TVs can sit behind one NAT and reconnect together after a
    // network blip, so this anon-tolerant read gets the higher 60/min budget.
    await applyRateLimit(ctx, 60, 'boardPresenceStats');
    // One by-id lookup covers both the existence check and the uuid the board
    // gate below reads the policy by.
    const board = await requireActiveBoardWithVisibilityById(boardId);
    // The id alone is the no-link reading; an Unlisted board's stats need its uuid.
    await assertAnonReadableBoard(board, ctx.userId, boardUuid);
    await assertSprayBoardIsReadable(board, ctx.userId, boardUuid, db);

    const cached = await getCachedBoardPresenceStats(boardId);
    if (cached) {
      return redactBoardStats(cached, ctx.userId, boardId, boardUuid);
    }

    const stats = await computeBoardPresenceStats(boardId, board.boardType);
    // NX (only-if-absent): this fire-and-forget write races the debounced
    // publish path, which could land a FRESHER snapshot between our compute
    // and this SET — NX keeps that one instead of rolling the cache back;
    // on a true miss it populates the key as before.
    setCachedBoardPresenceStats(boardId, stats, { onlyIfAbsent: true });
    return redactBoardStats(stats, ctx.userId, boardId, boardUuid);
  },

  /**
   * The board's current connection holder (who's connected + writing now), or
   * null when free. Late-joiner initial state before the `boardNowPlaying` /
   * `BoardConnectionChanged` stream warms up. Auth-optional. Display identity is
   * adopted from the newest climb only when that climb was sent by this holder
   * (else just the userId is known); an anonymous holder (a `conn:` emitter) has
   * a null userId and null attribution (clients render a "?").
   */
  boardConnection: async (
    _: unknown,
    { boardId, boardUuid }: { boardId: number; boardUuid?: string | null },
    ctx: ConnectionContext,
  ): Promise<BoardConnectionHolder | null> => {
    // Multiple gym TVs can sit behind one NAT and reconnect together after a
    // network blip, so this anon-tolerant read gets the higher 60/min budget.
    await applyRateLimit(ctx, 60, 'boardConnection');
    // Validates the id and applies the board gate: the no-link reading for the
    // id alone, the link reading when `boardUuid` is this board's own.
    // A spray wall's holder is its climbers' identity, so it also takes the
    // wall's own rule, like every other presence read here (hidden = owner only).
    await requireReadablePresenceBoard(boardId, ctx.userId, boardUuid);
    return redactBoardHolder(await resolveBoardHolder(boardId), ctx.userId, boardId);
  },

  // A wall take grants temporary use of the paired timer. Keep the name out
  // of other climbers' UserBoard records and the public presence stream.
  boardWallTimerName: async (
    _: unknown,
    { boardId, boardUuid }: { boardId: number; boardUuid: string },
    ctx: ConnectionContext,
  ): Promise<string | null> => {
    await applyRateLimit(ctx, 60, 'boardWallTimerName');
    if (!ctx.isAuthenticated || !ctx.userId || !boardUuid) {
      return null;
    }
    const { board } = await requireReadablePresenceBoard(boardId, ctx.userId, boardUuid);
    if (!board || board.boardType === 'spray') {
      return null;
    }
    const { userBoards } = dbSchema;
    const [pairing] = await db
      .select({ timerName: userBoards.timerName })
      .from(userBoards)
      .where(
        and(
          eq(userBoards.id, boardId),
          eq(userBoards.uuid, boardUuid),
          eq(userBoards.litByWallDevice, true),
          isNull(userBoards.deletedAt),
        ),
      )
      .limit(1);

    // Check ownership after the database reads in case the wall changed hands.
    const timerName = pairing?.timerName?.trim();
    if (!timerName || (await pubsub.getBoardWriter(String(boardId))) !== ctx.userId) {
      return null;
    }
    return timerName;
  },

  /** Latest sanitized simultaneous-climb roster for late joiners. */
  boardLayers: async (
    _: unknown,
    { boardId, boardUuid }: { boardId: number; boardUuid?: string | null },
    ctx: ConnectionContext,
  ): Promise<BoardLayersSnapshot | null> => {
    await applyRateLimit(ctx, 60, 'boardLayers');
    const { board } = await requireReadablePresenceBoard(boardId, ctx.userId, boardUuid);
    if (!supportsLayerOverlapFiltering(board?.boardType)) {
      return null;
    }
    return pubsub.getBoardLayers(String(boardId));
  },
};
