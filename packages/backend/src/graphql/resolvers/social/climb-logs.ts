import { and, countDistinct, desc, eq, inArray, ne, notExists, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { GraphQLError, type GraphQLResolveInfo } from 'graphql';
import type { ClimbLogsInput, ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { userActivityVisibilityCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { isFieldSelected, selectedFieldNames, selectedFieldNamesAt } from '../shared/selected-fields';
import { logSlowRead } from '../shared/slow-read-log';
import { boardClimbRatingsJoinCondition } from '../shared/sql-expressions';
import {
  climbLogBaseSelection,
  climbLogConditions,
  resolveClimbLogUuid,
  sentStatusCondition,
  toClimbLogBase,
} from './climb-log-query';
import { climbLogSocialCounts, NO_CLIMB_LOG_SOCIAL, type ClimbLogSocial } from './climb-log-social';
import { sharedSendsByClimber, SHARED_SENDS_LIST_SIZE } from './shared-sends';
import { ClimbLogsInputSchema } from '../../../validation/schemas';
import { decodeClimbLogsCursor, encodeClimbLogsCursor, type ClimbLogsCursor } from '../../../utils/climb-logs-cursor';
import { logger } from '../../../utils/logger';
import { anonymousOnBoardUserIds } from '../../../services/privacy';
import { anonymousLogAuthorId } from '../../../services/board-session-privacy';

type TicksTable = typeof dbSchema.boardseshTicks;

type ClimbLogFilters = {
  angle?: number | null;
  withNotes?: boolean | null;
  sendsOnly?: boolean | null;
  excludeFollowed?: boolean | null;
  /**
   * Only these climbers, and only while the viewer may see their account at all.
   * The list they come from is cached, so an account that has gone private since
   * is dropped here, along with any log it republished on its own.
   */
  climberIds?: readonly string[];
};

/**
 * The optional filters, as conditions on `ticks`. They go in the SAME array as
 * `climbLogConditions`, so on the one-row-per-climber path they narrow the rows
 * BEFORE the newest one per climber is picked.
 */
function climbLogFilterConditions(
  ticks: TicksTable,
  { angle, withNotes, sendsOnly, excludeFollowed, climberIds }: ClimbLogFilters,
  viewerUserId: string | null,
): SQL[] {
  const conditions: SQL[] = [];
  if (angle != null) {
    conditions.push(eq(ticks.angle, angle));
  }
  if (sendsOnly) {
    conditions.push(sentStatusCondition(ticks));
  }
  // A regex, not btrim: btrim only strips spaces, and a note of newlines or
  // tabs is still no note. A null comment is no match.
  if (withNotes) {
    conditions.push(sql`${ticks.comment} ~ '\\S'`);
  }
  if (climberIds) {
    conditions.push(
      inArray(ticks.userId, [...climberIds]),
      userActivityVisibilityCondition(ticks.userId, viewerUserId),
    );
  }
  // Needs somebody to exclude FOR: an anonymous caller follows nobody and has
  // no logs of their own, so the flag does nothing for them.
  if (excludeFollowed && viewerUserId) {
    conditions.push(
      ne(ticks.userId, viewerUserId),
      notExists(
        db
          .select({ one: sql`1` })
          .from(dbSchema.userFollows)
          .where(
            and(eq(dbSchema.userFollows.followerId, viewerUserId), eq(dbSchema.userFollows.followingId, ticks.userId)),
          ),
      ),
    );
  }
  return conditions;
}

/**
 * Rows strictly after the cursor in `(climbed_at desc, id desc)` order, as one
 * row comparison. Both values are bound as text and cast, so neither goes
 * through a driver type guess: the timestamp stays the string the column gave
 * back and the id never becomes a JS number.
 */
function afterCursor(climbedAt: AnyColumn, id: AnyColumn, cursor: ClimbLogsCursor | null): SQL | undefined {
  if (!cursor) {
    return undefined;
  }
  return sql`(${climbedAt}, ${id}) < (${cursor.climbedAt}::timestamp, ${cursor.id.toString()}::bigint)`;
}

type ClimbLogsQueryArgs = {
  boardType: string;
  /** From `resolveClimbLogUuid`, not the caller's raw input. */
  canonicalClimbUuid: string;
  /** Null for an anonymous caller, never a hopeful id. */
  viewerUserId: string | null;
  filters: ClimbLogFilters;
  latestPerClimber: boolean;
  limit: number;
  cursor: ClimbLogsCursor | null;
};

/**
 * The one statement behind a page of `climbLogs`, asking for `limit + 1` rows
 * so the caller can tell whether another page exists.
 *
 * Exported unexecuted so its SQL can be read without a database: by
 * `climb-logs-sql.test.ts`, which checks where the privacy predicate sits on
 * each path, and by anyone running EXPLAIN on it.
 */
export function buildClimbLogsQuery({
  boardType,
  canonicalClimbUuid,
  viewerUserId,
  filters,
  latestPerClimber,
  limit,
  cursor,
}: ClimbLogsQueryArgs) {
  const ticks = dbSchema.boardseshTicks;

  // Board, climb, Aurora's duplicate rows and spray-wall visibility come from
  // climb-log-query.ts, the one copy of those rules. The filters ride in the
  // same array.
  const conditionsOn = (table: TicksTable): SQL[] => [
    ...climbLogConditions({ boardType, canonicalClimbUuid, viewerUserId, ticks: table }),
    ...climbLogFilterConditions(table, filters, viewerUserId),
  ];

  // On both paths, names, avatars and the synced-rating fallback are joined on
  // the page of rows only, never on every log of the climb.
  if (!latestPerClimber) {
    return db
      .select(climbLogBaseSelection)
      .from(ticks)
      .innerJoin(dbSchema.users, eq(ticks.userId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(ticks.userId, dbSchema.userProfiles.userId))
      .leftJoin(dbSchema.boardClimbRatings, boardClimbRatingsJoinCondition)
      .where(and(...conditionsOn(ticks), afterCursor(ticks.climbedAt, ticks.id, cursor)))
      .orderBy(desc(ticks.climbedAt), desc(ticks.id))
      .limit(limit + 1);
  }

  // Rank each climber's logs newest first. The privacy and twin filters sit
  // INSIDE the window's WHERE, so a hidden or duplicate row can neither be
  // picked nor push a climber's real newest log out.
  const rankedLog = aliasedTable(ticks, 'ranked_log');
  const ranked = db
    .select({
      id: rankedLog.id,
      climbedAt: rankedLog.climbedAt,
      climberRank:
        sql<number>`row_number() over (partition by ${rankedLog.userId} order by ${rankedLog.climbedAt} desc, ${rankedLog.id} desc)`.as(
          'climber_rank',
        ),
    })
    .from(rankedLog)
    .where(and(...conditionsOn(rankedLog)))
    .as('ranked');

  // The cursor is applied AFTER the pick. Inside the window it would promote a
  // climber's older log once their newest fell before the cursor, and return
  // them twice.
  const page = db
    .select({ id: ranked.id })
    .from(ranked)
    .where(and(eq(ranked.climberRank, 1), afterCursor(ranked.climbedAt, ranked.id, cursor)))
    .orderBy(desc(ranked.climbedAt), desc(ranked.id))
    .limit(limit + 1)
    .as('page');

  return db
    .select(climbLogBaseSelection)
    .from(ticks)
    .innerJoin(page, eq(page.id, ticks.id))
    .innerJoin(dbSchema.users, eq(ticks.userId, dbSchema.users.id))
    .leftJoin(dbSchema.userProfiles, eq(ticks.userId, dbSchema.userProfiles.userId))
    .leftJoin(dbSchema.boardClimbRatings, boardClimbRatingsJoinCondition)
    .orderBy(desc(ticks.climbedAt), desc(ticks.id));
}

/**
 * How long the climber count may take. It reads every log on the climb, where
 * the page beside it stops at one page.
 */
const CLIMBER_COUNT_TIMEOUT_MS = 2_000;

/**
 * How many climbers have a log on this climb that the viewer may read and that
 * passes the filters. Null when the count failed or ran out of time: the logs
 * must load without it.
 */
async function countClimbLogClimbers({
  boardType,
  canonicalClimbUuid,
  viewerUserId,
  filters,
}: Pick<ClimbLogsQueryArgs, 'boardType' | 'canonicalClimbUuid' | 'viewerUserId' | 'filters'>): Promise<number | null> {
  const ticks = dbSchema.boardseshTicks;
  try {
    const [row] = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('statement_timeout', ${String(CLIMBER_COUNT_TIMEOUT_MS)}, true)`);
      return tx
        .select({ climbers: countDistinct(ticks.userId) })
        .from(ticks)
        .where(
          and(
            ...climbLogConditions({ boardType, canonicalClimbUuid, viewerUserId, ticks }),
            ...climbLogFilterConditions(ticks, filters, viewerUserId),
          ),
        );
    });
    return Number(row?.climbers ?? 0);
  } catch (error) {
    logger.error('[climbLogs] climber count failed:', error);
    return null;
  }
}

/**
 * The climbers on this climb who share sends with the viewer, most first, one
 * newest log each. The ranking comes from the viewer's cached list, so this
 * reads only the climb's own logs. Ties go to the newer log.
 */
async function readLogsLikeMe(
  args: Omit<ClimbLogsQueryArgs, 'cursor' | 'latestPerClimber' | 'viewerUserId'> & { viewerUserId: string },
) {
  const sharedSends = await sharedSendsByClimber(args.viewerUserId, args.boardType);
  if (sharedSends.size === 0) {
    return { rows: [], sharedSends };
  }
  const rows = await buildClimbLogsQuery({
    ...args,
    filters: { ...args.filters, climberIds: [...sharedSends.keys()] },
    latestPerClimber: true,
    // Every listed climber on this climb: the order is not the query's.
    limit: SHARED_SENDS_LIST_SIZE,
    cursor: null,
  });
  const sharedWith = (row: (typeof rows)[number]) => sharedSends.get(row.tick.userId) ?? 0;
  // `sort` is stable, and the rows arrive newest first.
  return { rows: rows.sort((left, right) => sharedWith(right) - sharedWith(left)).slice(0, args.limit), sharedSends };
}

/** The rows of one answer. `sharedSends` is null unless they were ranked by it. */
async function readClimbLogRows(args: ClimbLogsQueryArgs, likeMe: boolean) {
  if (!likeMe) {
    return { rows: await buildClimbLogsQuery(args), sharedSends: null };
  }
  const { viewerUserId } = args;
  // Nobody to be like: a signed-out caller has no sends.
  if (!viewerUserId) {
    return { rows: [], sharedSends: null };
  }
  try {
    return await readLogsLikeMe({ ...args, viewerUserId });
  } catch (error) {
    // An extra section: a client may ask for it beside the climb's logs, and
    // those must load without it.
    logger.error('[climbLogs] likeMe read failed:', error);
    return { rows: [], sharedSends: null };
  }
}

/**
 * A spray-wall climb's logs are board-facing: the wall is a board, and a
 * climber who stays anonymous on boards they don't own is unnamed on its logs
 * when it is not theirs. A catalogue climb (Kilter and the rest) belongs to no
 * one board, so its logs follow the account alone. A wall that is gone counts
 * as not theirs.
 */
async function anonymousSprayWallClimbers(
  boardType: string,
  climbUuid: string,
  userIds: readonly string[],
  viewerUserId: string | null,
): Promise<ReadonlySet<string>> {
  if (boardType !== 'spray' || userIds.length === 0) {
    return new Set();
  }
  const [wall] = await db
    .select({ boardId: dbSchema.userBoards.id })
    .from(dbSchema.boardClimbs)
    .innerJoin(dbSchema.sprayWalls, eq(dbSchema.sprayWalls.layoutId, dbSchema.boardClimbs.layoutId))
    .innerJoin(dbSchema.userBoards, eq(dbSchema.userBoards.uuid, dbSchema.sprayWalls.boardUuid))
    .where(and(eq(dbSchema.boardClimbs.boardType, 'spray'), eq(dbSchema.boardClimbs.uuid, climbUuid)))
    .limit(1);
  return anonymousOnBoardUserIds(userIds, { boardId: wall ? Number(wall.boardId) : null }, viewerUserId);
}

export const climbLogsQueries = {
  /**
   * Everyone's logs on one climb, newest first, one page at a time. Public:
   * signing in only widens which spray walls are visible and lets
   * `excludeFollowed` work.
   *
   * Every answer with nothing to show is the same answer. A spray climb on a
   * wall the caller cannot see, an unknown climb and a board type the uuid does
   * not belong to all return an empty page, never an error, so a private wall
   * is not observable through the shape of the response.
   */
  climbLogs: async (
    _: unknown,
    { input }: { input: ClimbLogsInput },
    ctx: ConnectionContext,
    info?: GraphQLResolveInfo,
  ) => {
    const validatedInput = validateInput(ClimbLogsInputSchema, input, 'input');
    await applyRateLimit(ctx, 60, 'climbLogs');

    // Outside the try block: a cursor nobody can decode is the caller's
    // mistake, not a DB error, and it must not quietly restart at page one.
    // Nullish, not falsy: an empty string is a cursor the caller sent, and it
    // decodes to nothing like any other broken one.
    const likeMe = validatedInput.likeMe === true;
    const hasCursor = !likeMe && validatedInput.cursor != null;
    const cursor = hasCursor ? decodeClimbLogsCursor(validatedInput.cursor ?? '') : null;
    if (hasCursor && !cursor) {
      throw new GraphQLError('Invalid cursor', { extensions: { code: 'BAD_USER_INPUT' } });
    }

    // Null unless the request really is signed in. The privacy predicate reads
    // this, so a stale id on an unauthenticated context must not reach it.
    const viewerUserId = ctx.isAuthenticated ? (ctx.userId ?? null) : null;
    const { boardType, limit } = validatedInput;

    const startedAt = performance.now();
    try {
      // The climb's canonical uuid, so logs stored under a uuid that was
      // deduplicated into this climb are found too.
      const canonicalClimbUuid = await resolveClimbLogUuid(boardType, validatedInput.climbUuid);
      const query = { boardType, canonicalClimbUuid, viewerUserId, filters: validatedInput, limit };
      const wantsClimberCount = !likeMe && !hasCursor && isFieldSelected(selectedFieldNames(info), 'climberCount');
      const [{ rows, sharedSends }, climberCount] = await Promise.all([
        readClimbLogRows({ ...query, latestPerClimber: validatedInput.latestPerClimber === true, cursor }, likeMe),
        wantsClimberCount ? countClimbLogClimbers(query) : null,
      ]);

      logSlowRead('climbLogs', startedAt, {
        boardType,
        climbUuid: canonicalClimbUuid,
        latestPerClimber: validatedInput.latestPerClimber === true,
        likeMe,
        paged: hasCursor,
        rows: rows.length,
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastTick = pageRows.at(-1)?.tick;
      const [anonymous, social] = await Promise.all([
        anonymousSprayWallClimbers(
          boardType,
          canonicalClimbUuid,
          pageRows.map((row) => row.tick.userId),
          viewerUserId,
        ),
        climbLogSocialCounts(
          pageRows.map((row) => row.tick.uuid),
          viewerUserId,
          selectedFieldNamesAt(info, ['items']),
        ).catch((error: unknown) => {
          // Logs without their likes beat no logs.
          logger.error('[climbLogs] likes and replies failed:', error);
          return new Map<string, ClimbLogSocial>();
        }),
      ]);

      return {
        items: pageRows.map((row) => {
          // `isBenchmark` is part of the base mapper and not of ClimbLogItem.
          const { isBenchmark: _isBenchmark, ...item } = toClimbLogBase(row);
          // Retired with revision history: null hides an older app's "Earlier
          // version" tag (docs/product/spray-walls.md, "What an older app gets back").
          const log = {
            ...item,
            climbCurrentRevision: null,
            ...(social.get(row.tick.uuid) ?? NO_CLIMB_LOG_SOCIAL),
            sharedSends: sharedSends?.get(row.tick.userId) ?? null,
          };
          return anonymous.has(row.tick.userId)
            ? {
                ...log,
                userId: anonymousLogAuthorId(row.tick.uuid),
                userDisplayName: undefined,
                userAvatarUrl: undefined,
                comment: '',
              }
            : log;
        }),
        cursor: hasMore && lastTick ? encodeClimbLogsCursor({ climbedAt: lastTick.climbedAt, id: lastTick.id }) : null,
        hasMore,
        climberCount,
      };
    } catch (err) {
      // A read that timed out is the slowest read there is.
      logSlowRead('climbLogs', startedAt, { boardType, climbUuid: validatedInput.climbUuid, failed: true });
      logger.error('[climbLogs] DB error:', err);
      throw err;
    }
  },
};
