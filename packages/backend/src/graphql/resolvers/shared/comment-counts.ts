import { and, count, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../../db/client';

/**
 * How many comments each of these items has, by the item's id. An item with none
 * is not in the answer.
 *
 * `readable` is the rule the thread behind the number is read with
 * (`comment-privacy.ts`). There is no default on purpose: a number above what its
 * thread shows tells the viewer that somebody hid something from them.
 */
export async function countComments(
  entityType: (typeof schema.comments.$inferSelect)['entityType'],
  entityIds: readonly string[],
  readable: SQL,
): Promise<Map<string, number>> {
  if (entityIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ entityId: schema.comments.entityId, total: count() })
    .from(schema.comments)
    .where(
      and(
        eq(schema.comments.entityType, entityType),
        inArray(schema.comments.entityId, [...entityIds]),
        isNull(schema.comments.deletedAt),
        readable,
      ),
    )
    .groupBy(schema.comments.entityId);
  return new Map(rows.map(({ entityId, total }) => [entityId, Number(total)]));
}
