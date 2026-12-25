import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import type { GraphQLResolveInfo } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { sprayTickClimbExistsCondition } from '../shared/spray-tick-visibility';
import { commentPrivacyCondition, tickPrivacyCondition } from '../shared/activity-privacy';
import { countComments } from '../shared/comment-counts';
import { requireAuthenticated, applyRateLimit, validateInput, resolveClimbNoMatch } from '../shared/helpers';
import {
  difficultyNameWithFallbackExpr,
  consensusGradeTable,
  consensusGradeJoinCondition,
  boardClimbRatingsJoinCondition,
} from '../shared/sql-expressions';
import { selectedFieldNames, isFieldSelected } from '../shared/selected-fields';
import { logSlowRead } from '../shared/slow-read-log';
import {
  climbLogConditions,
  climbLogBaseSelection,
  resolveClimbLogUuid,
  sentStatusCondition,
  toClimbLogBase,
} from './climb-log-query';
import { FollowingAscentsFeedInputSchema, FollowingClimbAscentsInputSchema } from '../../../validation/schemas';
import { logger } from '../../../utils/logger';

export const socialFeedQueries = {
  /**
   * Get activity feed of ascents from followed users
   * Requires authentication (personalized feed)
   */
  followingAscentsFeed: async (
    _: unknown,
    { input }: { input?: { limit?: number; offset?: number } },
    ctx: ConnectionContext,
  ) => {
    requireAuthenticated(ctx);
    const myUserId = ctx.userId!;

    const validatedInput = validateInput(FollowingAscentsFeedInputSchema, input || {}, 'input');
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // Get the list of users I follow
    const followedUsers = await db
      .select({ followingId: dbSchema.userFollows.followingId })
      .from(dbSchema.userFollows)
      .where(eq(dbSchema.userFollows.followerId, myUserId));

    const followedUserIds = followedUsers.map((f) => f.followingId);

    if (followedUserIds.length === 0) {
      return {
        items: [],
        totalCount: 0,
        hasMore: false,
      };
    }

    // Fetch ticks with user, climb, and grade data
    const results = await db
      .select({
        tick: dbSchema.boardseshTicks,
        userName: dbSchema.users.name,
        userImage: dbSchema.users.image,
        userDisplayName: dbSchema.userProfiles.displayName,
        userAvatarUrl: dbSchema.userProfiles.avatarUrl,
        climbName: dbSchema.boardClimbs.name,
        setterUsername: dbSchema.boardClimbs.setterUsername,
        layoutId: dbSchema.boardClimbs.layoutId,
        frames: dbSchema.boardClimbs.frames,
        difficultyName: difficultyNameWithFallbackExpr,
      })
      .from(dbSchema.boardseshTicks)
      .innerJoin(dbSchema.users, eq(dbSchema.boardseshTicks.userId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardseshTicks.userId, dbSchema.userProfiles.userId))
      // Resolve dedup-merged climbs to their canonical UUID before joining
      // board_climbs / board_climb_stats. A tick may point at an alias UUID that
      // was deduplicated away (no board_climbs row); the alias table maps it to
      // the canonical. Ticks already on a canonical have a self-alias or no alias
      // row, so COALESCE falls back to the tick's own climb_uuid.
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
      .leftJoin(consensusGradeTable, consensusGradeJoinCondition)
      .where(
        and(
          inArray(dbSchema.boardseshTicks.userId, followedUserIds),
          tickPrivacyCondition(myUserId),
          // A community-hidden climb drops out of the feed along with every tick
          // logged on it — the feed is a browse surface. `IS NOT TRUE` rather
          // than `= false` because `board_climbs` is LEFT JOINed here: a tick
          // whose climb row is missing still renders as "Unknown Climb", and
          // `is_hidden = false` would silently drop those too.
          sql`${dbSchema.boardClimbs.isHidden} IS NOT TRUE`,
          // A spray climb is stored `is_listed = true`, so a tick logged on somebody's
          // PRIVATE wall would ride this feed to every follower with the climb's name
          // and frames. A no-op on the other eight board types.
          sprayClimbVisibilityCondition(
            { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
            myUserId,
          ),
          // …and a spray log whose climb was hard-deleted has no wall left to
          // check, so it is nobody's to see but its author's.
          sprayTickClimbExistsCondition(myUserId),
        ),
      )
      .orderBy(desc(dbSchema.boardseshTicks.climbedAt), desc(dbSchema.boardseshTicks.id))
      .limit(limit + 1)
      .offset(offset);

    const hasMore = results.length > limit;
    const resultRows = hasMore ? results.slice(0, limit) : results;

    const items = resultRows.map(
      ({
        tick,
        userName,
        userImage,
        userDisplayName,
        userAvatarUrl,
        climbName,
        setterUsername,
        layoutId,
        frames,
        difficultyName,
      }) => ({
        uuid: tick.uuid,
        userId: tick.userId,
        userDisplayName: userDisplayName || userName || undefined,
        userAvatarUrl: userAvatarUrl || userImage || undefined,
        climbUuid: tick.climbUuid,
        climbName: climbName || 'Unknown Climb',
        setterUsername,
        boardType: tick.boardType,
        layoutId,
        angle: tick.angle,
        isMirror: tick.isMirror ?? false,
        status: tick.status,
        attemptCount: tick.attemptCount,
        quality: tick.quality,
        difficulty: tick.difficulty,
        difficultyName,
        isBenchmark: tick.isBenchmark ?? false,
        comment: tick.comment || '',
        climbedAt: tick.climbedAt,
        frames,
      }),
    );

    return {
      items,
      totalCount: 0, // Intentionally 0 — full COUNT(*) was too expensive. No frontend uses this value.
      hasMore,
    };
  },

  /**
   * Get global activity feed of all recent ascents
   * No authentication required
   */
  globalAscentsFeed: async (
    _: unknown,
    { input }: { input?: { limit?: number; offset?: number } },
    ctx: ConnectionContext,
  ) => {
    const validatedInput = validateInput(FollowingAscentsFeedInputSchema, input || {}, 'input');
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // Fetch ticks with user, climb, and grade data
    const results = await db
      .select({
        tick: dbSchema.boardseshTicks,
        userName: dbSchema.users.name,
        userImage: dbSchema.users.image,
        userDisplayName: dbSchema.userProfiles.displayName,
        userAvatarUrl: dbSchema.userProfiles.avatarUrl,
        climbName: dbSchema.boardClimbs.name,
        setterUsername: dbSchema.boardClimbs.setterUsername,
        layoutId: dbSchema.boardClimbs.layoutId,
        frames: dbSchema.boardClimbs.frames,
        difficultyName: difficultyNameWithFallbackExpr,
      })
      .from(dbSchema.boardseshTicks)
      .innerJoin(dbSchema.users, eq(dbSchema.boardseshTicks.userId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardseshTicks.userId, dbSchema.userProfiles.userId))
      // Resolve dedup-merged climbs to their canonical UUID before joining
      // board_climbs / board_climb_stats. See followingAscentsFeed for rationale.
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
      .leftJoin(consensusGradeTable, consensusGradeJoinCondition)
      // Same hidden-climb rule as `followingAscentsFeed` — see the note there
      // for why this is `IS NOT TRUE` against a LEFT JOIN.
      .where(
        and(
          sql`${dbSchema.boardClimbs.isHidden} IS NOT TRUE`,
          // Same rule as the following-feed above — and this one is the GLOBAL feed,
          // reachable without signing in, so the viewer may be absent entirely.
          sprayClimbVisibilityCondition(
            { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
            ctx?.userId,
          ),
          sprayTickClimbExistsCondition(ctx?.userId),
          tickPrivacyCondition(ctx?.isAuthenticated ? ctx.userId : null),
        ),
      )
      .orderBy(desc(dbSchema.boardseshTicks.climbedAt), desc(dbSchema.boardseshTicks.id))
      .limit(limit + 1)
      .offset(offset);

    const hasMore = results.length > limit;
    const resultRows = hasMore ? results.slice(0, limit) : results;

    const items = resultRows.map(
      ({
        tick,
        userName,
        userImage,
        userDisplayName,
        userAvatarUrl,
        climbName,
        setterUsername,
        layoutId,
        frames,
        difficultyName,
      }) => ({
        uuid: tick.uuid,
        userId: tick.userId,
        userDisplayName: userDisplayName || userName || undefined,
        userAvatarUrl: userAvatarUrl || userImage || undefined,
        climbUuid: tick.climbUuid,
        climbName: climbName || 'Unknown Climb',
        setterUsername,
        boardType: tick.boardType,
        layoutId,
        angle: tick.angle,
        isMirror: tick.isMirror ?? false,
        status: tick.status,
        attemptCount: tick.attemptCount,
        quality: tick.quality,
        difficulty: tick.difficulty,
        difficultyName,
        isBenchmark: tick.isBenchmark ?? false,
        comment: tick.comment || '',
        climbedAt: tick.climbedAt,
        frames,
      }),
    );

    return {
      items,
      totalCount: 0, // Intentionally 0 — full COUNT(*) was too expensive. No frontend uses this value.
      hasMore,
    };
  },

  /**
   * Logs from followed users on one climb: the 100 newest, plus counts that
   * cover all of them. Requires authentication.
   *
   * Every answer that has nothing to show is the same answer. Following nobody,
   * nobody followed having logged it, and a spray climb on a wall the viewer
   * cannot see all return empty items and zero counts, never an error, so a
   * private wall's logs are not observable through the shape of the response.
   */
  followingClimbAscents: async (
    _: unknown,
    { input }: { input: { boardType: string; climbUuid: string } },
    ctx: ConnectionContext,
    info?: GraphQLResolveInfo,
  ) => {
    requireAuthenticated(ctx);
    const myUserId = ctx.userId!;
    // The play drawer asks once per climb the climber settles on, so this has
    // to leave room for swiping through a queue.
    await applyRateLimit(ctx, 120, 'followingClimbAscents');

    const validatedInput = validateInput(FollowingClimbAscentsInputSchema, input, 'input');

    // Cap results to avoid runaway payloads on highly-trafficked climbs. The
    // rows are the newest logs across everyone followed; `summary` is what
    // counts climbers, because it is not bound by this cap.
    const MAX_ITEMS = 100;

    const followedByMe = and(
      eq(dbSchema.userFollows.followingId, dbSchema.boardseshTicks.userId),
      eq(dbSchema.userFollows.followerId, myUserId),
    );

    // A direct call (no resolve info) gets the summary; a document that did not
    // select it skips the aggregate and gets no `summary` key at all.
    const wantsSummary = isFieldSelected(selectedFieldNames(info), 'summary');

    const startedAt = performance.now();
    try {
      // The climb's canonical uuid, so logs stored under a uuid that was
      // deduplicated into this climb are found too.
      const canonicalClimbUuid = await resolveClimbLogUuid(validatedInput.boardType, validatedInput.climbUuid);

      // One conditions array for the rows AND the counts: board, climb, Aurora's
      // duplicate rows, spray-wall visibility. See climb-log-query.ts.
      const conditions = climbLogConditions({
        boardType: validatedInput.boardType,
        canonicalClimbUuid,
        viewerUserId: myUserId,
      });

      const itemsQuery = db
        .select({
          ...climbLogBaseSelection,
          climbName: dbSchema.boardClimbs.name,
          climbCharacteristics: dbSchema.boardClimbs.characteristics,
          climbDescription: dbSchema.boardClimbs.description,
          upvotes: dbSchema.voteCounts.upvotes,
          downvotes: dbSchema.voteCounts.downvotes,
        })
        .from(dbSchema.boardseshTicks)
        .innerJoin(dbSchema.userFollows, followedByMe)
        .innerJoin(dbSchema.users, eq(dbSchema.boardseshTicks.userId, dbSchema.users.id))
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardseshTicks.userId, dbSchema.userProfiles.userId))
        .leftJoin(
          dbSchema.voteCounts,
          and(
            eq(dbSchema.voteCounts.entityType, 'tick'),
            eq(dbSchema.voteCounts.entityId, dbSchema.boardseshTicks.uuid),
          ),
        )
        // Synced-rating fallback for quality — see boardClimbRatingsJoinCondition.
        .leftJoin(dbSchema.boardClimbRatings, boardClimbRatingsJoinCondition)
        // Joined on the canonical uuid, not the tick's own: a log stored under
        // a retired uuid has no climb row of its own, and every row here is the
        // same climb. `uuid` is the primary key, so this never multiplies rows.
        // LEFT, so a climb the catalogue does not have still comes back as
        // "Unknown Climb". (Spray is never alias-expanded, so there the
        // canonical IS the tick's own uuid, the one the privacy predicates check.)
        .leftJoin(
          dbSchema.boardClimbs,
          and(
            eq(dbSchema.boardClimbs.uuid, canonicalClimbUuid),
            eq(dbSchema.boardClimbs.boardType, dbSchema.boardseshTicks.boardType),
          ),
        )
        .where(and(...conditions))
        // `id` breaks ties so two logs with the same timestamp keep one order.
        .orderBy(desc(dbSchema.boardseshTicks.climbedAt), desc(dbSchema.boardseshTicks.id))
        .limit(MAX_ITEMS + 1);

      // Totals and per-angle counts in one statement. The empty grouping set is
      // the top-level pair and yields a row even when nothing matches; the
      // angle set yields one row per angle that has a log.
      const summaryQuery = wantsSummary
        ? db
            .select({
              angle: dbSchema.boardseshTicks.angle,
              isTotal: sql<number>`grouping(${dbSchema.boardseshTicks.angle})::int`,
              climberCount: sql<number>`count(distinct ${dbSchema.boardseshTicks.userId})::int`,
              senderCount: sql<number>`count(distinct ${dbSchema.boardseshTicks.userId}) filter (where ${sentStatusCondition()})::int`,
            })
            .from(dbSchema.boardseshTicks)
            .innerJoin(dbSchema.userFollows, followedByMe)
            .where(and(...conditions))
            .groupBy(sql`grouping sets ((), (${dbSchema.boardseshTicks.angle}))`)
        : null;

      const [rows, summaryRows] = await Promise.all([itemsQuery, summaryQuery]);
      const commentsByTick = await countComments(
        'tick',
        rows.map(({ tick }) => tick.uuid),
        commentPrivacyCondition(myUserId),
      );
      logSlowRead('followingClimbAscents', startedAt, {
        boardType: validatedInput.boardType,
        climbUuid: canonicalClimbUuid,
        withSummary: wantsSummary,
        rows: rows.length,
      });

      const hasMore = rows.length > MAX_ITEMS;
      const items = (hasMore ? rows.slice(0, MAX_ITEMS) : rows).map((row) => ({
        ...toClimbLogBase(row),
        climbName: row.climbName || 'Unknown Climb',
        isNoMatch: resolveClimbNoMatch(row.tick.boardType, row.climbCharacteristics, row.climbDescription),
        // Retired with revision history; null hides an older app's "Earlier version" tag.
        climbCurrentRevision: null,
        upvotes: Number(row.upvotes ?? 0),
        downvotes: Number(row.downvotes ?? 0),
        commentCount: commentsByTick.get(row.tick.uuid) ?? 0,
      }));

      if (!summaryRows) {
        return { items, hasMore };
      }

      const total = summaryRows.find((row) => Number(row.isTotal) === 1);
      const byAngle = summaryRows
        .filter((row) => Number(row.isTotal) !== 1)
        .map((row) => ({
          angle: row.angle,
          climberCount: Number(row.climberCount),
          senderCount: Number(row.senderCount),
        }))
        .sort((first, second) => first.angle - second.angle);

      return {
        items,
        hasMore,
        summary: {
          climberCount: Number(total?.climberCount ?? 0),
          senderCount: Number(total?.senderCount ?? 0),
          byAngle,
        },
      };
    } catch (err) {
      // A read that timed out is the slowest read there is.
      logSlowRead('followingClimbAscents', startedAt, {
        boardType: validatedInput.boardType,
        climbUuid: validatedInput.climbUuid,
        failed: true,
      });
      logger.error('[followingClimbAscents] DB error:', err);
      throw err;
    }
  },
};
