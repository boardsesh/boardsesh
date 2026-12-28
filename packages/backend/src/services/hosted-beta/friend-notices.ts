import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  climbVideoNotices as contexts,
  notifications,
  userProfiles,
  users,
  type HostedBetaRow,
} from '@boardsesh/db/schema';
import type { Notification } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import type { CLIMB_VIDEO_FRIEND_NOTICE_TYPES } from '../../graphql/resolvers/shared/notification-feed-types';
import { logger } from '../../utils/logger';
import { publishNamelessNotices } from '../nameless-notices';
import { queueFriendVideoPush } from './friend-push';
import { enrichVideoNotices } from './notices';

// What two climbers hear about a video that one filmed of the other
// (docs/operations/hosted-beta.md, "A video for a friend"). `requestNoticeCondition` decides
// on every read whether it still shows, so nobody has to delete one.

type FriendNotice = {
  type: (typeof CLIMB_VIDEO_FRIEND_NOTICE_TYPES)[number];
  recipientId: string;
  /** The other of the two. Null once that account is gone. */
  actorId: string | null;
};

/** In the caller's transaction, which holds both accounts. Goes to the open app once that is committed. */
export async function sendFriendNotice(
  tx: DbTransaction,
  { id: videoId, boardName, climbUuid }: Pick<HostedBetaRow, 'id' | 'boardName' | 'climbUuid'>,
  notice: FriendNotice,
) {
  const [written] = await tx
    .insert(notifications)
    .values({ ...notice, uuid: randomUUID(), entityId: videoId })
    .returning();
  await tx.insert(contexts).values({ notificationUuid: written.uuid, videoId, boardName, climbUuid });
  publishNamelessNotices(tx, [written], enrichFriendNotices);
  return written;
}

/** Asks the friend for their yes, once the video is there to watch. */
export async function askFriend(tx: DbTransaction, video: HostedBetaRow) {
  const { userId: actorId, forUserId: recipientId } = video;
  if (!actorId || !recipientId) {
    return;
  }
  const { uuid } = await sendFriendNotice(tx, video, { type: 'climb_video_for_you', recipientId, actorId });
  try {
    // A savepoint: they still get the notice, and the video is still ready, when the push can't be queued.
    await tx.transaction((push) => queueFriendVideoPush(push, { uuid, recipientId, actorId }));
  } catch (error) {
    logger.error('[HostedBeta] A push about a video for a friend was not queued', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
  }
}

async function enrichFriendNotices(notices: Notification[], recipientId: string) {
  await enrichVideoNotices(notices, recipientId);
  for (const notice of notices) {
    if (!notice.actorId) {
      continue;
    }
    const [actor] = await db
      .select({
        name: users.name,
        image: users.image,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
      })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(eq(users.id, notice.actorId));
    notice.actorDisplayName = actor?.displayName || actor?.name || undefined;
    notice.actorAvatarUrl = actor?.avatarUrl || actor?.image || undefined;
  }
}
