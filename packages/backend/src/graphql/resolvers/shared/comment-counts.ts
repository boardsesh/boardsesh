import { and, count, eq, exists, isNull, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { isAtPlace, placeKey, type SocialPlace } from './social-places';

const { comments } = schema;

/** A thread has no place for a reply whose comment went with somebody's account. */
export function hasPlaceInThread(): SQL {
  const parent = alias(comments, 'answered_comment');
  const isAnswered = db.select({ id: parent.id }).from(parent).where(eq(parent.id, comments.parentCommentId));
  return or(isNull(comments.parentCommentId), exists(isAnswered))!;
}

/**
 * How many comments there are at each of these places, by `placeKey`. A place with none
 * is not in the answer.
 *
 * `readable` is the rule the thread behind the number is read with
 * (`comment-privacy.ts`). There is no default on purpose: a number above what its
 * thread shows tells the viewer that somebody hid something from them.
 */
export async function countCommentsAt(places: readonly SocialPlace[], readable: SQL): Promise<Map<string, number>> {
  if (places.length === 0) {
    return new Map();
  }
  const { entityType, entityId } = comments;
  const rows = await db
    .select({ entityType, entityId, total: count() })
    .from(comments)
    .where(and(isAtPlace(comments, places), isNull(comments.deletedAt), readable))
    .groupBy(entityType, entityId);
  return new Map(rows.map((row) => [placeKey(row), Number(row.total)]));
}

/** `countCommentsAt` for items of one kind, by the item's id. */
export async function countComments(
  entityType: (typeof comments.$inferSelect)['entityType'],
  entityIds: readonly string[],
  readable: SQL,
): Promise<Map<string, number>> {
  const places = entityIds.map((entityId) => ({ entityType, entityId }));
  const totals = await countCommentsAt(places, readable);
  return new Map(
    entityIds.flatMap((entityId) => {
      const total = totals.get(placeKey({ entityType, entityId }));
      return total === undefined ? [] : [[entityId, total] as const];
    }),
  );
}
