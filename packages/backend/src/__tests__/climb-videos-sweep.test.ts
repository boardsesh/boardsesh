import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { hostedBetaVideos as videos, users } from '@boardsesh/db/schema';
import type { PgBoss } from 'pg-boss';
import { db } from '../db/client';
import { runHostedBetaCleanup, startHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { fakeVideoWorker, media } from './helpers/fake-video-worker';

const origin = 'https://video.example';
const DAY = 24 * 60 * 60 * 1000;
let worker = fakeVideoWorker(origin);
const userId = randomUUID();

/** A posted video that the Worker has as `status`, one part long. */
async function posted(
  status: 'uploading' | 'processing',
  change: Partial<typeof videos.$inferInsert> = {},
): Promise<string> {
  const id = randomUUID();
  await db.insert(videos).values({
    id,
    userId,
    boardName: 'kilter',
    climbUuid: randomUUID(),
    angle: 40,
    isMirror: false,
    bytes: 4,
    status: 'UPLOADING',
    postedAt: new Date(),
    cleanupAfter: new Date(Date.now() + DAY),
    ...change,
  });
  worker.jobs.set(id, { status, parts: new Set(), count: 1 });
  return id;
}
const stored = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0];
const expired = { status: 'FAILED', failureReason: 'EXPIRED', userId } as const;

beforeEach(async () => {
  worker = fakeVideoWorker(origin);
  // Finishing what was posted does not depend on who may post.
  vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
  vi.stubEnv('HOSTED_BETA_WORKER_URL', origin);
  vi.stubEnv('HOSTED_BETA_SERVICE_TOKEN', 'a'.repeat(32));
  vi.stubGlobal('fetch', worker.fetch);
  await db.delete(videos);
  await db
    .insert(users)
    .values({ id: userId, email: userId + '@example.test' })
    .onConflictDoNothing();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the sweep over posted videos', () => {
  it('runs every minute', async () => {
    const boss = { schedule: vi.fn(), work: vi.fn() };
    await startHostedBetaCleanup(boss as unknown as PgBoss);
    expect(boss.schedule).toHaveBeenCalledWith(expect.any(String), '* * * * *', null, { tz: 'UTC' });
  });

  it('moves each video on and keeps what the encoder said', async () => {
    const [waiting, notBegun, preparing, ready, failed, unexplained] = await Promise.all([
      posted('uploading'),
      posted('uploading'),
      posted('processing'),
      posted('processing', { status: 'PROCESSING' }),
      posted('processing', { status: 'PROCESSING' }),
      posted('processing'),
    ]);
    const generation = worker.ready(ready);
    worker.jobs.delete(notBegun);
    worker.fail(failed, 'too_long');
    worker.fail(unexplained, 'something new');
    await runHostedBetaCleanup();
    expect(await stored(waiting)).toMatchObject({ status: 'UPLOADING', failureReason: null });
    // The phone can still come back to this one within the day.
    expect(await stored(notBegun)).toMatchObject({ status: 'UPLOADING', failureReason: null });
    expect(await stored(preparing)).toMatchObject({ status: 'PROCESSING', generation: null, failureReason: null });
    expect(await stored(ready)).toMatchObject({ status: 'READY', generation, ...media, cleanupAfter: null });
    expect(await stored(failed)).toMatchObject({ status: 'FAILED', failureReason: 'TOO_LONG' });
    expect(await stored(unexplained)).toMatchObject({ status: 'FAILED', failureReason: 'INTERNAL' });

    worker.calls.length = 0;
    await runHostedBetaCleanup();
    expect(worker.calls).toEqual(['status', 'status', 'status']);
  });

  it('asks nothing when nothing is under way', async () => {
    const done = await posted('processing');
    worker.ready(done);
    await runHostedBetaCleanup();
    worker.calls.length = 0;
    await db.insert(videos).values({
      ...(await stored(done)),
      id: randomUUID(),
      status: 'UPLOADING',
      postedAt: null,
      generation: null,
      cleanupAfter: new Date(Date.now() + DAY),
    });
    await runHostedBetaCleanup();
    expect(worker.calls).toEqual([]);
  });

  it('does not let one video or a slow answer hold up the others', async () => {
    const stuck = await posted('processing');
    const others = await Promise.all(Array.from({ length: 12 }, () => posted('processing')));
    others.forEach((id) => worker.ready(id));
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementation(async (url, init) => {
      if (url.includes(stuck)) {
        throw new Error('outage');
      }
      return real(url, init);
    });
    await runHostedBetaCleanup();
    const rows = await db.select().from(videos).where(eq(videos.status, 'READY'));
    expect(rows.map(({ id }) => id).sort()).toEqual([...others].sort());
    expect((await stored(stuck)).status).toBe('UPLOADING');
  });

  it.each(['uploading', 'missing', 'deleted'] as const)(
    'tells the climber that an upload expired when the Worker says %s after a day',
    async (status) => {
      const id = await posted('uploading', { cleanupAfter: new Date(Date.now() - 1000) });
      if (status === 'missing') {
        worker.jobs.delete(id);
      } else {
        worker.jobs.get(id)!.status = status;
      }
      await runHostedBetaCleanup();
      expect(await stored(id)).toMatchObject(expired);
      // A part or a begin that comes in now finds nothing to add to.
      expect(worker.jobs.get(id)?.status).toBe('deleted');
    },
  );

  it('keeps a video whose last part made it in time', async () => {
    const id = await posted('processing', { cleanupAfter: new Date(Date.now() - 1000) });
    await runHostedBetaCleanup();
    expect((await stored(id)).status).toBe('PROCESSING');
  });

  it('leaves a video alone when its last part lands while the Worker answers', async () => {
    const id = await posted('uploading', { cleanupAfter: new Date(Date.now() - 1000) });
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementationOnce(async (url, init) => {
      const reply = await real(url, init);
      // The phone asked in the meantime and heard that the video is being prepared.
      worker.land(id, 1);
      await db.update(videos).set({ status: 'PROCESSING' }).where(eq(videos.id, id));
      return reply;
    });
    await runHostedBetaCleanup();
    expect(await stored(id)).toMatchObject({ status: 'PROCESSING', failureReason: null });
    expect(worker.jobs.get(id)?.status).toBe('processing');
    const generation = worker.ready(id);
    await runHostedBetaCleanup();
    expect(await stored(id)).toMatchObject({ status: 'READY', generation, userId });
  });

  it('does not bring an expired video back when the Worker could not forget it', async () => {
    const id = await posted('uploading', { cleanupAfter: new Date(Date.now() - 1000) });
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementation(async (url, init) => {
      if (url.endsWith('/delete')) {
        throw new Error('outage');
      }
      return real(url, init);
    });
    await runHostedBetaCleanup();
    worker.fetch.mockImplementation(real);
    worker.land(id, 1);
    worker.ready(id);
    await runHostedBetaCleanup();
    expect(await stored(id)).toMatchObject({ ...expired, generation: null });
    // Its files go with the row.
    await runHostedBetaCleanup(new Date(Date.now() + 8 * DAY));
    expect(await stored(id)).toBeUndefined();
    expect(worker.jobs.get(id)?.status).toBe('deleted');
  });

  it('clears a failure away after a week, and the id stays spent', async () => {
    const id = await posted('processing');
    worker.fail(id, 'unreadable');
    await runHostedBetaCleanup();
    const { cleanupAfter } = await stored(id);
    expect(cleanupAfter!.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    await runHostedBetaCleanup(new Date(cleanupAfter!.getTime() + 1));
    expect(await stored(id)).toBeUndefined();
    expect(worker.jobs.get(id)?.status).toBe('deleted');
  });

  it('completes a row that an older backend moved on without the details', async () => {
    const [ready, failed] = await Promise.all([
      posted('processing', { status: 'READY', cleanupAfter: null }),
      posted('processing', { status: 'FAILED' }),
    ]);
    const generation = worker.ready(ready);
    worker.fail(failed, 'no_video');
    await runHostedBetaCleanup();
    expect(await stored(ready)).toMatchObject({ status: 'READY', generation, durationMs: media.durationMs });
    expect(await stored(failed)).toMatchObject({ status: 'FAILED', failureReason: 'NO_VIDEO' });
  });

  it('drops a row for a video that was deleted before', async () => {
    const id = await posted('uploading');
    worker.jobs.get(id)!.status = 'deleted';
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
  });

  it('loses to a delete that happens while the Worker answers', async () => {
    const id = await posted('processing');
    worker.ready(id);
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementationOnce(async (url, init) => {
      const reply = await real(url, init);
      await db.update(videos).set({ userId: null }).where(eq(videos.id, id));
      return reply;
    });
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
    expect(worker.jobs.get(id)?.status).toBe('deleted');
  });
});
