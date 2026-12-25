import { eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climbVideoPostingStops } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { canSignPlayback } from '../../../services/hosted-beta/playback-links';
import { acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { commentsSwitch, postingSwitch, watchingSwitch } from '../../../services/hosted-beta/switches';

const refusals = {
  /** Not for this climber, or not on this climb. */
  CLIMB_VIDEO_UNAVAILABLE: 'Video unavailable',
  CLIMB_VIDEO_LIMIT: 'Video limit reached',
  CLIMB_VIDEO_ID_REUSED: 'This id belongs to another video',
  /** The Worker did not answer. The same request can work in a moment. */
  CLIMB_VIDEO_BUSY: 'Video service unavailable',
  CLIMB_VIDEO_POSTING_STOPPED: "You can't post videos any more",
  /** Comments on videos are not on for this climber. */
  CLIMB_VIDEO_COMMENTS_OFF: "You can't comment on videos right now",
  /** Not accepted yet, or an older version. Once they accept, the same request works. */
  CLIMB_VIDEO_RULES: 'Accept the video rules first',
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

/** Without a key for the links there is nothing to watch, so say so. */
export const canWatch = async (ctx: ConnectionContext) =>
  canSignPlayback() && (await watchingSwitch.isOnFor(viewerOf(ctx)));

/** Reading and writing comments on videos. Without watching there is nothing to talk about. */
export const areCommentsOpen = async (ctx: ConnectionContext) =>
  (await canWatch(ctx)) && (await commentsSwitch.isOnFor(viewerOf(ctx)));

/** What a climber needs before they write on a video, or change what they wrote there. */
export async function requireVideoCommenting(ctx: ConnectionContext, userId: string) {
  if (!(await areCommentsOpen(ctx))) {
    throw refusal('CLIMB_VIDEO_COMMENTS_OFF');
  }
  if (await isPostingStopped(userId)) {
    throw refusal('CLIMB_VIDEO_POSTING_STOPPED');
  }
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
