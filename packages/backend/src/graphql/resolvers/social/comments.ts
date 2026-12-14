import { setContentPrivacy } from '../../../services/privacy';
import { eq, and, isNull, count, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { ConnectionContext, SocialEntityType, ReleaseContext } from '@boardsesh/shared-schema';
import { executeRows } from '@boardsesh/db/client';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, applyRateLimit, validateInput } from '../shared/helpers';
import {
  AddCommentInputSchema,
  UpdateCommentInputSchema,
  CommentsInputSchema,
  GlobalCommentFeedInputSchema,
} from '../../../validation/schemas';
import { logger } from '../../../utils/logger';
import { encodeOffsetCursor, decodeOffsetCursor } from '../../../utils/feed-cursor';
import { sprayClimbVisibilityCondition, sprayReferenceVisibilityCondition } from '@boardsesh/db/queries';
import { readableSocialEntityIds } from './entity-read-access';
import { GraphQLError } from 'graphql';
import { validateEntityExists } from './entity-validation';
import { lockReferencedClimb } from '../climbs/spray-climb-lock';
import { lockActiveBoardForWrite } from '../../../services/board-reference-lock';
import { publishSocialEvent } from '../../../events/index';
import { pubsub } from '../../../pubsub/index';
import crypto from 'crypto';
import { canReadSocialEntity, socialEntityPrivacyCondition, commentPrivacyCondition } from '../shared/activity-privacy';

type CommentRow = {
  id: number;
  uuid: string;
  userId: string;
  entityType: string;
  entityId: string;
  parentCommentId: number | null;
  body: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  userName: string | null;
  userImage: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  parentUuid: string | null;
  replyCount: number;
  upvotes: number;
  downvotes: number;
  userVote: number | null;
};

/** Author-only edits and removals, including receipt reauthorization, share this rule. */
export function requireCommentAuthor(comment: { userId: string }, userId: string, action: 'edit' | 'delete'): void {
  if (comment.userId !== userId) {
    throw new GraphQLError(`You can only ${action} your own comments`, { extensions: { code: 'FORBIDDEN' } });
  }
}

function mapCommentRow(row: CommentRow) {
  const isDeleted = row.deletedAt !== null;
  return {
    uuid: row.uuid,
    userId: row.userId,
    userDisplayName: row.displayName || row.userName || undefined,
    userAvatarUrl: row.avatarUrl || row.userImage || undefined,
    entityType: row.entityType,
    entityId: row.entityId,
    parentCommentUuid: row.parentUuid || null,
    body: isDeleted ? null : row.body,
    isDeleted,
    replyCount: Number(row.replyCount || 0),
    upvotes: Number(row.upvotes || 0),
    downvotes: Number(row.downvotes || 0),
    voteScore: Number(row.upvotes || 0) - Number(row.downvotes || 0),
    userVote: Number(row.userVote || 0),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

/**
 * Helper to get aggregate vote counts for a comment from vote_counts table
 */
async function getCommentVoteCounts(commentUuid: string) {
  const [counts] = await db
    .select({
      upvotes: dbSchema.voteCounts.upvotes,
      downvotes: dbSchema.voteCounts.downvotes,
    })
    .from(dbSchema.voteCounts)
    .where(and(eq(dbSchema.voteCounts.entityType, 'comment'), eq(dbSchema.voteCounts.entityId, commentUuid)))
    .limit(1);

  return {
    upvotes: counts?.upvotes ?? 0,
    downvotes: counts?.downvotes ?? 0,
  };
}

export const socialCommentQueries = {
  comments: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const validated = validateInput(CommentsInputSchema, input, 'input');
    const { entityType, entityId, parentCommentUuid, sortBy, limit, offset } = validated;

    const authenticatedUserId = ctx.isAuthenticated ? ctx.userId : null;

    if (!(await canReadSocialEntity(entityType, entityId, authenticatedUserId))) {
      return { comments: [], totalCount: 0, hasMore: false };
    }
    // Holding a thread UUID does not grant access to the wall behind it.
    if (!(await readableSocialEntityIds(entityType, [entityId], authenticatedUserId)).has(entityId)) {
      return { comments: [], totalCount: 0, hasMore: false };
    }

    // Every statement below reads comments on this one item, so the reply-author
    // walk starts from the viewer's comments on it alone.
    const item = { entityType, entityId };

    // If parentCommentUuid is provided, resolve to internal ID for filtering replies
    let parentCommentFilter: ReturnType<typeof sql>;
    let resolvedParentId: number | null = null;
    if (parentCommentUuid) {
      const [parentComment] = await db
        .select({ id: dbSchema.comments.id })
        .from(dbSchema.comments)
        .where(
          and(
            eq(dbSchema.comments.uuid, parentCommentUuid),
            commentPrivacyCondition(ctx?.userId, dbSchema.comments, item),
          ),
        )
        .limit(1);

      if (!parentComment) {
        return { comments: [], totalCount: 0, hasMore: false };
      }

      resolvedParentId = parentComment.id;
      parentCommentFilter = sql`c."parent_comment_id" = ${resolvedParentId}`;
    } else {
      parentCommentFilter = sql`c."parent_comment_id" IS NULL`;
    }

    // Build ORDER BY based on sortBy — uses vote_counts columns instead of LATERAL subqueries
    let orderByClause: ReturnType<typeof sql>;
    switch (sortBy) {
      case 'top':
        orderByClause = sql`COALESCE(vc."score", 0) DESC, c."created_at" DESC`;
        break;
      case 'controversial':
        orderByClause = sql`
          CASE WHEN COALESCE(vc."upvotes", 0) + COALESCE(vc."downvotes", 0) = 0 THEN 0
          ELSE POWER(COALESCE(vc."upvotes", 0) + COALESCE(vc."downvotes", 0),
            LEAST(COALESCE(vc."upvotes", 0)::float, COALESCE(vc."downvotes", 0)::float) /
            GREATEST(COALESCE(vc."upvotes", 0)::float, COALESCE(vc."downvotes", 0)::float, 1)
          ) END DESC, c."created_at" DESC`;
        break;
      case 'hot':
        orderByClause = sql`
          SIGN(COALESCE(vc."score", 0)) *
          LN(GREATEST(ABS(COALESCE(vc."score", 0)), 1)) +
          EXTRACT(EPOCH FROM c."created_at") / 45000 DESC`;
        break;
      default: // 'new'
        orderByClause = sql`c."created_at" DESC`;
    }

    // Total count query — reuse resolvedParentId to avoid duplicate lookup
    const countResult = await db
      .select({ count: count() })
      .from(dbSchema.comments)
      .where(
        and(
          eq(dbSchema.comments.entityType, entityType),
          eq(dbSchema.comments.entityId, entityId),
          commentPrivacyCondition(authenticatedUserId, dbSchema.comments, item),
          resolvedParentId !== null
            ? eq(dbSchema.comments.parentCommentId, resolvedParentId)
            : isNull(dbSchema.comments.parentCommentId),
        ),
      );
    const totalCount = Number(countResult[0]?.count || 0);

    // Main query — LEFT JOIN vote_counts instead of LATERAL JOIN subqueries
    const rawRows = await executeRows<CommentRow>(
      db,
      sql`
      SELECT
        c."id",
        c."uuid",
        c."user_id" as "userId",
        c."entity_type" as "entityType",
        c."entity_id" as "entityId",
        c."parent_comment_id" as "parentCommentId",
        c."body",
        c."created_at" as "createdAt",
        c."updated_at" as "updatedAt",
        c."deleted_at" as "deletedAt",
        u."name" as "userName",
        u."image" as "userImage",
        up."display_name" as "displayName",
        up."avatar_url" as "avatarUrl",
        parent_c."uuid" as "parentUuid",
        COALESCE(reply_cnt.cnt, 0) as "replyCount",
        COALESCE(vc."upvotes", 0) as "upvotes",
        COALESCE(vc."downvotes", 0) as "downvotes",
        ${authenticatedUserId ? sql`COALESCE(my_vote."value", 0)` : sql`0`} as "userVote"
      FROM "comments" c
      INNER JOIN "users" u ON c."user_id" = u."id"
      LEFT JOIN "user_profiles" up ON c."user_id" = up."user_id"
      LEFT JOIN "comments" parent_c ON c."parent_comment_id" = parent_c."id"
      LEFT JOIN (
        SELECT r."parent_comment_id", COUNT(*) as cnt
        FROM "comments" r
        WHERE r."parent_comment_id" IS NOT NULL AND r."deleted_at" IS NULL
          AND ${commentPrivacyCondition(authenticatedUserId, { uuid: sql`r."uuid"`, userId: sql`r."user_id"`, parentCommentId: sql`r."parent_comment_id"`, entityType: sql`r."entity_type"`, entityId: sql`r."entity_id"` }, item)}
          AND r."entity_type" = ${entityType} AND r."entity_id" = ${entityId}
        GROUP BY r."parent_comment_id"
      ) reply_cnt ON reply_cnt."parent_comment_id" = c."id"
      LEFT JOIN "vote_counts" vc ON vc."entity_type" = 'comment' AND vc."entity_id" = c."uuid"
      ${
        authenticatedUserId
          ? sql`LEFT JOIN "votes" my_vote ON my_vote."entity_type" = 'comment' AND my_vote."entity_id" = c."uuid" AND my_vote."user_id" = ${authenticatedUserId}`
          : sql``
      }
      WHERE c."entity_type" = ${entityType}
        AND c."entity_id" = ${entityId}
        AND ${parentCommentFilter}
        AND ${commentPrivacyCondition(authenticatedUserId, { uuid: sql`c."uuid"`, userId: sql`c."user_id"`, parentCommentId: sql`c."parent_comment_id"`, entityType: sql`c."entity_type"`, entityId: sql`c."entity_id"` }, item)}
      ORDER BY ${orderByClause}
      LIMIT ${limit}
      OFFSET ${offset}
    `,
    );

    const comments = rawRows.map(mapCommentRow);

    return {
      comments,
      totalCount,
      hasMore: offset + comments.length < totalCount,
    };
  },

  /**
   * Global comment feed: recent comments across all entities.
   * Supports board filtering via boardUuid. Always chronological.
   */
  globalCommentFeed: async (_: unknown, { input }: { input?: Record<string, unknown> }, ctx: ConnectionContext) => {
    const validatedInput = validateInput(GlobalCommentFeedInputSchema, input || {}, 'input');
    const limit = validatedInput.limit ?? 20;
    const authenticatedUserId = ctx.isAuthenticated ? ctx.userId : null;

    const offset = validatedInput.cursor ? (decodeOffsetCursor(validatedInput.cursor) ?? 0) : 0;

    // Board filter: resolve boardUuid to boardType
    let boardTypeFilter: string | null = null;
    if (validatedInput.boardUuid) {
      const board = await db
        .select({ boardType: dbSchema.userBoards.boardType })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.uuid, validatedInput.boardUuid))
        .limit(1)
        .then((rows) => rows[0]);

      if (board) {
        boardTypeFilter = board.boardType;
      }
    }

    // Board filter: join through entity relationships to filter by board type
    // Comments on sessions -> boardsesh_ticks.board_type
    // Comments on climbs -> board_climbs.board_type
    // Comments on proposals -> climb_proposals.board_type
    const boardFilterJoin = boardTypeFilter
      ? sql`
        LEFT JOIN boardsesh_ticks bt_filter
          ON c."entity_type" = 'session'
          AND bt_filter.session_id = c."entity_id"
        LEFT JOIN board_climbs bc_filter
          ON c."entity_type" = 'climb'
          AND bc_filter.uuid = c."entity_id"
        LEFT JOIN climb_proposals cp_filter
          ON c."entity_type" = 'proposal'
          AND cp_filter.uuid = c."entity_id"
      `
      : sql``;

    const boardFilterWhere = boardTypeFilter
      ? sql`AND (
          (c."entity_type" = 'session' AND bt_filter.board_type = ${boardTypeFilter})
          OR (c."entity_type" = 'climb' AND bc_filter.board_type = ${boardTypeFilter})
          OR (c."entity_type" = 'proposal' AND cp_filter.board_type = ${boardTypeFilter})
          OR (c."entity_type" NOT IN ('session', 'climb', 'proposal'))
        )`
      : sql``;

    const distinctClause = boardTypeFilter ? sql`DISTINCT ON (c."id")` : sql``;

    // The feed spans every entity type and joins `board_climbs` only for the
    // board filter, so a comment on a private wall's climb reached an anonymous
    // caller carrying the climb uuid in `entityId`. The reference form of the
    // wall rule, applied to the climb rows only.
    //
    // The reference form passes a comment whose climb row has gone, and a climb
    // row does go: `deleteDraftClimb` and account deletion hard-delete a draft
    // and leave its comments. On a private wall that put the setter's note, and
    // the climb uuid with it, in front of everybody (#5981). A comment row
    // carries no board type, so there is no "spray only" version of this rule:
    // a climb comment is listed only while its climb still exists, on EVERY
    // board. No alias arm: a deduplicated climb keeps its `board_climbs` row
    // (the MoonBoard merges delist the loser, they do not delete it) and those
    // merges repoint comments at the survivor, so no comment sits under a uuid
    // that has an alias and no row. It also matches the board-filtered path
    // above, which already requires the row.
    const sprayCommentVisibility = sql`AND (
      c."entity_type" <> 'climb'
      OR (
        ${sprayReferenceVisibilityCondition({ boardType: sql`'spray'`, climbUuid: sql`c."entity_id"` }, authenticatedUserId)}
        AND EXISTS (SELECT 1 FROM "board_climbs" commented_climb WHERE commented_climb."uuid" = c."entity_id")
      )
    )`;

    // `proposal` was the hole the climb arm left open: a `hide` proposal persists
    // its REASON as a comment on itself (`social/proposals/mutations.ts`), so the
    // feed carried prose about a private wall's climb, and the proposal uuid with
    // it, to anonymous callers. The proposal names its climb, so joining out to
    // `board_climbs` reaches the wall — and then it is the COLUMN form, in the
    // WHERE, because the join is right here.
    //
    // Both joins are LEFT and both are one-to-one (`climb_proposals.uuid` is
    // unique, `board_climbs` is keyed on its uuid alone), so no comment can be
    // duplicated by them. `IS DISTINCT FROM` does the rest: a comment that is not
    // on a proposal, a proposal on one of the eight catalogue boards, and a
    // proposal whose climb row has gone all leave `bc_vis.board_type` NULL or
    // non-spray, and all pass the column form.
    //
    // The last of those is wrong for spray: with the climb hard-deleted there is
    // no wall to check, and the thread is prose about a private wall's climb
    // (#5981). The proposal carries its own board type, so the second condition
    // drops exactly that case. `IS DISTINCT FROM`, not `NOT (… = 'spray' AND …)`:
    // `cp_vis` is NULL for every comment that is not on a proposal, and a NULL
    // there would drop the whole feed.
    const sprayProposalJoin = sql`
      LEFT JOIN "climb_proposals" cp_vis
        ON c."entity_type" = 'proposal' AND cp_vis."uuid" = c."entity_id"
      LEFT JOIN "board_climbs" bc_vis
        ON bc_vis."uuid" = cp_vis."climb_uuid" AND bc_vis."board_type" = cp_vis."board_type"
    `;
    const sprayProposalCommentVisibility = sql`AND ${sprayClimbVisibilityCondition(
      { boardType: sql`bc_vis."board_type"`, layoutId: sql`bc_vis."layout_id"` },
      authenticatedUserId,
    )}
      AND (cp_vis."board_type" IS DISTINCT FROM 'spray' OR bc_vis."uuid" IS NOT NULL)`;

    // A dynamic feed authorizes several entity kinds in one statement. On
    // PostgreSQL's default JIT settings, compiling those predicates took 10.9s
    // for a three-row fixture; executing them took 4ms. Keep this transaction's
    // bounded page read interpreted, without changing the connection's defaults.
    const rawRows = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL jit = off`);
      return executeRows<CommentRow>(
        tx,
        sql`
      SELECT ${distinctClause}
        c."id",
        c."uuid",
        c."user_id" as "userId",
        c."entity_type" as "entityType",
        c."entity_id" as "entityId",
        c."parent_comment_id" as "parentCommentId",
        c."body",
        c."created_at" as "createdAt",
        c."updated_at" as "updatedAt",
        c."deleted_at" as "deletedAt",
        u."name" as "userName",
        u."image" as "userImage",
        up."display_name" as "displayName",
        up."avatar_url" as "avatarUrl",
        parent_c."uuid" as "parentUuid",
        COALESCE(reply_cnt.cnt, 0) as "replyCount",
        COALESCE(vc."upvotes", 0) as "upvotes",
        COALESCE(vc."downvotes", 0) as "downvotes",
        ${authenticatedUserId ? sql`COALESCE(my_vote."value", 0)` : sql`0`} as "userVote"
      FROM "comments" c
      INNER JOIN "users" u ON c."user_id" = u."id"
      LEFT JOIN "user_profiles" up ON c."user_id" = up."user_id"
      LEFT JOIN "comments" parent_c ON c."parent_comment_id" = parent_c."id"
      LEFT JOIN (
        -- Global feed spans all entities, so reply counts are computed globally.
        -- The join naturally scopes to only matching parent IDs.
        SELECT r."parent_comment_id", COUNT(*) as cnt
        FROM "comments" r
        WHERE r."parent_comment_id" IS NOT NULL AND r."deleted_at" IS NULL
          AND ${commentPrivacyCondition(authenticatedUserId, { uuid: sql`r.uuid`, userId: sql`r.user_id`, parentCommentId: sql`r.parent_comment_id`, entityType: sql`r.entity_type`, entityId: sql`r.entity_id` })}
        GROUP BY r."parent_comment_id"
      ) reply_cnt ON reply_cnt."parent_comment_id" = c."id"
      LEFT JOIN "vote_counts" vc ON vc."entity_type" = 'comment' AND vc."entity_id" = c."uuid"
      ${
        authenticatedUserId
          ? sql`LEFT JOIN "votes" my_vote ON my_vote."entity_type" = 'comment' AND my_vote."entity_id" = c."uuid" AND my_vote."user_id" = ${authenticatedUserId}`
          : sql``
      }
      ${boardFilterJoin}
      ${sprayProposalJoin}
      WHERE c."deleted_at" IS NULL
        AND ${commentPrivacyCondition(authenticatedUserId, { uuid: sql`c."uuid"`, userId: sql`c."user_id"`, parentCommentId: sql`c."parent_comment_id"`, entityType: sql`c."entity_type"`, entityId: sql`c."entity_id"` })}
        AND ${socialEntityPrivacyCondition(sql`c."entity_type"`, sql`c."entity_id"`, authenticatedUserId, { discovery: true })}
        ${boardFilterWhere}
        ${sprayCommentVisibility}
        ${sprayProposalCommentVisibility}
      ORDER BY ${boardTypeFilter ? sql`c."id",` : sql``} c."created_at" DESC
      LIMIT ${limit + 1}
      OFFSET ${offset}
    `,
      );
    });

    const hasMore = rawRows.length > limit;
    const resultRows = hasMore ? rawRows.slice(0, limit) : rawRows;
    const comments = resultRows.map(mapCommentRow);

    const nextCursor = hasMore ? encodeOffsetCursor(offset + limit) : null;

    return {
      comments,
      totalCount: 0, // Not computing totalCount for performance (infinite scroll doesn't need it)
      hasMore,
      cursor: nextCursor,
    };
  },
};

/**
 * Anything that can run drizzle queries: the `db` singleton, or the `tx` a
 * `db.transaction(...)` callback receives. Callers that write a comment as part
 * of a larger atomic step (a climb report opens a proposal and stores the
 * reporter's reason in one go) pass their transaction here.
 */
type CommentExecutor = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Write one comment row and shape it the way every comment reader expects: the
 * author's display name and avatar resolved, counters at zero, timestamps as
 * ISO strings.
 *
 * Deliberately does no validation, no rate limiting and publishes nothing — the
 * caller owns those, because they differ by surface. `addComment` validates the
 * entity and the parent and announces a `comment.created`; `reportClimb` has
 * already validated its proposal and stays out of the activity feed.
 */
export async function insertComment(params: {
  userId: string;
  entityType: SocialEntityType;
  entityId: string;
  body: string;
  parentCommentId?: number | null;
  parentCommentUuid?: string | null;
  executor?: CommentExecutor;
  releaseContext?: ReleaseContext | null;
}) {
  const {
    userId,
    entityType,
    entityId,
    body,
    parentCommentId = null,
    parentCommentUuid = null,
    executor = db,
  } = params;

  const [inserted] = await executor
    .insert(dbSchema.comments)
    .values({
      uuid: crypto.randomUUID(),
      userId,
      entityType,
      entityId,
      parentCommentId,
      body,
      releaseContext: params.releaseContext ?? null,
    })
    .returning();

  // Fetch user info
  const [user] = await executor
    .select({
      name: dbSchema.users.name,
      image: dbSchema.users.image,
      displayName: dbSchema.userProfiles.displayName,
      avatarUrl: dbSchema.userProfiles.avatarUrl,
    })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
    .where(eq(dbSchema.users.id, userId))
    .limit(1);

  return {
    uuid: inserted.uuid,
    userId: inserted.userId,
    userDisplayName: user?.displayName || user?.name || undefined,
    userAvatarUrl: user?.avatarUrl || user?.image || undefined,
    entityType: inserted.entityType,
    entityId: inserted.entityId,
    parentCommentUuid: parentCommentUuid || null,
    body: inserted.body,
    isDeleted: false,
    replyCount: 0,
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    userVote: 0,
    createdAt: inserted.createdAt.toISOString(),
    updatedAt: inserted.updatedAt.toISOString(),
  };
}

export type InsertedComment = Awaited<ReturnType<typeof insertComment>>;

/**
 * Push a freshly written comment to everyone watching that entity's thread.
 * Synchronous on purpose — this is the real-time path, not the notification one.
 */
export function publishCommentAddedLive(
  entityType: SocialEntityType,
  entityId: string,
  comment: InsertedComment,
): void {
  pubsub.publishCommentEvent(`${entityType}:${entityId}`, {
    __typename: 'CommentAdded',
    comment,
  });
}

export const socialCommentMutations = {
  addComment: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'addComment');

    const validated = validateInput(AddCommentInputSchema, input, 'input');
    const { entityType, entityId, parentCommentUuid, body } = validated;
    const userId = ctx.userId!;

    await validateEntityExists(entityType, entityId, userId);
    if (!(await canReadSocialEntity(entityType, entityId, userId))) {
      throw new Error('Content not available');
    }

    let parentCommentId: number | null = null;
    if (parentCommentUuid) {
      const [parent] = await db
        .select({
          id: dbSchema.comments.id,
          entityType: dbSchema.comments.entityType,
          entityId: dbSchema.comments.entityId,
          deletedAt: dbSchema.comments.deletedAt,
        })
        .from(dbSchema.comments)
        .where(
          and(
            eq(dbSchema.comments.uuid, parentCommentUuid),
            commentPrivacyCondition(ctx?.userId, dbSchema.comments, { entityType, entityId }),
          ),
        )
        .limit(1);

      if (!parent) {
        throw new Error('Parent comment not found');
      }
      if (parent.deletedAt) {
        throw new Error('Cannot reply to a deleted comment');
      }
      if (parent.entityType !== entityType || parent.entityId !== entityId) {
        throw new Error('Parent comment belongs to a different entity');
      }
      parentCommentId = parent.id;
    }

    const commentParams = { userId, entityType, entityId, body, parentCommentId, parentCommentUuid };
    // The existence check above runs outside any transaction, and a spray climb
    // can be hard-deleted by its setter (`deleteClimb`, #5960). Holding the climb
    // until the insert commits stops a comment landing after the delete's sweep,
    // where it would be orphaned and could notify about a climb that is gone.
    const commentResult = await db.transaction(async (tx) => {
      if (entityType === 'climb') {
        await lockReferencedClimb(tx, entityId);
      }
      if (entityType === 'board') {
        if (!(await lockActiveBoardForWrite(tx, { uuid: entityId }))) {
          throw new Error('Content not available');
        }
      } else if (entityType === 'gym') {
        const [gym] = await tx
          .select({ id: dbSchema.gyms.id })
          .from(dbSchema.gyms)
          .where(
            and(
              eq(dbSchema.gyms.uuid, entityId),
              isNull(dbSchema.gyms.deletedAt),
              isNull(dbSchema.gyms.mergedIntoGymId),
            ),
          )
          .for('share')
          .limit(1);
        if (!gym) {
          throw new Error('Content not available');
        }
      }
      if (entityType === 'board' || entityType === 'gym') {
        // A merge either waits for this insert or wins first and refuses the
        // stale identity. Recheck visibility after acquiring its shared lock.
        const [visibility] = await tx
          .select({
            allowed: socialEntityPrivacyCondition(sql`${entityType}`, sql`${entityId}`, userId, 'by-reference'),
          })
          .from(sql`(SELECT 1) privacy_check`);
        if (visibility?.allowed !== true) {
          throw new Error('Content not available');
        }
        if (parentCommentUuid) {
          const [parent] = await tx
            .select({ id: dbSchema.comments.id })
            .from(dbSchema.comments)
            .where(
              and(
                eq(dbSchema.comments.uuid, parentCommentUuid),
                eq(dbSchema.comments.entityType, entityType),
                eq(dbSchema.comments.entityId, entityId),
                isNull(dbSchema.comments.deletedAt),
                commentPrivacyCondition(userId, dbSchema.comments, { entityType, entityId }),
              ),
            )
            .for('share')
            .limit(1);
          if (!parent) {
            throw new Error('Parent comment not found');
          }
        }
      }
      const inserted = await insertComment({ ...commentParams, executor: tx });
      if (validated.privacy) {
        await setContentPrivacy(
          tx,
          userId,
          'comment',
          inserted.uuid,
          validated.privacy.audience,
          validated.privacy.privacyRevision,
        );
      }
      return inserted;
    });

    // Live comment update via PubSub (synchronous for real-time)
    publishCommentAddedLive(entityType, entityId, commentResult);

    // Notification via event broker (async)
    publishSocialEvent({
      type: parentCommentUuid ? 'comment.reply' : 'comment.created',
      actorId: userId,
      entityType,
      entityId,
      timestamp: Date.now(),
      metadata: {
        commentUuid: commentResult.uuid,
        ...(parentCommentUuid ? { parentCommentId: parentCommentUuid } : {}),
      },
    }).catch((err) => logger.error('[Comments] Failed to publish social event:', err));

    return commentResult;
  },

  updateComment: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'updateComment');

    const validated = validateInput(UpdateCommentInputSchema, input, 'input');
    const { commentUuid, body } = validated;
    const userId = ctx.userId!;

    const [comment] = await db.select().from(dbSchema.comments).where(eq(dbSchema.comments.uuid, commentUuid)).limit(1);

    if (!comment) {
      throw new Error('Comment not found');
    }
    requireCommentAuthor(comment, userId, 'edit');
    if (comment.deletedAt) {
      throw new Error('Cannot edit a deleted comment');
    }

    const now = new Date();
    const [updated] = await db.transaction(async (tx) => {
      const updatedComments = await tx
        .update(dbSchema.comments)
        .set({ body, updatedAt: now })
        .where(eq(dbSchema.comments.uuid, commentUuid))
        .returning();
      if (validated.privacy) {
        await setContentPrivacy(
          tx,
          userId,
          'comment',
          commentUuid,
          validated.privacy.audience,
          validated.privacy.privacyRevision,
        );
      }
      return updatedComments;
    });

    // Fetch enriched data for the response
    const [user] = await db
      .select({
        name: dbSchema.users.name,
        image: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
      })
      .from(dbSchema.users)
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
      .where(eq(dbSchema.users.id, userId))
      .limit(1);

    // Fetch vote data from vote_counts
    const { upvotes, downvotes } = await getCommentVoteCounts(commentUuid);

    // Reply count
    const replyResult = await db
      .select({ count: count() })
      .from(dbSchema.comments)
      .where(
        and(
          eq(dbSchema.comments.parentCommentId, comment.id),
          isNull(dbSchema.comments.deletedAt),
          commentPrivacyCondition(userId, dbSchema.comments, {
            entityType: comment.entityType,
            entityId: comment.entityId,
          }),
        ),
      );
    const replyCount = Number(replyResult[0]?.count || 0);

    // User's own vote
    const [myVote] = await db
      .select({ value: dbSchema.votes.value })
      .from(dbSchema.votes)
      .where(
        and(
          eq(dbSchema.votes.entityType, 'comment'),
          eq(dbSchema.votes.entityId, commentUuid),
          eq(dbSchema.votes.userId, userId),
        ),
      )
      .limit(1);

    // Get parent UUID if applicable
    let parentCommentUuid: string | null = null;
    if (updated.parentCommentId) {
      const [parentComment] = await db
        .select({ uuid: dbSchema.comments.uuid })
        .from(dbSchema.comments)
        .where(eq(dbSchema.comments.id, updated.parentCommentId))
        .limit(1);
      parentCommentUuid = parentComment?.uuid || null;
    }

    const updateResult = {
      uuid: updated.uuid,
      userId: updated.userId,
      userDisplayName: user?.displayName || user?.name || undefined,
      userAvatarUrl: user?.avatarUrl || user?.image || undefined,
      entityType: updated.entityType,
      entityId: updated.entityId,
      parentCommentUuid,
      body: updated.body,
      isDeleted: false,
      replyCount,
      upvotes,
      downvotes,
      voteScore: upvotes - downvotes,
      userVote: myVote?.value || 0,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };

    // Live comment update via PubSub (synchronous, no notification needed)
    const entityKey = `${updated.entityType}:${updated.entityId}`;
    pubsub.publishCommentEvent(entityKey, {
      __typename: 'CommentUpdated',
      comment: updateResult,
    });

    return updateResult;
  },

  deleteComment: async (
    _: unknown,
    { commentUuid }: { commentUuid: string },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    const userId = ctx.userId!;

    const [comment] = await db.select().from(dbSchema.comments).where(eq(dbSchema.comments.uuid, commentUuid)).limit(1);

    if (!comment) {
      throw new Error('Comment not found');
    }
    requireCommentAuthor(comment, userId, 'delete');
    if (comment.deletedAt) {
      return true; // Already deleted
    }

    // Use transaction to prevent race condition between reply check and delete
    await db.transaction(async (tx) => {
      const replyResult = await tx
        .select({ count: count() })
        .from(dbSchema.comments)
        .where(eq(dbSchema.comments.parentCommentId, comment.id));

      const hasReplies = Number(replyResult[0]?.count || 0) > 0;

      if (hasReplies) {
        // Soft delete — preserve thread structure
        await tx
          .update(dbSchema.comments)
          .set({ deletedAt: new Date() })
          .where(eq(dbSchema.comments.uuid, commentUuid));
      } else {
        // Hard delete
        await tx.delete(dbSchema.comments).where(eq(dbSchema.comments.uuid, commentUuid));
      }
    });

    // Live comment update via PubSub (synchronous, no notification needed)
    const entityKey = `${comment.entityType}:${comment.entityId}`;
    pubsub.publishCommentEvent(entityKey, {
      __typename: 'CommentDeleted',
      authorUserId: userId,
      parentCommentId: comment.parentCommentId,
      commentUuid,
      entityType: comment.entityType,
      entityId: comment.entityId,
    });

    return true;
  },
};
