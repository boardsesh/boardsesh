import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { climbVideoEntityId, climbVideoOnLogCondition } from '@boardsesh/db/queries';
import { boardseshTicks as logs, hostedBetaVideos as videos, notifications } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import type { ThreadPlace } from './log-thread';

/**
 * The log and every video on it, whoever may see them and whatever state they are in. This
 * is for what their own climber hears, and to them it is always one conversation.
 */
async function wholeConversation({
  entityType,
  entityId,
}: ThreadPlace): Promise<{ logUuid?: string; videoIds: string[] }> {
  let logUuid: string | undefined = entityId;
  if (entityType === 'climb_video') {
    const [log] = await db
      .select({ uuid: logs.uuid })
      .from(videos)
      .innerJoin(logs, climbVideoOnLogCondition())
      .where(eq(videos.id, climbVideoEntityId(sql`${entityId}`)));
    logUuid = log?.uuid;
  }
  if (logUuid === undefined) {
    return { videoIds: [entityId] };
  }
  const onIt = await db
    .select({ id: videos.id })
    .from(videos)
    .innerJoin(logs, climbVideoOnLogCondition())
    .where(eq(videos.tickUuid, logUuid));
  return { logUuid, videoIds: onIt.map(({ id }) => id) };
}

/**
 * Whether this climber heard before that the other one likes this log or a video on it.
 * One of any age counts: whoever takes a like back and likes it again, here or at the
 * other end, is no news. Both writers in events/ ask this.
 */
export async function wasToldAboutLike(actorId: string, recipientId: string, place: ThreadPlace): Promise<boolean> {
  const { logUuid, videoIds } = await wholeConversation(place);
  const [told] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.actorId, actorId),
        eq(notifications.recipientId, recipientId),
        or(
          logUuid === undefined
            ? undefined
            : and(eq(notifications.type, 'vote_on_tick'), eq(notifications.entityId, logUuid)),
          and(eq(notifications.type, 'vote_on_climb_video'), inArray(notifications.entityId, videoIds)),
        ),
      ),
    )
    .limit(1);
  return told !== undefined;
}
