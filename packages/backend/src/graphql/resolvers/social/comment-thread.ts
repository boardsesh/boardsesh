import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { ConnectionContext, SocialEntityType } from '@boardsesh/shared-schema';
import { executeRows } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { isThreadPlace, threadOf } from '../../../services/hosted-beta/log-thread';
import { CommentsInputSchema } from '../../../validation/schemas';
import { canReadSocialEntity, commentPrivacyCondition } from '../shared/activity-privacy';
import { validateInput } from '../shared/helpers';
import { isAtPlace, type SocialPlace } from '../shared/social-places';
import { isThreadOpen } from './comment-target';
import { readableSocialEntityIds } from './entity-read-access';

export type CommentRow = {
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

export function mapCommentRow(row: CommentRow) {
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

const NOTHING = { comments: [], totalCount: 0, hasMore: false };

/**
 * Everywhere the comments of this item are: the item itself, or for a log and a video
 * their one thread (`threadsOf`). Empty when this viewer can't read it.
 */
async function placesToRead(
  item: SocialPlace & { entityType: SocialEntityType },
  viewerId: string | null,
  ctx: ConnectionContext,
) {
  if (isThreadPlace(item)) {
    return threadOf(item, viewerId);
  }
  const { entityType, entityId } = item;
  const isReadable =
    (await canReadSocialEntity(entityType, entityId, viewerId)) &&
    // Holding a thread UUID does not grant access to the wall behind it.
    (await readableSocialEntityIds(entityType, [entityId], viewerId)).has(entityId) &&
    (await isThreadOpen(ctx, item));
  return isReadable ? [item] : [];
}

/** The `comments` query: one page of a thread, or of the replies to one comment in it. */
export async function commentThread(_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) {
  const validated = validateInput(CommentsInputSchema, input, 'input');
  const { entityType, entityId, parentCommentUuid, sortBy, limit, offset } = validated;
  const viewerId = (ctx.isAuthenticated && ctx.userId) || null;

  // Every statement below reads comments at these places alone, so the reply-author walk
  // starts from the viewer's comments there.
  const places = await placesToRead({ entityType, entityId }, viewerId, ctx);
  if (places.length === 0) {
    return NOTHING;
  }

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
          isAtPlace(dbSchema.comments, places),
          commentPrivacyCondition(viewerId, dbSchema.comments, places),
        ),
      )
      .limit(1);

    if (!parentComment) {
      return NOTHING;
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
        isAtPlace(dbSchema.comments, places),
        commentPrivacyCondition(viewerId, dbSchema.comments, places),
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
      ${viewerId ? sql`COALESCE(my_vote."value", 0)` : sql`0`} as "userVote"
    FROM "comments" c
    INNER JOIN "users" u ON c."user_id" = u."id"
    LEFT JOIN "user_profiles" up ON c."user_id" = up."user_id"
    LEFT JOIN "comments" parent_c ON c."parent_comment_id" = parent_c."id"
    LEFT JOIN (
      SELECT r."parent_comment_id", COUNT(*) as cnt
      FROM "comments" r
      WHERE r."parent_comment_id" IS NOT NULL AND r."deleted_at" IS NULL
        AND ${commentPrivacyCondition(viewerId, { uuid: sql`r."uuid"`, userId: sql`r."user_id"`, parentCommentId: sql`r."parent_comment_id"`, entityType: sql`r."entity_type"`, entityId: sql`r."entity_id"` }, places)}
        AND ${isAtPlace({ entityType: sql`r."entity_type"`, entityId: sql`r."entity_id"` }, places)}
      GROUP BY r."parent_comment_id"
    ) reply_cnt ON reply_cnt."parent_comment_id" = c."id"
    LEFT JOIN "vote_counts" vc ON vc."entity_type" = 'comment' AND vc."entity_id" = c."uuid"
    ${
      viewerId
        ? sql`LEFT JOIN "votes" my_vote ON my_vote."entity_type" = 'comment' AND my_vote."entity_id" = c."uuid" AND my_vote."user_id" = ${viewerId}`
        : sql``
    }
    WHERE ${isAtPlace({ entityType: sql`c."entity_type"`, entityId: sql`c."entity_id"` }, places)}
      AND ${parentCommentFilter}
      AND ${commentPrivacyCondition(viewerId, { uuid: sql`c."uuid"`, userId: sql`c."user_id"`, parentCommentId: sql`c."parent_comment_id"`, entityType: sql`c."entity_type"`, entityId: sql`c."entity_id"` }, places)}
    ORDER BY ${orderByClause}, c."id" DESC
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
}
