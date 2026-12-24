import { and, count, eq, gt, isNotNull, ne } from 'drizzle-orm';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoUpload } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { admitUpload, readableClimbQuery } from '../../../services/hosted-beta/admission';
import { ONE_DAY, isOverdue, removeOwnVideo, settlePostedVideo } from '../../../services/hosted-beta/lifecycle';
import {
  PART_BYTES,
  beginEditedUpload,
  getStatus,
  hostedBetaEnabled,
  partCount,
  removeVideo,
} from '../../../services/hosted-beta/worker';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { isPostingStopped, isTester, refusal } from './access';
import { ClimbVideoIdSchema, PostClimbVideoInputSchema, type PostedClip } from './input';

const MAX_VIDEOS = 200;
const MAX_STARTED_A_DAY = 20;
// Failed and deleted videos leave room for others, but each can have cost a run
// of the encoder that everybody shares.
const MAX_TRIES_A_DAY = 40;

async function findVideo(database: Pick<typeof db, 'select'>, id: string): Promise<HostedBetaRow | undefined> {
  const [video] = await database.select().from(videos).where(eq(videos.id, id));
  return video;
}

/** Failed uploads are not the climber's fault, so they take up no room. */
async function requireRoom(database: Pick<typeof db, 'select'>, userId: string) {
  const counted = and(eq(videos.userId, userId), isNotNull(videos.postedAt), ne(videos.status, 'FAILED'));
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
  userId: string,
  ctx: ConnectionContext,
): Promise<HostedBetaRow | undefined> {
  const known = await findVideo(db, clip.id);
  if (known) {
    return known;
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
  const reserved = await admitUpload(clip, userId, async (tx) => {
    // The same request can have been here a moment earlier.
    const earlier = await findVideo(tx, clip.id);
    if (earlier) {
      return { video: earlier };
    }
    await requireRoom(tx, userId);
    const postedAt = new Date();
    const cleanupAfter = new Date(postedAt.getTime() + ONE_DAY);
    const [created] = await tx
      .insert(videos)
      .values({ ...clip, userId, status: 'UPLOADING', postedAt, cleanupAfter })
      .onConflictDoNothing()
      .returning();
    // Somebody else holds this id since a moment ago.
    return { video: created ?? (await findVideo(tx, clip.id)) };
  });
  if (!reserved) {
    throw refusal('CLIMB_VIDEO_UNAVAILABLE');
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

const nothingToSend = (id: string, bytes: number, state: ClimbVideoUpload['state']): ClimbVideoUpload => ({
  id,
  state,
  partSize: PART_BYTES,
  urls: [],
  uploadedParts:
    state === 'FAILED' || state === 'REMOVED' ? [] : Array.from({ length: partCount(bytes) }, (_, index) => index + 1),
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
      return { id, state: 'UPLOADING', partSize: PART_BYTES, urls, uploadedParts };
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
  return nothingToSend(id, bytes, latest?.status ?? 'REMOVED');
}

export const climbVideoMutations = {
  // Also how a phone resumes. The same id is the same video every time, so a
  // lost reply, two calls at once or a call that died halfway change nothing.
  postClimbVideo: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    if (!ctx.userId || !isTester(ctx)) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 60, 'climb-video-post');
    if (await isPostingStopped(ctx.userId)) {
      throw refusal('CLIMB_VIDEO_POSTING_STOPPED');
    }
    const clip = validateInput(PostClimbVideoInputSchema, input);
    const video = await reserveVideo(clip, ctx.userId, ctx);
    if (!video?.userId) {
      return nothingToSend(clip.id, clip.bytes, 'REMOVED');
    }
    if (!isSameVideo(video, clip, ctx.userId)) {
      throw refusal('CLIMB_VIDEO_ID_REUSED');
    }
    return describeUpload(video, clip, ctx.userId);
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
    if (isRemoved || !hostedBetaEnabled(ctx.userId)) {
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
