import { eq, and, desc, sql, or, isNull, inArray } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import {
  sprayClimbVisibilityCondition,
  sprayReferenceClimbExistsCondition,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';
import { withSerialPlan } from '@boardsesh/db/queries';
import { requireAuthenticated, validateInput, resolveClimbNoMatch } from '../shared/helpers';
import { ActivityFeedInputSchema } from '../../../validation/schemas';
import { encodeCursor, decodeCursor } from '../../../utils/feed-cursor';
import { anonymousOnBoardUserIds, canAccessResource, visibleBoardIdentityUuids } from '../../../services/privacy';
import { redactBoardIdentity } from '../../../services/board-session-privacy';
import {
  entityActorVisibilityCondition,
  socialEntityPrivacyCondition,
  commentPrivacyCondition,
  tickPrivacyCondition,
} from '../shared/activity-privacy';

/** The climb uuid a feed row's metadata names, if any. Follows and sessions name none. */
function feedRowClimbUuid(row: typeof dbSchema.feedItems.$inferSelect): string | null {
  const climbUuid = row.metadata?.climbUuid;
  return typeof climbUuid === 'string' && climbUuid.length > 0 ? climbUuid : null;
}

function mapFeedItemToGraphQL(
  row: typeof dbSchema.feedItems.$inferSelect,
  commentCount = 0,
  liveNoMatchByClimbUuid: ReadonlyMap<string, boolean> = new Map(),
) {
  const meta = row.metadata || {};
  const climbUuid = feedRowClimbUuid(row);
  return {
    id: String(row.id),
    type: row.type,
    entityType: row.entityType,
    entityId: row.entityId,
    boardUuid: row.boardUuid,
    actorId: row.actorId,
    actorDisplayName: (meta.actorDisplayName as string) ?? null,
    actorAvatarUrl: (meta.actorAvatarUrl as string) ?? null,
    climbName: (meta.climbName as string) ?? null,
    climbUuid: (meta.climbUuid as string) ?? null,
    boardType: (meta.boardType as string) ?? null,
    layoutId: (meta.layoutId as number) ?? null,
    gradeName: (meta.gradeName as string) ?? null,
    status: (meta.status as string) ?? null,
    angle: (meta.angle as number) ?? null,
    frames: (meta.frames as string) ?? null,
    setterUsername: (meta.setterUsername as string) ?? null,
    commentBody: (meta.commentBody as string) ?? null,
    isMirror: (meta.isMirror as boolean) ?? null,
    isBenchmark: (meta.isBenchmark as boolean) ?? null,
    // The live climb's rule, not the one written at fan-out (#5263). The
    // snapshot is only the fallback for a row whose climb is gone.
    isNoMatch: (climbUuid ? liveNoMatchByClimbUuid.get(climbUuid) : undefined) ?? (meta.isNoMatch as boolean) ?? null,
    difficulty: (meta.difficulty as number) ?? null,
    difficultyName: (meta.difficultyName as string) ?? null,
    quality: (meta.quality as number) ?? null,
    attemptCount: (meta.attemptCount as number) ?? null,
    comment: (meta.comment as string) ?? null,
    commentCount,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

async function getCommentCountMap(
  rows: (typeof dbSchema.feedItems.$inferSelect)[],
  viewerId: string,
): Promise<Map<string, number>> {
  const countableRows = rows.filter((row) => row.entityType === 'tick' || row.entityType === 'climb');
  if (countableRows.length === 0) {
    return new Map();
  }

  const commentRows = await db
    .select({
      entityType: dbSchema.comments.entityType,
      entityId: dbSchema.comments.entityId,
      commentCount: sql<number>`COUNT(*)::int`,
    })
    .from(dbSchema.comments)
    .where(
      and(
        isNull(dbSchema.comments.deletedAt),
        commentPrivacyCondition(viewerId),
        or(
          ...countableRows.map((row) =>
            and(eq(dbSchema.comments.entityType, row.entityType), eq(dbSchema.comments.entityId, row.entityId)),
          ),
        ),
      ),
    )
    .groupBy(dbSchema.comments.entityType, dbSchema.comments.entityId);

  return new Map(commentRows.map((row) => [`${row.entityType}:${row.entityId}`, Number(row.commentCount)]));
}

/**
 * The current no-match rule of every climb a page of feed rows names.
 *
 * `feed_items.metadata` is written once at fan-out and never refreshed, so its
 * `isNoMatch` keeps whatever the rule was then: rows fanned out before #5261 read
 * the description alone, and a setter can change the rule afterwards. Same
 * read-time treatment as `activityFeed`'s hidden-climb gate, but after the page is cut:
 * at most one primary-key probe per row, so the feed query's plan is untouched.
 */
async function getLiveNoMatchMap(rows: (typeof dbSchema.feedItems.$inferSelect)[]): Promise<Map<string, boolean>> {
  const climbUuids = [...new Set(rows.map(feedRowClimbUuid).filter((uuid): uuid is string => uuid !== null))];
  if (climbUuids.length === 0) {
    return new Map();
  }

  const climbs = await db
    .select({
      uuid: dbSchema.boardClimbs.uuid,
      boardType: dbSchema.boardClimbs.boardType,
      characteristics: dbSchema.boardClimbs.characteristics,
      description: dbSchema.boardClimbs.description,
    })
    .from(dbSchema.boardClimbs)
    .where(inArray(dbSchema.boardClimbs.uuid, climbUuids));

  return new Map(
    climbs.map((climb) => [climb.uuid, resolveClimbNoMatch(climb.boardType, climb.characteristics, climb.description)]),
  );
}

type TickJoinRow = {
  tick: typeof dbSchema.boardseshTicks.$inferSelect;
  userName: string | null;
  userImage: string | null;
  userDisplayName: string | null;
  userAvatarUrl: string | null;
  climbName: string | null;
  climbDescription: string | null;
  climbCharacteristics: string[] | null;
  setterUsername: string | null;
  layoutId: number | null;
  frames: string | null;
  difficultyName: string | null;
};

function mapTickRowToFeedItem({
  tick,
  userName,
  userImage,
  userDisplayName,
  userAvatarUrl,
  climbName,
  climbDescription,
  climbCharacteristics,
  setterUsername,
  layoutId,
  frames,
  difficultyName,
}: TickJoinRow) {
  return {
    id: tick.id.toString(),
    type: 'ascent' as const,
    entityType: 'tick' as const,
    entityId: tick.uuid,
    boardUuid: null,
    actorId: tick.userId,
    actorDisplayName: userDisplayName || userName || null,
    actorAvatarUrl: userAvatarUrl || userImage || null,
    climbName: climbName || 'Unknown Climb',
    climbUuid: tick.climbUuid,
    boardType: tick.boardType,
    layoutId,
    gradeName: difficultyName,
    status: tick.status,
    angle: tick.angle,
    frames,
    setterUsername,
    commentBody: null,
    isMirror: tick.isMirror ?? false,
    isBenchmark: tick.isBenchmark ?? false,
    isNoMatch: resolveClimbNoMatch(tick.boardType, climbCharacteristics, climbDescription),
    difficulty: tick.difficulty,
    difficultyName,
    quality: tick.quality,
    attemptCount: tick.attemptCount,
    comment: tick.comment || null,
    createdAt: tick.climbedAt,
  };
}

export const activityFeedQueries = {
  /**
   * Materialized activity feed for authenticated user (fan-out-on-write).
   * Reads from feed_items table with cursor-based pagination.
   */
  activityFeed: async (_: unknown, { input }: { input?: Record<string, unknown> }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const myUserId = ctx.userId!;

    const validatedInput = validateInput(ActivityFeedInputSchema, input || {}, 'input');
    const limit = validatedInput.limit ?? 20;

    // Build base conditions
    const conditions = [
      eq(dbSchema.feedItems.recipientId, myUserId),
      // A row names its actor only to a viewer who may see that account's
      // activity, except a `new_climb` row naming the author of that published,
      // listed climb, who is public with it: a setter name's followers see its
      // new climbs whoever set them. The climb's draft rule and spray-wall rule
      // are in socialEntityPrivacyCondition below.
      entityActorVisibilityCondition(
        dbSchema.feedItems.entityType,
        dbSchema.feedItems.entityId,
        dbSchema.feedItems.actorId,
        myUserId,
        dbSchema.feedItems.type,
      ),
      // A feed is discovery: a comment on an unlisted session reaches only the
      // people who would see that session listed, never its link holders.
      socialEntityPrivacyCondition(dbSchema.feedItems.entityType, dbSchema.feedItems.entityId, myUserId, {
        discovery: true,
      }),
    ];

    // Rows fanned out before a climb was hidden by the community still sit in
    // feed_items; every tick / climb / proposal row carries the climb's uuid in
    // its metadata, so exclude them at read time instead of purging (an unhide
    // brings them straight back). Rows without a climb pass through.
    conditions.push(
      sql`NOT EXISTS (
        SELECT 1 FROM board_climbs hidden_climb
        WHERE hidden_climb.uuid = ${dbSchema.feedItems.metadata}->>'climbUuid'
          AND hidden_climb.is_hidden = true
      )`,
    );

    // …and the same read-time treatment for a spray wall that went private.
    //
    // `feed_items` is a MATERIALISED fan-out and `publishSocialEvent` runs AFTER
    // the mutation's transaction commits, so `updateSprayWall`'s purge
    // (`purgeSprayWallFeedItems`) cannot catch a row that is fanned out in the
    // window between the visibility flip and the publish — it deletes rows that
    // exist, and that one did not yet. Without a read gate those rows sit in every
    // follower's feed with the climb's name, frames, grade and layout id, served
    // straight from this table with no further look at the wall, forever.
    //
    // The reference form, because a feed row never joins `board_climbs`: it carries
    // the climb uuid in its metadata. Pinned to `'spray'` rather than to
    // `metadata->>'boardType'` so a row with no board type in its metadata is still
    // gated by its uuid. Rows with no climb uuid at all (a follow, a session) match
    // nothing and pass through.
    conditions.push(
      sprayReferenceVisibilityCondition(
        { boardType: sql`'spray'`, climbUuid: sql`${dbSchema.feedItems.metadata}->>'climbUuid'` },
        myUserId,
      ),
    );

    // The reference form passes a row whose climb has gone, and a spray climb
    // does go: `deleteDraftClimb` and account deletion hard-delete a draft. A
    // comment on a proposal fans out with the climb's name, frames and layout id
    // in its metadata and no wall or draft check (`getProposalContextMetadata`),
    // so after the delete that row reached a follower who could never see the
    // wall (#5981). Keyed on the row's OWN board type here, because that is what
    // says "spray" once the climb cannot. A row with no climb uuid (a follow, a
    // session) and every row on another board pass through.
    conditions.push(
      sql`(
        ${dbSchema.feedItems.metadata}->>'climbUuid' IS NULL
        OR ${sprayReferenceClimbExistsCondition({
          boardType: sql`${dbSchema.feedItems.metadata}->>'boardType'`,
          climbUuid: sql`${dbSchema.feedItems.metadata}->>'climbUuid'`,
        })}
      )`,
    );

    if (validatedInput.boardUuid) {
      // A feed for one wall is that wall's activity: it needs the wall itself.
      if (!(await canAccessResource('board', validatedInput.boardUuid, myUserId))) {
        return { items: [], cursor: null, hasMore: false };
      }
      conditions.push(eq(dbSchema.feedItems.boardUuid, validatedInput.boardUuid));
    }

    // Keyset pagination for chronological sort (stable — order doesn't change)
    // Use raw SQL with the cursor string passed directly to PostgreSQL to avoid
    // timezone issues from JavaScript's new Date() interpreting PG timestamps
    // without timezone indicators as local time instead of UTC.
    if (validatedInput.cursor) {
      const cursor = decodeCursor(validatedInput.cursor);
      if (cursor) {
        conditions.push(
          sql`(${dbSchema.feedItems.createdAt} < ${cursor.createdAt}::timestamp
            OR (${dbSchema.feedItems.createdAt} = ${cursor.createdAt}::timestamp
                AND ${dbSchema.feedItems.id} < ${cursor.id}))`,
        );
      }
    }

    const whereClause = and(...conditions);
    const rows = await db
      .select()
      .from(dbSchema.feedItems)
      .where(whereClause)
      .orderBy(desc(dbSchema.feedItems.createdAt), desc(dbSchema.feedItems.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const resultRows = hasMore ? rows.slice(0, limit) : rows;
    const [commentCountMap, liveNoMatchByClimbUuid, visibleBoardUuids] = await Promise.all([
      getCommentCountMap(resultRows, myUserId),
      getLiveNoMatchMap(resultRows),
      // Each row follows its author; the wall it names is shown only to people
      // who may see that wall.
      visibleBoardIdentityUuids(
        resultRows.map((row) => row.boardUuid),
        myUserId,
      ),
    ]);
    const items = resultRows.map((row) =>
      mapFeedItemToGraphQL(
        redactBoardIdentity(row, !!row.boardUuid && visibleBoardUuids.has(row.boardUuid)),
        commentCountMap.get(`${row.entityType}:${row.entityId}`) ?? 0,
        liveNoMatchByClimbUuid,
      ),
    );

    let nextCursor: string | null = null;
    if (hasMore && resultRows.length > 0) {
      const lastRow = resultRows[resultRows.length - 1];
      nextCursor = encodeCursor(lastRow.createdAt, lastRow.id);
    }

    return { items, cursor: nextCursor, hasMore };
  },

  /**
   * Trending feed — public, no auth required.
   * Fan-out-on-read from boardsesh_ticks with JOINs (same pattern as globalAscentsFeed).
   * Returns cursor-based pagination using the ActivityFeedItem shape.
   */
  trendingFeed: async (_: unknown, { input }: { input?: Record<string, unknown> }, ctx: ConnectionContext) => {
    const validatedInput = validateInput(ActivityFeedInputSchema, input || {}, 'input');
    const limit = validatedInput.limit ?? 20;

    // Build conditions - only successful ascents for trending
    const conditions = [
      sql`${dbSchema.boardseshTicks.status} IN ('flash', 'send')`,
      tickPrivacyCondition(ctx.isAuthenticated ? ctx.userId : null),
    ];

    // Board filter: require an active board and scope to ticks recorded for it.
    let layoutIdFilter: number | null = null;
    let boardIdFilter: number | null = null;
    if (validatedInput.boardUuid) {
      const board = await db
        .select({
          id: dbSchema.userBoards.id,
          boardType: dbSchema.userBoards.boardType,
          layoutId: dbSchema.userBoards.layoutId,
        })
        .from(dbSchema.userBoards)
        .where(and(eq(dbSchema.userBoards.uuid, validatedInput.boardUuid), isNull(dbSchema.userBoards.deletedAt)))
        .limit(1)
        .then((rows) => rows[0]);

      // A wall's trending list is the wall's activity, so it needs the wall.
      if (
        !board ||
        !(await canAccessResource('board', validatedInput.boardUuid, ctx.isAuthenticated ? ctx.userId : null))
      ) {
        return { items: [], cursor: null, hasMore: false };
      }

      conditions.push(eq(dbSchema.boardseshTicks.boardId, board.id));
      conditions.push(eq(dbSchema.boardseshTicks.boardType, board.boardType));
      layoutIdFilter = board.layoutId;
      boardIdFilter = board.id;
    }

    if (layoutIdFilter !== null) {
      conditions.push(eq(dbSchema.boardClimbs.layoutId, layoutIdFilter));
    }

    // This feed selects the climb's name and frames and is public, unauthenticated
    // and rate-limit free, so a tick on somebody's PRIVATE spray wall would ride it
    // to anyone. A no-op on the other eight board types.
    conditions.push(
      sprayClimbVisibilityCondition(
        { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
        ctx?.userId,
      ),
    );

    // Keyset pagination for chronological sort
    if (validatedInput.cursor) {
      const cursor = decodeCursor(validatedInput.cursor);
      if (cursor) {
        conditions.push(
          sql`(${dbSchema.boardseshTicks.climbedAt} < ${cursor.createdAt}::timestamp
            OR (${dbSchema.boardseshTicks.climbedAt} = ${cursor.createdAt}::timestamp
                AND ${dbSchema.boardseshTicks.id} < ${cursor.id}))`,
        );
      }
    }

    const whereClause = and(...conditions);
    // board_climbs INNER JOIN boardsesh_ticks is two large tables with no
    // selective predicate when no boardUuid is supplied — the planner picks a
    // parallel hash join, and this feed is public, unauthenticated and rate-limit
    // free, so a burst of home-screen loads can exhaust /dev/shm (#4105).
    const results = await withSerialPlan(db, (tx) =>
      tx
        .select({
          tick: dbSchema.boardseshTicks,
          userName: dbSchema.users.name,
          userImage: dbSchema.users.image,
          userDisplayName: dbSchema.userProfiles.displayName,
          userAvatarUrl: dbSchema.userProfiles.avatarUrl,
          climbName: dbSchema.boardClimbs.name,
          climbDescription: dbSchema.boardClimbs.description,
          climbCharacteristics: dbSchema.boardClimbs.characteristics,
          setterUsername: dbSchema.boardClimbs.setterUsername,
          layoutId: dbSchema.boardClimbs.layoutId,
          frames: dbSchema.boardClimbs.frames,
          difficultyName: dbSchema.boardDifficultyGrades.boulderName,
        })
        .from(dbSchema.boardseshTicks)
        .innerJoin(dbSchema.users, eq(dbSchema.boardseshTicks.userId, dbSchema.users.id))
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.boardseshTicks.userId, dbSchema.userProfiles.userId))
        // Resolve dedup-merged climbs to their canonical UUID before joining
        // board_climbs. A tick may point at an alias UUID that was deduplicated
        // away (no board_climbs row); the alias table maps it to the canonical.
        // Ticks already on a canonical have no alias row, so COALESCE falls back to
        // the tick's own climb_uuid. The PK (board_type, alias_uuid) keeps the join
        // to ≤1 row, so it never fans out. Otherwise these ticks render "Unknown
        // Climb" in the trending feed.
        .leftJoin(
          dbSchema.boardClimbAliases,
          and(
            eq(dbSchema.boardseshTicks.climbUuid, dbSchema.boardClimbAliases.aliasUuid),
            eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbAliases.boardType),
          ),
        )
        .innerJoin(
          dbSchema.boardClimbs,
          and(
            sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid}) = ${dbSchema.boardClimbs.uuid}`,
            eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbs.boardType),
            sql`${dbSchema.boardClimbs.isDraft} IS NOT TRUE`,
            sql`${dbSchema.boardClimbs.isListed} IS NOT FALSE`,
            // A community-hidden climb drops out of the feed along with every
            // tick logged on it — the feed is a browse surface.
            sql`${dbSchema.boardClimbs.isHidden} IS NOT TRUE`,
          ),
        )
        .leftJoin(
          dbSchema.boardDifficultyGrades,
          and(
            eq(dbSchema.boardseshTicks.difficulty, dbSchema.boardDifficultyGrades.difficulty),
            eq(dbSchema.boardseshTicks.boardType, dbSchema.boardDifficultyGrades.boardType),
          ),
        )
        .where(whereClause)
        .orderBy(desc(dbSchema.boardseshTicks.climbedAt), desc(dbSchema.boardseshTicks.id))
        .limit(limit + 1),
    );

    const hasMore = results.length > limit;
    const resultRows = hasMore ? results.slice(0, limit) : results;
    // A wall's trending list is board-facing: a climber who stays anonymous on
    // boards they don't own keeps the send here without name, avatar or note
    // when this wall is not theirs. One query for the page.
    const anonymousActors =
      boardIdFilter === null
        ? new Set<string>()
        : await anonymousOnBoardUserIds(
            resultRows.map((row) => row.tick.userId),
            { boardId: boardIdFilter },
            ctx.isAuthenticated ? ctx.userId : null,
          );
    const items = resultRows.map((row) => {
      const item = mapTickRowToFeedItem(row);
      return anonymousActors.has(row.tick.userId)
        ? { ...item, actorId: null, actorDisplayName: null, actorAvatarUrl: null, comment: null }
        : item;
    });

    let nextCursor: string | null = null;
    if (hasMore && resultRows.length > 0) {
      const lastResult = resultRows[resultRows.length - 1];
      nextCursor = encodeCursor(lastResult.tick.climbedAt, Number(lastResult.tick.id));
    }

    return { items, cursor: nextCursor, hasMore };
  },
};
