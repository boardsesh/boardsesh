import { and, count, eq, gt, isNotNull, ne, type SQL } from 'drizzle-orm';
import { requirePublicBetaNotice } from '../shared/beta-publication';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoUpload } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { captureBackendEvent } from '../../../services/analytics/posthog';
import { admitUpload, readableClimbQuery } from '../../../services/hosted-beta/admission';
import { ONE_DAY, isOverdue, removeOwnVideo, settlePostedVideo } from '../../../services/hosted-beta/lifecycle';
import { closeVideo, logForNewVideo, moveToLog } from '../../../services/hosted-beta/logs';
import { acceptRules, acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { PART_BYTES, beginEditedUpload, getStatus, partCount, removeVideo } from '../../../services/hosted-beta/worker';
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
import { findFittingSize } from './wall-sizes';

const MAX_VIDEOS = 200;
const MAX_STARTED_A_DAY = 20;
// Failed and deleted videos leave room for others, but each can have cost a run
// of the encoder that everybody shares. Twice what may stay, so that every video
// of a full day can be redone once. What 40 cost: docs/operations/hosted-beta.md#limits.
const MAX_TRIES_A_DAY = 40;

async function findVideo(database: Pick<typeof db, 'select'>, id: string): Promise<HostedBetaRow | undefined> {
  const [video] = await database.select().from(videos).where(eq(videos.id, id));
  return video;
}

/** One video per climber on a climb, and the limits. Failed uploads are not the climber's fault, so they take up no room. */
async function requireRoom(database: Pick<typeof db, 'select'>, userId: string, clip: PostedClip) {
  const counted = and(eq(videos.userId, userId), isNotNull(videos.postedAt), ne(videos.status, 'FAILED'));
  // admitUpload holds the same account lock across devices. Never replace a live or pending video
  // implicitly. A retry of the same upload id already exited before this point.
  const [taken] = await database
    .select({ id: videos.id })
    .from(videos)
    .where(and(counted, eq(videos.boardName, clip.boardName), eq(videos.climbUuid, clip.climbUuid)))
    .limit(1);
  if (taken) {
    throw refusal('CLIMB_VIDEO_SLOT_TAKEN');
  }
  const startedToday = and(counted, gt(videos.postedAt, new Date(Date.now() - ONE_DAY)));
  const [all] = await database.select({ videos: count() }).from(videos).where(counted);
  const [today] = await database.select({ videos: count() }).from(videos).where(startedToday);
  if (all.videos >= MAX_VIDEOS || today.videos >= MAX_STARTED_A_DAY) {
    throw refusal('CLIMB_VIDEO_LIMIT');
  }
}

/** The row for this id: the one that is there, or a new one. Undefined when the video was deleted. */
async function reserveVideo(
  clip: PostedClip,
  { boardUuid, wallSizeId, tickUuid: namedLog, confirmPublicBeta }: PostedOn,
  userId: string,
  ctx: ConnectionContext,
): Promise<HostedBetaRow | undefined> {
  // Even a retry can request fresh signed upload URLs. Never let an old
  // upload complete after the author was promised a narrower audience.
  requirePublicBetaNotice(confirmPublicBeta);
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
  // Never both: the input has one of them at most.
  const fittingBoard = await findFittingBoard(boardUuid, clip, userId);
  const sizeId = await findFittingSize(wallSizeId, clip);
  const reserved = await admitUpload(clip, userId, async (tx) => {
    // The same request can have been here a moment earlier.
    const earlier = await findVideo(tx, clip.id);
    if (earlier) {
      return { video: earlier, isNew: false };
    }
    await requireRoom(tx, userId, clip);
    const postedAt = new Date();
    const cleanupAfter = new Date(postedAt.getTime() + ONE_DAY);
    const boardId = await holdBoard(tx, fittingBoard);
    const { tickUuid, ownAudience } = await logForNewVideo(tx, clip, userId, namedLog);
    const [created] = await tx
      .insert(videos)
      .values({ ...clip, boardId, sizeId, tickUuid, userId, status: 'UPLOADING', postedAt, cleanupAfter })
      .onConflictDoNothing()
      .returning();
    if (created && ownAudience) {
      await closeVideo(tx, clip.id, userId, ownAudience);
    }
    // Somebody else holds this id since a moment ago.
    return { video: created ?? (await findVideo(tx, clip.id)), isNew: Boolean(created) };
  });
  if (!reserved) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
  }
  if (reserved.isNew) {
    captureBackendEvent('Climb Video Posted');
  }
  return reserved.video;
}

function isSameVideo(video: HostedBetaRow, clip: PostedClip, userId: string) {
  // A pilot clip has no posted_at. Its id never turns into a public video.
  return (
    video.userId === userId &&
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
    // Retries keep the board, wall size and log from the first upload.
    const { boardUuid, wallSizeId, tickUuid, confirmPublicBeta, ...clip } = validateInput(
      PostClimbVideoInputSchema,
      input,
    );
    const video = await reserveVideo(clip, { boardUuid, wallSizeId, tickUuid, confirmPublicBeta }, ctx.userId, ctx);
    if (!video?.userId) {
      return nothingToSend(clip);
    }
    if (!isSameVideo(video, clip, ctx.userId)) {
      throw refusal('CLIMB_VIDEO_ID_REUSED');
    }
    return describeUpload(video, clip, ctx.userId);
  },

  acceptClimbVideoRules: async (
    _: unknown,
    { version, displayedVersion }: { version: number; displayedVersion?: number | null },
    ctx: ConnectionContext,
  ) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'climb-video-rules');
    // Older apps echo the server version while showing bundled text. This receipt
    // never replaces the public sharing decision checked separately in reserveVideo.
    if (version !== CLIMB_VIDEO_RULES_VERSION || displayedVersion !== version) {
      throw refusal('CLIMB_VIDEO_RULES');
    }
    await acceptRules(ctx.userId!, version);
    return true;
  },

  // Like deleting, this never depends on who may post: it can take a name off a video.
  setClimbVideoBoard: async (_: unknown, args: unknown, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const { id, boardUuid, wallSizeId } = validateInput(ClimbVideoBoardSchema, args);
    const { userId, isOwn, video } = await requireOwnVideo(id, ctx, 'climb-video-board');
    const fittingBoard = await findFittingBoard(boardUuid, video, userId);
    const sizeId = await findFittingSize(wallSizeId, video);
    if (wallSizeId !== null && sizeId === null) {
      throw refusal('CLIMB_VIDEO_SIZE');
    }
    await db.transaction(async (tx) => {
      // The board before the video, as a merge of two boards takes them.
      const boardId = await holdBoard(tx, fittingBoard);
      // Always both: an app that knows no sizes must not leave one behind the board it sets, or takes off.
      await tx.update(videos).set({ boardId, sizeId }).where(isOwn);
    });
    return describeOwnVideo(userId, isOwn, ctx);
  },

  // Reassigning a video never changes the audience of the chosen log.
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
    if (!(await findVideo(db, videoId))) {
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
