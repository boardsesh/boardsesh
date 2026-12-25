import { and, eq, exists, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import * as schema from '@boardsesh/db/schema';
import { publicClimbCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import {
  contentVisibilityCondition,
  entityOwnerCondition,
  notBlockedCondition,
  userActivityVisibilityCondition,
} from '../../../services/privacy';

/**
 * Who acted: whether a notification or feed row may name its actor to this
 * viewer. Whether the row itself may be shown is `activity-privacy.ts`.
 */

// Predicate construction must not depend on a database connection or its mocks.
const queryBuilder = new QueryBuilder();

/**
 * The notification and feed row types that announce a climb's publication,
 * naming its author: the only rows on which the author of a published, listed
 * climb is public with it. Feed rows use `new_climb` alone.
 */
const CLIMB_AUTHORSHIP_ROW_TYPES = ['new_climb', 'new_climb_global'] as const;

/**
 * Whether the viewer may see who acted on an entity (a notification's or feed
 * row's actor). `rowType` is the row's own notification or feed type.
 *
 * A climb has no audience. Who set a published, listed climb is public with
 * it, so on a row announcing that climb (`new_climb`, `new_climb_global`) its
 * author is named to everyone, a private account included. Every other row
 * about a climb is activity and keeps its actor's account privacy, the
 * author's own included: a comment reply stored with no `comment_id` (the
 * inline writer, or a reply deleted since) names a private commenter only to
 * who may see them. The author of a draft or an unlisted climb keeps their
 * account privacy too, and so does the author of a climb on a spray wall the
 * viewer may not read. Every other entity type keeps its item audience. Nobody
 * is named across a block, the author of a published climb included.
 *
 * Whether the row may be shown at all is a separate test: an inbox or feed
 * pairs this with `socialEntityPrivacyCondition`, which keeps a draft
 * and an unlisted climb out for everyone but the owner.
 */
export function entityActorVisibilityCondition(
  entityType: SQLWrapper,
  entityId: SQLWrapper,
  actorId: SQLWrapper,
  viewerId: string | null | undefined,
  rowType: SQLWrapper,
): SQL {
  const climb = alias(schema.boardClimbs, 'privacy_actor_climb');
  const announcesActorsPublicClimb = sql`(${rowType}::text IN (${sql.join(
    CLIMB_AUTHORSHIP_ROW_TYPES.map((type) => sql`${type}`),
    sql`, `,
  )}) AND ${notBlockedCondition(actorId, viewerId)} AND ${exists(
    queryBuilder
      .select({ uuid: climb.uuid })
      .from(climb)
      .where(
        and(
          eq(climb.uuid, entityId),
          eq(climb.userId, actorId),
          publicClimbCondition(climb),
          sprayClimbVisibilityCondition({ boardType: climb.boardType, layoutId: climb.layoutId }, viewerId),
        ),
      ),
  )})`;
  return sql`(CASE WHEN ${entityType}::text = 'climb'
    THEN (${announcesActorsPublicClimb} OR ${userActivityVisibilityCondition(actorId, viewerId)})
    ELSE ${contentVisibilityCondition(entityType, entityId, actorId, viewerId)} END)`;
}

/**
 * Whether a notification of `type` about this item may name its actor to the
 * viewer, in one round trip: the item's owner hears about every like on it but
 * a blocked climber's, and anyone else needs
 * {@link entityActorVisibilityCondition} to allow it.
 * The same pair `notificationPrivacyCondition` applies when the inbox is read.
 */
export async function canSeeActorOnEntity(
  entityType: string,
  entityId: string,
  actorId: string,
  viewerId: string,
  type: string,
): Promise<boolean> {
  const entityTypeText = sql`${entityType}::text`;
  const entityIdText = sql`${entityId}::text`;
  const [result] = await db
    .select({
      allowed: sql<boolean>`((${entityOwnerCondition(entityTypeText, entityIdText, viewerId)} AND ${notBlockedCondition(sql`${actorId}::text`, viewerId)})
        OR ${entityActorVisibilityCondition(
          entityTypeText,
          entityIdText,
          sql`${actorId}::text`,
          viewerId,
          sql`${type}::text`,
        )})`,
    })
    .from(sql`(SELECT 1) privacy_actor_check`);
  return result?.allowed === true;
}
