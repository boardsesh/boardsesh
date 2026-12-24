import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { admitUpload, readableClimbQuery } from '../../../services/hosted-beta/admission';
import { ONE_DAY, reconcileVideo, refreshVideo, removeOwnVideo } from '../../../services/hosted-beta/lifecycle';
import {
  beginUpload,
  finishUpload,
  hostedBetaEnabled,
  partCount,
  playbackGrant,
} from '../../../services/hosted-beta/worker';
import { UUIDSchema } from '../../../validation/schemas';
import { ClimbTargetSchema, ClipSchema, isKnownAngle } from '../climb-videos/input';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';

const beginInput = ClipSchema.refine(isKnownAngle);
const MAX_CLIPS = 20;
const UPLOADS_PER_DAY = 10;

function unavailable() {
  return new GraphQLError('Video unavailable', { extensions: { code: 'HOSTED_BETA_UNAVAILABLE' } });
}

async function requireOwner(ctx: ConnectionContext, operation: 'read' | 'write' | 'delete') {
  requireAuthenticated(ctx);
  if (!ctx.userId || (operation !== 'delete' && !hostedBetaEnabled(ctx.userId))) {
    throw unavailable();
  }
  await applyRateLimit(ctx, 60, `hosted-beta-${operation}`);
  return ctx.userId;
}

// Videos on a climb have their own API in ../climb-videos. These screens say
// "only you can watch", which is not true for those.
const ownClips = (userId: string) => and(eq(videos.userId, userId), isNull(videos.postedAt));

async function ownedVideo(id: string, userId: string) {
  const [video] = await db
    .select()
    .from(videos)
    .where(and(eq(videos.id, validateInput(UUIDSchema, id)), ownClips(userId)));
  if (!video || !(await readableClimbQuery(db, video, userId)).length) {
    throw unavailable();
  }
  return video;
}

async function reserveUpload(input: z.infer<typeof beginInput>, userId: string) {
  const reservation = await admitUpload(input, userId, async (tx) => {
    const existing = await tx.select().from(videos).where(ownClips(userId)).limit(MAX_CLIPS);
    if (existing.some((row) => row.status === 'UPLOADING')) {
      throw new GraphQLError('Another upload is active', { extensions: { code: 'HOSTED_BETA_ACTIVE_UPLOAD' } });
    }
    if (existing.length >= MAX_CLIPS) {
      throw new GraphQLError('Upload limit reached', { extensions: { code: 'HOSTED_BETA_LIMIT' } });
    }
    const id = randomUUID();
    await tx.insert(videos).values({
      ...input,
      userId,
      id,
      status: 'UPLOADING',
      cleanupAfter: new Date(Date.now() + ONE_DAY),
    });
    return id;
  });
  if (!reservation) {
    throw unavailable();
  }
  return reservation;
}

// Finished clips and deletion stay available when the Worker is unreachable, or
// fails on one clip.
const latestKnown = (row: HostedBetaRow) => refreshVideo(row).catch(() => row);

function serializeVideo({ id, status, angle, isMirror, bytes, createdAt }: HostedBetaRow) {
  return { id, status, angle, isMirror, bytes, createdAt: createdAt.toISOString() };
}

export const hostedBetaQueries = {
  hostedBetaEnabled: (_: unknown, _args: unknown, ctx: ConnectionContext) =>
    Boolean(ctx.isAuthenticated && hostedBetaEnabled(ctx.userId)),

  // Inventory for removal, including clips on a wall that is now private.
  // Never expose climb identifiers or grants. A lost finish response can leave
  // the one active reservation blocking uploads on every other climb.
  myHostedBetaVideos: async (_: unknown, _args: unknown, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'read');
    const rows = await db
      .select()
      .from(videos)
      .where(ownClips(userId))
      .orderBy(desc(videos.createdAt))
      .limit(MAX_CLIPS);
    const pending = rows.find((row) => row.status === 'UPLOADING');
    if (!pending || !(await readableClimbQuery(db, pending, userId)).length) {
      return rows.map(serializeVideo);
    }
    const latest = await latestKnown(pending);
    return rows.flatMap((row) => {
      if (row.id !== pending.id) {
        return [serializeVideo(row)];
      }
      return latest ? [serializeVideo(latest)] : [];
    });
  },

  hostedBetaVideos: async (_: unknown, args: unknown, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'read');
    const climb = validateInput(ClimbTargetSchema, args);
    if (!(await readableClimbQuery(db, climb, userId)).length) {
      return [];
    }
    const rows = await db
      .select()
      .from(videos)
      .where(and(ownClips(userId), eq(videos.boardName, climb.boardName), eq(videos.climbUuid, climb.climbUuid)))
      .orderBy(desc(videos.createdAt))
      .limit(MAX_CLIPS);
    const latest = await Promise.all(rows.map(latestKnown));
    return latest.flatMap((row) => (row ? [serializeVideo(row)] : []));
  },

  hostedBetaPlayback: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'read');
    const video = await refreshVideo(await ownedVideo(id, userId));
    if (video?.status !== 'READY') {
      throw unavailable();
    }
    return playbackGrant(video.id);
  },
};

export const hostedBetaMutations = {
  beginHostedBetaUpload: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'write');
    const clip = validateInput(beginInput, input);
    await applyRateLimit(ctx, UPLOADS_PER_DAY, 'hosted-beta-start', { windowMs: ONE_DAY });
    const id = await reserveUpload(clip, userId);
    // Keep the reservation if the response is lost. The owner can resume the
    // same multipart session by ID or cancel it from the climb.
    return beginUpload(id, clip.bytes);
  },

  resumeHostedBetaUpload: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'write');
    const video = await ownedVideo(id, userId);
    if (video.status !== 'UPLOADING' || !video.cleanupAfter || video.cleanupAfter.getTime() <= Date.now()) {
      throw unavailable();
    }
    return beginUpload(video.id, video.bytes);
  },

  finishHostedBetaUpload: async (
    _: unknown,
    { id, etags }: { id: string; etags: string[] },
    ctx: ConnectionContext,
  ) => {
    const userId = await requireOwner(ctx, 'write');
    const video = await ownedVideo(id, userId);
    if (video.status !== 'UPLOADING') {
      return video.status !== 'FAILED';
    }
    if (!video.cleanupAfter || video.cleanupAfter.getTime() <= Date.now()) {
      throw unavailable();
    }
    const orderedTags = validateInput(z.array(z.string().min(1).max(512)).length(partCount(video.bytes)), etags);
    const result = await finishUpload(video.id, orderedTags);
    // A concurrent poll or deletion may already have superseded this reply.
    const current = await reconcileVideo(video, result);
    return current?.status === 'PROCESSING' || current?.status === 'READY';
  },

  // Removal remains available after a flag rollback or loss of wall access.
  deleteHostedBetaVideo: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'delete');
    await removeOwnVideo(validateInput(UUIDSchema, id), userId);
    return true;
  },
};
