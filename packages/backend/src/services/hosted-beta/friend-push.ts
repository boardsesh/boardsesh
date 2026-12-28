import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { climbVideoEntityId } from '@boardsesh/db/queries';
import {
  boardClimbs,
  hostedBetaVideos as videos,
  notificationDeliveries as deliveries,
  notifications,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { notificationPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { pushStrings } from '../push-catalogs';
import { enqueueRequestPush } from '../request-notification-push';
import { openableClimbCondition } from './admission';
import { isWatchingOpenFor } from './switches';

const FRIEND_PUSH_LOCK = 0x46524e44;
const TYPE = 'climb_video_for_you';

type AboutFriend = { uuid: string; recipientId: string; actorId: string };

/**
 * One push an hour from the same climber, so a whole session of videos is one push. The rest
 * is only in the inbox. It also counts for the pushes about requests that somebody gets a day.
 */
export async function queueFriendVideoPush(tx: DbTransaction, { uuid, recipientId, actorId }: AboutFriend) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${FRIEND_PUSH_LOCK}, hashtext(${`${actorId}:${recipientId}`}))`);
  const [lately] = await tx
    .select({ id: deliveries.id })
    .from(notifications)
    .innerJoin(deliveries, eq(deliveries.notificationUuid, notifications.uuid))
    .where(
      and(
        eq(notifications.recipientId, recipientId),
        eq(notifications.actorId, actorId),
        eq(notifications.type, TYPE),
        gt(notifications.createdAt, sql`clock_timestamp() - interval '1 hour'`),
      ),
    )
    .limit(1);
  if (!lately) {
    await enqueueRequestPush(tx, uuid, recipientId);
  }
}

type Delivery = Pick<typeof deliveries.$inferSelect, 'notificationUuid' | 'recipientId' | 'locale' | 'ticketId'>;

/**
 * What goes to the phone, asked again before each try to send it. Null once they answered or
 * read the notice, whoever filmed it cancelled, or watching is off for them.
 */
// i18n-keep notifications.push.requestTitle
// i18n-keep notifications.push.requestAnonymous
// i18n-keep notifications.push.videoForYouBody
export async function friendVideoPushTarget(
  { notificationUuid, recipientId, locale, ticketId }: Delivery,
  tx: DbTransaction,
) {
  if (!(await isWatchingOpenFor(recipientId))) {
    return null;
  }
  const [notice] = await tx
    .select({
      videoId: videos.id,
      climbName: boardClimbs.name,
      actorName: sql<string | null>`COALESCE(NULLIF(${userProfiles.displayName}, ''), ${users.name})`,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.actorId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .innerJoin(videos, eq(videos.id, climbVideoEntityId(notifications.entityId)))
    .leftJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, videos.climbUuid),
        eq(boardClimbs.boardType, videos.boardName),
        openableClimbCondition(recipientId),
      ),
    )
    .where(
      and(
        eq(notifications.uuid, notificationUuid),
        eq(notifications.recipientId, recipientId),
        eq(notifications.type, TYPE),
        // The later look, for what became of a push that is out, goes on when they read it.
        ticketId ? undefined : isNull(notifications.readAt),
        notificationPrivacyCondition(recipientId),
      ),
    )
    .limit(1);
  if (!notice) {
    return null;
  }
  const push = pushStrings(locale);
  const name = notice.actorName || push.requestAnonymous;
  return {
    copy: {
      title: notice.climbName || push.requestTitle,
      // A function, so that a `$&` in somebody's name stays what it is.
      body: push.videoForYouBody.replaceAll('{{name}}', () => name),
    },
    data: { type: TYPE, notificationUuid, videoId: notice.videoId },
  };
}
