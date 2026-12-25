import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { boardClimbs, hostedBetaVideos as videos, sprayWalls, userBoards, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { hostedBetaMutations, hostedBetaQueries } from '../graphql/resolvers/beta-videos/hosted';
import { deleteClimbDependentRows } from '../graphql/resolvers/climbs/climb-cleanup';
import { reconcileVideo, runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { MAX_VIDEO_BYTES, PART_BYTES } from '../services/hosted-beta/worker';

const origin = 'https://video.example';
const token = 'a'.repeat(32);
const partUrls = [origin + '/part/1', origin + '/part/2'];
// Multipart ETags are opaque, and local R2 can return tags over 170 characters.
const etags = ['"abc"', 'd'.repeat(171)];
const worker = vi.fn<typeof fetch>();
const account = () => {
  const userId = randomUUID();
  return { userId, isAuthenticated: true, connectionId: userId };
};
const target = () => ({
  boardName: 'kilter',
  climbUuid: randomUUID(),
  angle: 40,
  isMirror: true,
  bytes: PART_BYTES + 1,
});
let owner = account();
let other = account();
let clip = target();

const enabled = (ctx: ConnectionContext) => hostedBetaQueries.hostedBetaEnabled(null, {}, ctx);
const begin = (input = clip) => hostedBetaMutations.beginHostedBetaUpload(null, { input }, owner);
const list = (ctx = owner) => hostedBetaQueries.hostedBetaVideos(null, clip, ctx);
const playback = (id: string, ctx = owner) => hostedBetaQueries.hostedBetaPlayback(null, { id }, ctx);
const remove = (id: string, ctx = owner) => hostedBetaMutations.deleteHostedBetaVideo(null, { id }, ctx);
const resume = (id: string, ctx = owner) => hostedBetaMutations.resumeHostedBetaUpload(null, { id }, ctx);
const finish = (id: string, ctx = owner, tags = etags) =>
  hostedBetaMutations.finishHostedBetaUpload(null, { id, etags: tags }, ctx);
const stored = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0];
const respond = (body: unknown) => worker.mockResolvedValueOnce(Response.json(body));
const start = () => {
  respond({ partUrls });
  return begin();
};

beforeEach(async () => {
  owner = account();
  other = account();
  clip = target();
  vi.stubEnv('HOSTED_BETA_ENABLED', 'true');
  vi.stubEnv('HOSTED_BETA_USER_IDS', [owner.userId, other.userId].join(', '));
  vi.stubEnv('HOSTED_BETA_WORKER_URL', origin);
  vi.stubEnv('HOSTED_BETA_SERVICE_TOKEN', token);
  vi.stubGlobal('fetch', worker.mockReset());
  // The sweep looks at every account's videos.
  await db.delete(videos);
  await db.insert(users).values([owner, other].map(({ userId }) => ({ id: userId, email: userId + '@example.test' })));
  await db.insert(boardClimbs).values({
    uuid: clip.climbUuid,
    boardType: clip.boardName,
    layoutId: 1,
    userId: other.userId,
    isDraft: false,
    isListed: true,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Private beta access', () => {
  it('requires authentication and an exact allowlist match', async () => {
    const anonymous = { ...owner, isAuthenticated: false };
    expect(enabled(anonymous)).toBe(false);
    await expect(hostedBetaQueries.hostedBetaVideos(null, clip, anonymous)).rejects.toThrow('Authentication');
    expect(enabled(owner)).toBe(true);
    expect(enabled(other)).toBe(true);
    vi.stubEnv('HOSTED_BETA_USER_IDS', owner.userId + 'suffix');
    expect(enabled(owner)).toBe(false);
    await expect(begin()).rejects.toThrow('Video unavailable');
    expect(worker).not.toHaveBeenCalled();
  });

  it.each([
    ['HOSTED_BETA_ENABLED', undefined],
    ['HOSTED_BETA_ENABLED', '1'],
    ['HOSTED_BETA_USER_IDS', ''],
    ['HOSTED_BETA_WORKER_URL', 'http://video.example'],
    ['HOSTED_BETA_WORKER_URL', origin + '/path'],
    ['HOSTED_BETA_SERVICE_TOKEN', 'short'],
  ])('rejects incomplete configuration %s=%s', async (key, setting) => {
    vi.stubEnv(key, setting);
    expect(enabled(owner)).toBe(false);
    await expect(list()).rejects.toThrow('Video unavailable');
    await expect(begin()).rejects.toThrow('Video unavailable');
    expect(worker).not.toHaveBeenCalled();
  });

  it('rejects missing climbs, drafts owned by another climber, and oversized files', async () => {
    await expect(begin({ ...clip, bytes: MAX_VIDEO_BYTES + 1 })).rejects.toThrow();
    await expect(begin({ ...clip, bytes: 0 })).rejects.toThrow();
    await expect(begin(target())).rejects.toThrow('Video unavailable');
    await db.update(boardClimbs).set({ isDraft: true }).where(eq(boardClimbs.uuid, clip.climbUuid));
    await expect(begin()).rejects.toThrow('Video unavailable');
    expect(worker).not.toHaveBeenCalled();
  });

  it('never grants access to a different allowlisted user', async () => {
    const { id } = await start();
    await expect(list(other)).resolves.toEqual([]);
    await expect(resume(id, other)).rejects.toThrow('Video unavailable');
    await expect(finish(id, other)).rejects.toThrow('Video unavailable');
    await expect(playback(id, other)).rejects.toThrow('Video unavailable');
    await remove(id, other);
    expect((await stored(id)).userId).toEqual(owner.userId);
    expect(worker).toHaveBeenCalledTimes(1);
  });

  it('checks wall access again before every read, resume, finish and grant', async () => {
    const wall = randomUUID();
    const layoutId = 11091;
    clip = { ...clip, boardName: 'spray', climbUuid: randomUUID() };
    await db.insert(userBoards).values({
      uuid: wall,
      slug: wall,
      ownerId: other.userId,
      boardType: clip.boardName,
      layoutId,
      sizeId: layoutId,
      setIds: '1',
      name: 'Beta wall',
      isPublic: true,
      isUnlisted: false,
    });
    await db.insert(sprayWalls).values({ boardUuid: wall, layoutId });
    await db.insert(boardClimbs).values({
      uuid: clip.climbUuid,
      boardType: clip.boardName,
      layoutId,
      userId: other.userId,
      isDraft: false,
      isListed: true,
    });
    const { id } = await start();
    respond({ status: 'uploading' });
    await expect(list()).resolves.toMatchObject([{ id }]);
    await db.update(userBoards).set({ isPublic: false }).where(eq(userBoards.uuid, wall));
    await expect(list()).resolves.toEqual([]);
    const inventory = await hostedBetaQueries.myHostedBetaVideos(null, {}, owner);
    expect(inventory).toMatchObject([{ id }]);
    expect(inventory[0]).not.toHaveProperty('climbUuid');
    expect(inventory[0]).not.toHaveProperty('boardName');
    await expect(hostedBetaQueries.myHostedBetaVideos(null, {}, other)).resolves.toEqual([]);
    await expect(resume(id)).rejects.toThrow('Video unavailable');
    await expect(finish(id)).rejects.toThrow('Video unavailable');
    await expect(playback(id)).rejects.toThrow('Video unavailable');
    expect(worker).toHaveBeenCalledTimes(2);
    respond({ status: 'deleted' });
    await remove(id);
    expect(await stored(id)).toBeUndefined();
  });
});

describe('Hosted upload lifecycle', () => {
  it('issues ordered grants, validates multipart completion, and only plays ready clips', async () => {
    const upload = await start();
    const { id } = upload;
    expect(upload).toEqual({ id, partSize: PART_BYTES, urls: partUrls });
    expect(worker).toHaveBeenCalledWith(
      origin + '/internal/videos/' + id + '/begin',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify({ sizeBytes: clip.bytes }),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      }),
    );
    await expect(finish(id, owner, ['one'])).rejects.toThrow();
    await expect(finish(id, owner, ['abc', 'd'.repeat(513)])).rejects.toThrow();
    expect(worker).toHaveBeenCalledTimes(1);
    const uploading = await stored(id);
    respond({ status: 'processing' });
    await expect(finish(id)).resolves.toBe(true);
    expect(worker).toHaveBeenLastCalledWith(
      origin + '/internal/videos/' + id + '/finish',
      expect.objectContaining({
        body: JSON.stringify({ etags }),
      }),
    );
    await expect(finish(id)).resolves.toBe(true);
    expect(worker).toHaveBeenCalledTimes(2);
    respond({ status: 'processing' });
    await expect(playback(id)).rejects.toThrow('Video unavailable');
    respond({ status: 'ready', generation: id, media: { width: 720, height: 1280, durationMs: 4000, hasAudio: true } });
    await expect(list()).resolves.toMatchObject([{ id, status: 'READY', angle: 40, isMirror: true }]);
    await reconcileVideo(uploading, { status: 'processing' });
    expect(await stored(id)).toMatchObject({ status: 'READY', generation: id, durationMs: 4000, postedAt: null });
    const url = origin + '/playlist.m3u8?token=short-lived';
    respond({ url });
    await expect(playback(id)).resolves.toEqual({ url });
    expect(JSON.stringify(await stored(id))).not.toContain('token');
    respond({ url: 'https://unrelated.example/playlist.m3u8' });
    await expect(playback(id)).rejects.toThrow('Video service unavailable');
  });

  it('serializes reservations across climbs and limits starts after deletion', async () => {
    const secondClimb = target();
    await db.insert(boardClimbs).values({
      uuid: secondClimb.climbUuid,
      boardType: secondClimb.boardName,
      layoutId: 1,
      userId: other.userId,
      isDraft: false,
      isListed: true,
    });
    respond({ partUrls });
    const results = await Promise.allSettled([begin(), begin(secondClimb)]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { extensions: { code: 'HOSTED_BETA_ACTIVE_UPLOAD' } },
    });
    expect(worker).toHaveBeenCalledTimes(1);
    const [existing] = await db.select().from(videos).where(eq(videos.userId, owner.userId));
    respond({ status: 'deleted' });
    await remove(existing.id);
    for (let attempt = 0; attempt < 8; attempt++) {
      const { id } = await start();
      respond({ status: 'deleted' });
      await remove(id);
    }
    await expect(begin()).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
  });

  it('waits for account deletion before locking a draft and refuses a deleted owner', async () => {
    await db
      .update(boardClimbs)
      .set({ userId: owner.userId, isDraft: true })
      .where(eq(boardClimbs.uuid, clip.climbUuid));
    const { admission, draftRows } = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, owner.userId)).for('update');
      const admission = begin().catch((error: unknown) => error);
      // Wait for this transaction to block admission, then check that it can
      // still take the draft lock needed to finish deleting the account.
      await vi.waitFor(
        async () => {
          const waiting = await tx.execute(sql`
            SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
          `);
          expect(waiting.length).toBeGreaterThan(0);
        },
        { timeout: 3000 },
      );
      const draftRows = await tx
        .select({ uuid: boardClimbs.uuid })
        .from(boardClimbs)
        .where(eq(boardClimbs.uuid, clip.climbUuid))
        .for('update', { skipLocked: true });
      if (draftRows.length > 0) {
        await tx.delete(users).where(eq(users.id, owner.userId));
      }
      return { admission, draftRows };
    });
    const result = await admission;
    expect(draftRows).toEqual([{ uuid: clip.climbUuid }]);
    expect(result).toMatchObject({ extensions: { code: 'HOSTED_BETA_UNAVAILABLE' } });
    expect(worker).not.toHaveBeenCalled();
  });

  it('keeps showing finished clips when the Worker is down or fails on one clip', async () => {
    const { id } = await start();
    const [ready, processing] = [randomUUID(), randomUUID()];
    const clips = [
      { id: ready, status: 'READY' as const },
      { id: processing, status: 'PROCESSING' as const },
    ];
    await db.insert(videos).values(clips.map((row) => ({ ...clip, ...row, userId: owner.userId })));
    const statuses = async () => Object.fromEntries((await list()).map((video) => [video.id, video.status]));
    worker.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes(id)) {
        throw new Error('outage');
      }
      return Response.json({ status: 'ready', generation: processing });
    });
    await expect(statuses()).resolves.toEqual({ [id]: 'UPLOADING', [ready]: 'READY', [processing]: 'READY' });
    worker.mockReset().mockRejectedValue(new Error('outage'));
    await expect(statuses()).resolves.toEqual({ [id]: 'UPLOADING', [ready]: 'READY', [processing]: 'READY' });
  });

  it('leaves videos on a climb out of the private screens and their limits', async () => {
    const posted = Array.from({ length: 20 }, () => ({
      ...clip,
      id: randomUUID(),
      userId: owner.userId,
      status: 'UPLOADING' as const,
      postedAt: new Date(),
      cleanupAfter: new Date(Date.now() + 60_000),
    }));
    await db.insert(videos).values(posted);
    await expect(list()).resolves.toEqual([]);
    await expect(hostedBetaQueries.myHostedBetaVideos(null, {}, owner)).resolves.toEqual([]);
    for (const attempt of [resume, finish, playback]) {
      await expect(attempt(posted[0].id)).rejects.toThrow('Video unavailable');
    }
    expect(worker).not.toHaveBeenCalled();
    await expect(start()).resolves.toHaveProperty('id');
  });

  it('limits retained clips across all climbs before asking for any grants', async () => {
    await db.insert(videos).values(
      Array.from({ length: 20 }, () => ({
        ...target(),
        id: randomUUID(),
        userId: owner.userId,
        status: 'READY' as const,
      })),
    );
    await expect(begin()).rejects.toMatchObject({ extensions: { code: 'HOSTED_BETA_LIMIT' } });
    expect(worker).not.toHaveBeenCalled();
  });

  it('expires failed encodes without granting playback', async () => {
    const { id } = await start();
    respond({ status: 'failed' });
    await expect(finish(id)).resolves.toBe(false);
    await expect(playback(id)).rejects.toThrow('Video unavailable');
    expect((await stored(id)).status).toBe('FAILED');
    expect(worker).toHaveBeenCalledTimes(2);
    await db
      .update(videos)
      .set({ cleanupAfter: new Date(0) })
      .where(eq(videos.id, id));
    respond({ status: 'deleted' });
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
  });

  it('keeps failed begins resumable and recovers a lost finish response via status', async () => {
    worker.mockRejectedValueOnce(new Error('sensitive provider response'));
    await expect(begin()).rejects.toThrow(/^Video service unavailable$/);
    respond({ status: 'missing' });
    const [reservation] = await list();
    expect(reservation.status).toBe('UPLOADING');
    respond({ partUrls });
    await expect(resume(reservation.id)).resolves.toMatchObject({ id: reservation.id });
    worker.mockResolvedValueOnce(new Response('sensitive', { status: 503 }));
    await expect(finish(reservation.id)).rejects.toThrow(/^Video service unavailable$/);
    worker.mockRejectedValueOnce(new Error('outage'));
    await expect(hostedBetaQueries.myHostedBetaVideos(null, {}, owner)).resolves.toMatchObject([
      { id: reservation.id, status: 'UPLOADING' },
    ]);
    respond({ status: 'ready' });
    await expect(hostedBetaQueries.myHostedBetaVideos(null, {}, owner)).resolves.toMatchObject([
      { id: reservation.id, status: 'READY' },
    ]);
    expect((await stored(reservation.id)).status).toBe('READY');
    await expect(start()).resolves.toHaveProperty('id');
  });

  it.each(['deleted', 'failed'])('rejects a delayed finish response when the clip is now %s', async (outcome) => {
    const { id } = await start();
    worker.mockImplementationOnce(async () => {
      // The Worker accepted finish. Another device deletes the clip or polls a
      // terminal failure before the first device receives its processing reply.
      if (outcome === 'deleted') {
        respond({ status: 'deleted' });
        await remove(id);
      } else {
        respond({ status: 'failed' });
        await list();
      }
      return Response.json({ status: 'processing' });
    });
    await expect(finish(id)).resolves.toBe(false);
    expect((await stored(id))?.status).toBe(outcome === 'deleted' ? undefined : 'FAILED');
  });

  it('preserves a remotely completed upload during expiry and purges abandoned uploads', async () => {
    const { id } = await start();
    await db
      .update(videos)
      .set({ cleanupAfter: new Date(0) })
      .where(eq(videos.id, id));
    await expect(resume(id)).rejects.toThrow('Video unavailable');
    respond({ status: 'processing' });
    await runHostedBetaCleanup();
    expect((await stored(id)).status).toBe('PROCESSING');
    const abandoned = await start();
    await db
      .update(videos)
      .set({ cleanupAfter: new Date(0) })
      .where(eq(videos.id, abandoned.id));
    respond({ status: 'uploading' });
    respond({ status: 'deleted' });
    await runHostedBetaCleanup();
    expect(await stored(abandoned.id)).toBeUndefined();
  });

  it('detaches on deletion with the flag off, then retries remote removal', async () => {
    const { id } = await start();
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    worker.mockRejectedValueOnce(new Error('outage'));
    await remove(id);
    expect((await stored(id)).userId).toBeNull();
    respond({ status: 'deleted' });
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
    expect(worker).toHaveBeenLastCalledWith(origin + '/internal/videos/' + id + '/delete', expect.anything());
  });

  it('treats account erasure as durable video cleanup even after a rollback', async () => {
    const { id } = await start();
    respond({ status: 'ready' });
    await finish(id);
    await db.delete(users).where(eq(users.id, owner.userId));
    expect((await stored(id)).userId).toBeNull();
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    respond({ status: 'deleted' });
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
  });

  it('detaches videos during climb deletion and only purges the files after commit', async () => {
    const { id } = await start();
    await db.transaction(async (tx) => {
      await deleteClimbDependentRows(tx, clip.boardName, [clip.climbUuid]);
      await tx.delete(boardClimbs).where(eq(boardClimbs.uuid, clip.climbUuid));
    });
    expect((await stored(id)).userId).toBeNull();
    await expect(hostedBetaQueries.myHostedBetaVideos(null, {}, owner)).resolves.toEqual([]);
    expect(worker).toHaveBeenCalledTimes(1);
    respond({ status: 'deleted' });
    await runHostedBetaCleanup();
    expect(await stored(id)).toBeUndefined();
  });
});
