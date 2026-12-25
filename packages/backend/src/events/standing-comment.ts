import { and, eq, isNull } from 'drizzle-orm';
import { comments } from '@boardsesh/db/schema';
import { db } from '../db/client';

/**
 * The comment an event is about, or nothing when it was deleted since. An event can
 * arrive late, or twice, and may not bring back what its writer took away.
 */
export async function standingComment(commentUuid: string) {
  const [comment] = await db
    .select({
      id: comments.id,
      body: comments.body,
      entityType: comments.entityType,
      entityId: comments.entityId,
    })
    .from(comments)
    .where(and(eq(comments.uuid, commentUuid), isNull(comments.deletedAt)))
    .limit(1);
  return comment;
}
