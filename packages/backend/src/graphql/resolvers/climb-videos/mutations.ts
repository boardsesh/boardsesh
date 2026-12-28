import { and, eq, isNotNull, type SQL } from 'drizzle-orm';
import { climbVideoClimbOpenCondition, mutualFollowCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos, users, type HostedBetaRow } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoUpload } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { captureBackendEvent } from '../../../services/analytics/posthog';
import { admitUpload, readableClimbQuery } from '../../../services/hosted-beta/admission';
import { ONE_DAY, isOverdue, removeOwnVideo, settlePostedVideo } from '../../../services/hosted-beta/lifecycle';
import { closeVideo, logForNewVideo, moveToLog } from '../../../services/hosted-beta/logs';
import { acceptRules, acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { isWatchingOpenFor, postingSwitch } from '../../../services/hosted-beta/switches';
import { PART_BYTES, beginEditedUpload, getStatus, partCount, removeVideo } from '../../../services/hosted-beta/worker';
import { lockReachableAccount } from '../../../services/user-blocks';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { canWatch, isPostingOpen, isPostingStopped, refusal } from './access';
import { findFittingBoard, holdBoard } from './boards';
import {
  ClimbVideoBoardSchema,
  ClimbVideoIdSchema,
  ClimbVideoLogSchema,
  PostClimbVideoInputSchema,
  type PostedClip,
  type PostedOn,
} from './input';
import { listVideos } from './list';
import { requireRoom } from './room';

// Failed and deleted videos leave room for others, but each can have cost a run
// of the encoder that everybody shares. Twice what may stay, so that every video
// of a full day can be redone once. What 40 cost: docs/operations/hosted-beta.md#limits.
const MAX_TRIES_A_DAY = 40;

async function findVideo(database: Pick<typeof db, 'select'>, id: string): Promise<HostedBetaRow | undefined> {
  const [video] = await database.select().from(videos).where(eq(videos.id, id));
  return video;
}

/**
 * The other one of the two is somebody who can get a video from this climber. One answer, whatever is in the way.
 * Except that an admin stopped them posting: this refusal would tell. They hear it themself when they say yes.
 */
async function requireFriend(friendId: string, userId: string) {
  // First, so that no id from a phone gets to PostHog unless it is one of somebody they follow.
  if (friendId === userId || !(await followEachOther(db, friendId, userId))) {
    throw refusal('CLIMB_VIDEO_FRIEND');
  }
  const isOpen = await Promise.all([postingSwitch.isOnFor(friendId), isWatchingOpenFor(friendId)]);
  if (isOpen.includes(false)) {
    throw refusal('CLIMB_VIDEO_FRIEND');
  }
}

async function followEachOther(database: Pick<typeof db, 'select'>, friendId: string, userId: string) {
  const [friend] = await database
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, friendId), mutualFollowCondition(users.id, userId)));
  return friend !== undefined;
}

/** For `admitUpload`: the two follow each other, and no block comes in between while the video is written. */
const holdFriend = (friendId: string, userId: string) => ({
  id: friendId,
  hold: async (tx: DbTransaction) => {
    if (!(await lockReachableAccount(tx, friendId, userId)) || !(await followEachOther(tx, friendId, userId))) {
      throw refusal('CLIMB_VIDEO_FRIEND');
    }
  },
});

/** They have to be able to open the climb too, or they could never say yes. */
async function requireOpenForFriend(tx: DbTransaction, videoId: string, friendId: string) {
  const [open] = await tx
    .select({ id: videos.id })
    .from(videos)
    .where(and(eq(videos.id, videoId), climbVideoClimbOpenCondition(friendId)));
  if (!open) {
    throw refusal('CLIMB_VIDEO_FRIEND');
  }
}

/** The row for this id: the one that is there, or a new one. Undefined when the video was deleted. */
async function reserveVideo(
  clip: PostedClip,
  { boardUuid, tickUuid: namedLog, forUserId }: PostedOn,
  userId: string,
  ctx: ConnectionContext,
): Promise<HostedBetaRow | undefined> {
  const known = await findVideo(db, clip.id);
  if (known) {
    return known;
  }
  // Only for a new video. One that the server has came in under the rules of its day.
  if (!countsAsAccepted(await acceptedRulesVersion(userId))) {
    throw refusal('CLIMB_VIDEO_RULES');
  }
  // Only the Worker still knows an id once its row is cleared away. Ask before
  // the climb and the limits, which could be in the way of saying so.
  const { status } = await getStatus(clip.id).catch(() => {
    throw refusal('CLIMB_VIDEO_BUSY');
  });
  if (status === 'deleted') {
    return undefined;
  }
  await applyRateLimit(ctx, MAX_TRIES_A_DAY, 'climb-video-start', { windowMs: ONE_DAY }).catch(() => {
    throw refusal('CLIMB_VIDEO_LIMIT');
  });
  if (forUserId !== null) {
    await requireFriend(forUserId, userId);
  }
  const fittingBoard = await findFittingBoard(boardUuid, clip, userId);
  const admit = async (tx: DbTransaction) => {
    // The same request can have been here a moment earlier.
    const earlier = await findVideo(tx, clip.id);
    if (earlier) {
      return { video: earlier, isNew: false };
    }
    await requireRoom(tx, userId, clip, forUserId);
    const postedAt = new Date();
    const cleanupAfter = new Date(postedAt.getTime() + ONE_DAY);
    const boardId = await holdBoard(tx, fittingBoard);
    // A friend is on it, so it goes on no log of this climber. `awaiting_since` keeps it from
    // everybody. The audience is for a backend from before that column.
    const { tickUuid, ownAudience } = forUserId
      ? { tickUuid: null, ownAudience: 'only_me' as const }
      : await logForNewVideo(tx, clip, userId, namedLog);
    const waiting = forUserId ? { forUserId, awaitingSince: postedAt } : {};
    const [created] = await tx
      .insert(videos)
      .values({ ...clip, ...waiting, boardId, tickUuid, userId, status: 'UPLOADING', postedAt, cleanupAfter })
      .onConflictDoNothing()
      .returning();
    if (created && ownAudience) {
      await closeVideo(tx, clip.id, userId, ownAudience);
    }
    if (created && forUserId) {
      await requireOpenForFriend(tx, clip.id, forUserId);
    }
    // Somebody else holds this id since a moment ago.
    return { video: created ?? (await findVideo(tx, clip.id)), isNew: Boolean(created) };
  };
  const reserved = await admitUpload(clip, userId, admit, forUserId ? holdFriend(forUserId, userId) : undefined);
  if (!reserved) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
  }
  if (reserved.isNew) {
    captureBackendEvent('Climb Video Posted', { properties: forUserId ? { forFriend: true } : {} });
  }
  return reserved.video;
}

/** Whose it is, for whoever posts it. A friend who said yes has it by now, and it stays the same video. */
function isPostedBy(video: HostedBetaRow, userId: string, forUserId: string | null) {
  if (video.awaitingSince !== null) {
    // The friend can have deleted their account since. The sweep is about to let go of it.
    return video.userId === userId && forUserId !== null && (video.forUserId ?? forUserId) === forUserId;
  }
  return forUserId === null ? video.userId === userId : video.userId === forUserId && video.filmedById === userId;
}

function isSameVideo(video: HostedBetaRow, clip: PostedClip, userId: string, forUserId: string | null) {
  // A pilot clip has no posted_at. Its id never turns into a public video.
  return (
    isPostedBy(video, userId, forUserId) &&
    video.postedAt !== null &&
    (Object.keys(clip) as (keyof PostedClip)[]).every((field) => video[field] === clip[field])
  );
}

type Verdict = Pick<HostedBetaRow, 'status' | 'failureReason'>;

/** Without a verdict the video is gone, and nothing is left to say why. */
const nothingToSend = ({ id, bytes }: PostedClip, verdict?: Verdict): ClimbVideoUpload => ({
  id,
  state: verdict?.status ?? 'REMOVED',
  failure: verdict?.status === 'FAILED' ? verdict.failureReason : null,
  partSize: PART_BYTES,
  urls: [],
  uploadedParts:
    !verdict || verdict.status === 'FAILED' ? [] : Array.from({ length: partCount(bytes) }, (_, index) => index + 1),
});

/** Links for what is missing, or how the video is doing once all of it is there. */
async function describeUpload(video: HostedBetaRow, clip: PostedClip, userId: string): Promise<ClimbVideoUpload> {
  if (video.userId !== userId) {
    // The friend said yes, so all of it arrived. The rest is theirs to know.
    return nothingToSend(clip, { status: 'READY', failureReason: null });
  }
  const { id, bytes, trimStartMs, trimEndMs, muted, coverAtMs } = clip;
  let isAllThere = video.status !== 'UPLOADING';
  if (!isAllThere && !isOverdue(video)) {
    if (!(await readableClimbQuery(db, video, userId)).length) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    const upload = await beginEditedUpload(id, bytes, { trimStartMs, trimEndMs, muted, coverAtMs }).catch(() => {
      throw refusal('CLIMB_VIDEO_BUSY');
    });
    if (upload && upload.uploadedParts.length < upload.partUrls.length) {
      const { partUrls: urls, uploadedParts } = upload;
      return { id, state: 'UPLOADING', failure: null, partSize: PART_BYTES, urls, uploadedParts };
    }
    isAllThere = upload !== null;
  }
  // The Worker can be further than the row. When it is out of reach, the row is
  // still right about a video that has all its parts.
  const latest = await settlePostedVideo(video).catch(() => {
    if (isAllThere) {
      return video;
    }
    throw refusal('CLIMB_VIDEO_BUSY');
  });
  if (latest?.status === 'UPLOADING' && !isAllThere) {
    throw refusal('CLIMB_VIDEO_ID_REUSED');
  }
  return nothingToSend(clip, latest);
}

/** A posted video of the caller, whatever became of it. */
async function requireOwnVideo(id: string, ctx: ConnectionContext, action: string) {
  const { userId } = ctx;
  if (!userId) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
  }
  await applyRateLimit(ctx, 60, action);
  const isOwn = and(eq(videos.id, id), eq(videos.userId, userId), isNotNull(videos.postedAt));
  const [video] = await db.select().from(videos).where(isOwn);
  if (!video) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
  }
  return { userId, isOwn, video };
}

async function describeOwnVideo(userId: string, isOwn: SQL | undefined, ctx: ConnectionContext) {
  const [video] = await listVideos(userId, isOwn, { limit: 1, hasPosters: await canWatch(ctx) });
  if (!video) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
  }
  return video;
}

export const climbVideoMutations = {
  // Also how a phone resumes. The same id is the same video every time, so a
  // lost reply, two calls at once or a call that died halfway change nothing.
  postClimbVideo: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    if (!ctx.userId || !(await isPostingOpen(ctx))) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 60, 'climb-video-post');
    if (await isPostingStopped(ctx.userId)) {
      throw refusal('CLIMB_VIDEO_POSTING_STOPPED');
    }
    // Apart from the rest, which has to be the same every time. A video keeps the board
    // and the log it was first posted with, whatever a phone that resumes says. Not whom it
    // is for: that is checked too, or a video for a friend could go up as this climber's own.
    const { boardUuid, tickUuid, forUserId, ...clip } = validateInput(PostClimbVideoInputSchema, input);
    const video = await reserveVideo(clip, { boardUuid, tickUuid, forUserId }, ctx.userId, ctx);
    if (!video?.userId) {
      return nothingToSend(clip);
    }
    if (!isSameVideo(video, clip, ctx.userId, forUserId)) {
      throw refusal('CLIMB_VIDEO_ID_REUSED');
    }
    return describeUpload(video, clip, ctx.userId);
  },

  acceptClimbVideoRules: async (_: unknown, { version }: { version: number }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'climb-video-rules');
    // Nobody can agree to rules they were not shown, an older version or one to come.
    if (version !== CLIMB_VIDEO_RULES_VERSION) {
      throw refusal('CLIMB_VIDEO_RULES');
    }
    await acceptRules(ctx.userId!, version);
    return true;
  },

  // Like deleting, this never depends on who may post: it can take a name off a video.
  setClimbVideoBoard: async (_: unknown, args: unknown, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const { id, boardUuid } = validateInput(ClimbVideoBoardSchema, args);
    const { userId, isOwn, video } = await requireOwnVideo(id, ctx, 'climb-video-board');
    const fittingBoard = await findFittingBoard(boardUuid, video, userId);
    await db.transaction(async (tx) => {
      // The board before the video, as a merge of two boards takes them.
      const boardId = await holdBoard(tx, fittingBoard);
      await tx.update(videos).set({ boardId }).where(isOwn);
    });
    return describeOwnVideo(userId, isOwn, ctx);
  },

  // It can open a video to more people, those who may read that log, and that is for its
  // climber to do whenever they like. The log decides, so the video's own say goes.
  setClimbVideoLog: async (_: unknown, args: unknown, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const { id, tickUuid } = validateInput(ClimbVideoLogSchema, args);
    const { userId, isOwn, video } = await requireOwnVideo(id, ctx, 'climb-video-log');
    if (!tickUuid || !(await moveToLog(video, userId, tickUuid))) {
      throw refusal('CLIMB_VIDEO_LOG');
    }
    return describeOwnVideo(userId, isOwn, ctx);
  },

  // Deleting never depends on who may post. The phone asks until it hears true.
  deleteClimbVideo: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const videoId = validateInput(ClimbVideoIdSchema, id);
    if (!ctx.userId) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 60, 'climb-video-delete');
    const isRemoved = await removeOwnVideo(videoId, ctx.userId);
    // Nobody posts before they agreed to the rules, so then there is nothing on its way.
    if (isRemoved || (await acceptedRulesVersion(ctx.userId)) === null) {
      return true;
    }
    const there = await findVideo(db, videoId);
    // Too late to cancel: the friend said yes, and only they can delete it now.
    if (there?.userId && there.filmedById === ctx.userId) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    if (!there) {
      // The request that posts it can still be on its way. The Worker turns it
      // down when it arrives, so only the Worker's word makes this true.
      await removeVideo(videoId).catch(() => {
        throw refusal('CLIMB_VIDEO_BUSY');
      });
    }
    // That request can also have written its row since the first look.
    await removeOwnVideo(videoId, ctx.userId);
    return true;
  },
};
