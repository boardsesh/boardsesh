import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ClimbVideoReportReason,
  ClimbVideoReviewItem,
  ClimbVideoReviewPage,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climbVideoMutations, climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { socialNotificationQueries } from '../../graphql/resolvers/social/notifications';
import { climbVideoWorld, switchVideosOn, videoOrigin, viewer } from './climb-video-world';
import { fakeVideoWorker } from './fake-video-worker';

type Video = typeof schema.hostedBetaVideos.$inferInsert;
export type Context = ReturnType<typeof viewer>;

/** The error for this code, for `rejects.toMatchObject`. */
export const refusedWith = (code: string) => ({ extensions: { code } });

/**
 * The people of `climbVideoWorld` with an admin, a video Worker that remembers what
 * it was told, and one call for each thing a person can do about a video.
 */
export async function climbVideoReviewWorld() {
  await db.delete(schema.hostedBetaVideos);
  await db.delete(schema.climbVideoPostingStops);
  const world = await climbVideoWorld();
  const worker = fakeVideoWorker(videoOrigin);
  vi.stubGlobal('fetch', worker.fetch);
  const adminId = await addPerson('admin');
  await db.insert(schema.communityRoles).values({ userId: adminId, role: 'admin' });
  switchVideosOn();
  const admin = viewer(adminId);
  const on = await world.addClimb();

  async function addPerson(name: string) {
    const id = randomUUID();
    await db.insert(schema.users).values({ id, name, email: id + '@example.test' });
    return id;
  }

  async function addVideo(change: Partial<Video> = {}, where = on) {
    const id = await world.addVideo(where, change);
    worker.knows(id);
    return id;
  }

  const row = async (id: string) =>
    (await db.select().from(schema.hostedBetaVideos).where(eq(schema.hostedBetaVideos.id, id)))[0];
  const reportsOf = (id: string) =>
    db
      .select()
      .from(schema.climbVideoReports)
      .where(eq(schema.climbVideoReports.videoId, id))
      .orderBy(asc(schema.climbVideoReports.id));

  const report = (id: string, reason: ClimbVideoReportReason, ctx: Context, note?: string) =>
    climbVideoMutations.reportClimbVideo(null, { id, reason, note }, ctx);
  /** Somebody new every time, so nobody runs into the limits. */
  const reportByAnybody = async (id: string, reason: ClimbVideoReportReason) =>
    report(id, reason, viewer(await addPerson('anybody')), 'Look at this one');

  const queue = (page: { limit?: number; cursor?: string | null } = {}): Promise<ClimbVideoReviewPage> =>
    climbVideoQueries.climbVideoReports(null, page, admin);
  const inQueue = async (id: string): Promise<ClimbVideoReviewItem | undefined> =>
    (await queue({ limit: 50 })).items.find(({ video }) => video.id === id);
  /** Decides on what is in the queue right now. */
  async function decide(id: string, decision: 'TAKE_DOWN' | 'LEAVE_UP', reason?: ClimbVideoReportReason) {
    const { revision } = (await inQueue(id))!;
    return climbVideoMutations.resolveClimbVideoReports(null, { id, decision, revision, reason }, admin);
  }

  const appeal = (id: string, note?: string, ctx: Context = viewer(world.people.owner)) =>
    climbVideoMutations.appealClimbVideo(null, { id, note }, ctx);
  const takeOffWall = (id: string, ctx: Context = viewer(world.people.setter)) =>
    climbVideoMutations.removeClimbVideoFromWall(null, { id }, ctx);
  const playback = (id: string, ctx: ConnectionContext) => climbVideoQueries.climbVideoPlayback(null, { id }, ctx);
  const canWatch = (id: string, ctx: Context) =>
    playback(id, ctx).then(
      () => true,
      () => false,
    );
  /** What the climber's own list says about the video. */
  async function ownView(id: string) {
    const { owner } = world.people;
    const own = await climbVideoQueries.userVideos(null, { userId: owner }, viewer(owner));
    const video = own.find((candidate) => candidate.id === id);
    return video && { removedReason: video.removedReason, removedUntil: video.removedUntil, appeal: video.appeal };
  }

  /** What is in this person's feed, the oldest first. */
  async function noticesOf(userId: string) {
    const { notifications } = await socialNotificationQueries.notifications(null, { limit: 50 }, viewer(userId));
    return [...notifications].reverse();
  }
  const heardBy = async (userId: string) =>
    (await noticesOf(userId)).map((notice) => {
      const { removedReason, reportOutcome } = (notice as { climbVideoNotice?: Record<string, unknown> })
        .climbVideoNotice!;
      return [notice.type, removedReason ?? reportOutcome];
    });

  return {
    ...world,
    on,
    admin,
    worker,
    addPerson,
    addVideo,
    row,
    reportsOf,
    report,
    reportByAnybody,
    queue,
    inQueue,
    decide,
    appeal,
    takeOffWall,
    playback,
    canWatch,
    ownView,
    noticesOf,
    heardBy,
  };
}

export type ClimbVideoReviewWorld = Awaited<ReturnType<typeof climbVideoReviewWorld>>;
