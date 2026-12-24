import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { climbReferenceReadableCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { boardClimbs, hostedBetaVideos as videos, users, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { ONE_DAY, purgeDetachedVideo, reconcileVideo, refreshVideo } from '../../../services/hosted-beta/lifecycle';
import {
  MAX_VIDEO_BYTES,
  PART_BYTES,
  beginUpload,
  finishUpload,
  hostedBetaEnabled,
  playbackGrant,
} from '../../../services/hosted-beta/worker';
import { BoardNameSchema, ClimbUuidSchema, UUIDSchema, isBoardAngleSupported } from '../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';

const target = z.object({ boardName: BoardNameSchema, climbUuid: ClimbUuidSchema });
const beginInput = target
  .extend({
    angle: z.number().int().min(-90).max(90),
    isMirror: z.boolean(),
    bytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
  })
  .refine((input) => isBoardAngleSupported(input.boardName, input.angle));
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

function readableClimbQuery(
  database: Pick<typeof db, 'select'>,
  { boardName, climbUuid }: { boardName: string; climbUuid: string },
  userId: string,
) {
  return database
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.boardType, boardName),
        eq(boardClimbs.uuid, climbUuid),
        climbReferenceReadableCondition({ boardType: boardClimbs.boardType, climbUuid: boardClimbs.uuid }, userId),
        sprayClimbVisibilityCondition(boardClimbs, userId),
      ),
    )
    .limit(1);
}

async function ownedVideo(id: string, userId: string) {
  const [video] = await db
    .select()
    .from(videos)
    .where(and(eq(videos.id, validateInput(UUIDSchema, id)), eq(videos.userId, userId)));
  if (!video || !(await readableClimbQuery(db, video, userId)).length) {
    throw unavailable();
  }
  return video;
}

async function reserveUpload(input: z.infer<typeof beginInput>, userId: string) {
  return db.transaction(async (tx) => {
    // Serialize quota decisions across replicas and concurrent device requests.
    // The lock is released before talking to the Worker.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x42455441}, hashtext(${userId}))`);
    // Acquire the owner's FK lock before the climb, matching account deletion.
    // Otherwise an upload on the owner's own draft could deadlock with erasure.
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('key share');
    if (!owner) {
      throw unavailable();
    }
    // deleteClimb and deleteDraftClimb lock this row before detaching clips.
    // Either the upload is included in that cleanup or admission sees no climb.
    const [climb] = await readableClimbQuery(tx, input, userId).for('key share');
    if (!climb) {
      throw unavailable();
    }
    const existing = await tx.select().from(videos).where(eq(videos.userId, userId)).limit(MAX_CLIPS);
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
}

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
      .where(eq(videos.userId, userId))
      .orderBy(desc(videos.createdAt))
      .limit(MAX_CLIPS);
    const pending = rows.find((row) => row.status === 'UPLOADING');
    if (!pending || !(await readableClimbQuery(db, pending, userId)).length) {
      return rows.map(serializeVideo);
    }
    // Keep deletion available even when the Worker is unreachable.
    const latest = await refreshVideo(pending).catch(() => pending);
    return rows.flatMap((row) => {
      if (row.id !== pending.id) {
        return [serializeVideo(row)];
      }
      return latest ? [serializeVideo(latest)] : [];
    });
  },

  hostedBetaVideos: async (_: unknown, args: unknown, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'read');
    const climb = validateInput(target, args);
    if (!(await readableClimbQuery(db, climb, userId)).length) {
      return [];
    }
    const rows = await db
      .select()
      .from(videos)
      .where(
        and(eq(videos.userId, userId), eq(videos.boardName, climb.boardName), eq(videos.climbUuid, climb.climbUuid)),
      )
      .orderBy(desc(videos.createdAt))
      .limit(MAX_CLIPS);
    const latest = await Promise.all(rows.map(refreshVideo));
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
    const orderedTags = validateInput(
      z.array(z.string().min(1).max(512)).length(Math.ceil(video.bytes / PART_BYTES)),
      etags,
    );
    const result = await finishUpload(video.id, orderedTags);
    // A concurrent poll or deletion may already have superseded this reply.
    const current = await reconcileVideo(video, result.status);
    return current?.status === 'PROCESSING' || current?.status === 'READY';
  },

  // Removal remains available after a flag rollback or loss of wall access.
  deleteHostedBetaVideo: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => {
    const userId = await requireOwner(ctx, 'delete');
    const [detached] = await db
      .update(videos)
      .set({ userId: null })
      .where(and(eq(videos.id, validateInput(UUIDSchema, id)), eq(videos.userId, userId)))
      .returning({ id: videos.id });
    if (detached) {
      await purgeDetachedVideo(detached.id);
    }
    return true;
  },
};
