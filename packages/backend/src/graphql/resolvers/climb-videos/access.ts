import { eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climbVideoPostingStops } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { videosUnderLog } from '../../../services/hosted-beta/log-thread';
import { acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { isWatchingOpenFor, postingSwitch } from '../../../services/hosted-beta/switches';

const refusals = {
  /** Not for this climber, or not on this climb. */
  CLIMB_VIDEO_UNAVAILABLE: 'Video unavailable',
  CLIMB_VIDEO_SLOT_TAKEN: 'A video already occupies this climb',
  CLIMB_VIDEO_LIMIT: 'Video limit reached',
  CLIMB_VIDEO_ID_REUSED: 'This id belongs to another video',
  /** The Worker did not answer. The same request can work in a moment. */
  CLIMB_VIDEO_BUSY: 'Video service unavailable',
  CLIMB_VIDEO_POSTING_STOPPED: "You can't post videos any more",
  /** They can't watch right now, and comments go with that. */
  CLIMB_VIDEO_COMMENTS_OFF: "You can't comment on videos right now",
  /** Not theirs, not of the climb of the video, or not here yet. */
  CLIMB_VIDEO_LOG: 'Pick one of your own logs of this climb',
  /** Not accepted yet, or an older version. Once they accept, the same request works. */
  CLIMB_VIDEO_RULES: 'Accept the video rules first',
  /** They don't follow each other, one blocks the other, or the friend can't open the climb or post. Never which. */
  CLIMB_VIDEO_FRIEND: "You can't post a video for this climber",
  /** Reporting your own video, or taking it off a wall. Deleting it is what they want. */
  CLIMB_VIDEO_OWN: 'This is your own video',
  /** Not taken down, taken off a wall by its owner, or looked at twice already. */
  CLIMB_VIDEO_APPEAL_CLOSED: "You can't ask us to look at this video again",
  /** Something came in since the admin loaded the queue, or another admin was first. */
  CLIMB_VIDEO_REVIEW_CHANGED: 'Something changed. Look at this video again',
};

export const refusal = (code: keyof typeof refusals) => new GraphQLError(refusals[code], { extensions: { code } });

/** Null when signed out. */
export const viewerOf = ({ isAuthenticated, userId }: ConnectionContext) => (isAuthenticated && userId ? userId : null);

/** Posting is open to this climber. An admin can still have stopped them, see `isPostingStopped`. */
export async function isPostingOpen(ctx: ConnectionContext): Promise<boolean> {
  const viewerId = viewerOf(ctx);
  return viewerId !== null && (await postingSwitch.isOnFor(viewerId));
}

export const canWatch = (ctx: ConnectionContext) => isWatchingOpenFor(viewerOf(ctx));

/** What a climber needs before they write on a video, or change what they wrote there. */
export async function requireVideoCommenting(ctx: ConnectionContext, userId: string) {
  if (!(await canWatch(ctx))) {
    throw refusal('CLIMB_VIDEO_COMMENTS_OFF');
  }
  await requireNoPostingStop(userId);
  await requireRules(userId);
}

/**
 * What they write on a log is read under the videos on it too, so the same goes for that,
 * but only on such a log and for whoever has videos at all. The stop also after they
 * reported each of the videos, or that would be the way around it. The rules only for a client
 * that can show them: the apps from before videos, and www, would refuse the comment for good
 * and couldn't say why.
 */
export async function requireLogCommenting(logUuid: string, userId: string, canShowVideoRules: boolean) {
  const underVideos = await videosUnderLog(logUuid, userId);
  if (underVideos) {
    await requireNoPostingStop(userId);
  }
  if (underVideos?.canWatchOne && canShowVideoRules) {
    await requireRules(userId);
  }
}

export async function requireNoPostingStop(userId: string) {
  if (await isPostingStopped(userId)) {
    throw refusal('CLIMB_VIDEO_POSTING_STOPPED');
  }
}

export async function requireRules(userId: string) {
  if (!countsAsAccepted(await acceptedRulesVersion(userId))) {
    throw refusal('CLIMB_VIDEO_RULES');
  }
}

/** An admin stopped this climber posting, comments on videos too. What they posted before stays up. */
export async function isPostingStopped(userId: string) {
  const [stop] = await db
    .select({ userId: climbVideoPostingStops.userId })
    .from(climbVideoPostingStops)
    .where(eq(climbVideoPostingStops.userId, userId));
  return stop !== undefined;
}
