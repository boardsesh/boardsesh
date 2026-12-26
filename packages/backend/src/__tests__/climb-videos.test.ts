import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { boardClimbs, hostedBetaVideos as videos, users } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoUpload, PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { hostedBetaMutations, hostedBetaQueries } from '../graphql/resolvers/beta-videos/hosted';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { deleteClimbDependentRows } from '../graphql/resolvers/climbs/climb-cleanup';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { acceptRules } from '../services/hosted-beta/rules';
import { MAX_VIDEO_BYTES, PART_BYTES } from '../services/hosted-beta/worker';
import { fakeVideoWorker } from './helpers/fake-video-worker';

const origin = 'https://video.example';
const account = () => {
  const userId = randomUUID();
  return { userId, isAuthenticated: true, connectionId: userId };
};
const climbUuid = randomUUID();
const makeInput = (change: Partial<PostClimbVideoInput> = {}): PostClimbVideoInput => ({
  id: randomUUID(),
  boardName: 'kilter',
  climbUuid,
  angle: 40,
  isMirror: true,
  bytes: PART_BYTES + 1,
  trimStartMs: 1000,
  trimEndMs: 9000,
  muted: true,
  coverAtMs: 2000,
  ...change,
});
let owner = account();
let other = account();
let worker = fakeVideoWorker(origin);

const post = (input: PostClimbVideoInput, ctx: ConnectionContext = owner): Promise<ClimbVideoUpload> =>
  climbVideoMutations.postClimbVideo(null, { input }, ctx);
const remove = (id: string, ctx: ConnectionContext = owner) => climbVideoMutations.deleteClimbVideo(null, { id }, ctx);
const stored = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0];
const refusedWith = (code: string) => ({ extensions: { code } });
/** So many finished videos, all posted `ageMs` ago. */
async function haveReady(amount: number, ageMs: number) {
  const { id: _id, ...clip } = makeInput();
  const postedAt = new Date(Date.now() - ageMs);
  const finished = { ...clip, userId: owner.userId, status: 'READY' as const, postedAt };
  const rows = Array.from({ length: amount }, () => ({ ...finished, id: randomUUID(), generation: randomUUID() }));
  await db.insert(videos).values(rows);
  return rows;
}
const removed = (id: string) => ({
  id,
  state: 'REMOVED',
  failure: null,
  partSize: PART_BYTES,
  urls: [],
  uploadedParts: [],
});

beforeEach(async () => {
  owner = account();
  other = account();
  worker = fakeVideoWorker(origin);
  vi.stubEnv('HOSTED_BETA_ENABLED', 'true');
  vi.stubEnv('HOSTED_BETA_USER_IDS', owner.userId);
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching');
  vi.stubEnv('HOSTED_BETA_WORKER_URL', origin);
  vi.stubEnv('HOSTED_BETA_SERVICE_TOKEN', 'a'.repeat(32));
  vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', 'b'.repeat(32));
  vi.stubGlobal('fetch', worker.fetch);
  await db.delete(videos);
  await db.insert(users).values([owner, other].map(({ userId }) => ({ id: userId, email: userId + '@example.test' })));
  await Promise.all([owner, other].map(({ userId }) => acceptRules(userId, CLIMB_VIDEO_RULES_VERSION)));
  await db.delete(boardClimbs).where(eq(boardClimbs.uuid, climbUuid));
  await db.insert(boardClimbs).values({
    uuid: climbUuid,
    boardType: 'kilter',
    layoutId: 1,
    userId: other.userId,
    isDraft: false,
    isListed: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('postClimbVideo', () => {
  it('serializes one hosted slot across devices, angles and mirrors until the owner removes it', async () => {
    vi.stubEnv('HOSTED_BETA_ONE_SEND_PER_CLIMB', 'true');
    const inputs = [makeInput(), makeInput({ angle: 45, isMirror: false })];
    const outcomes = await Promise.allSettled(inputs.map((input) => post(input)));
    const winner = outcomes.findIndex(({ status }) => status === 'fulfilled');
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(outcomes[1 - winner]).toMatchObject({ reason: refusedWith('CLIMB_VIDEO_SLOT_TAKEN') });
    await expect(post(inputs[winner])).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(post(makeInput(), other)).resolves.toMatchObject({ state: 'UPLOADING' });
    await remove(inputs[winner].id);
    await expect(post(inputs[1 - winner])).resolves.toMatchObject({ state: 'UPLOADING' });
  });

  it('leaves failed videos out of the hosted slot', async () => {
    vi.stubEnv('HOSTED_BETA_ONE_SEND_PER_CLIMB', 'true');
    const [finished] = await haveReady(1, 0);
    await expect(post(makeInput())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_SLOT_TAKEN'));
    await db.update(videos).set({ status: 'FAILED', failureReason: 'EXPIRED' }).where(eq(videos.id, finished.id));
    await expect(post(makeInput())).resolves.toMatchObject({ state: 'UPLOADING' });
  });

  it('writes the video down and hands out a link for every part', async () => {
    const input = makeInput();
    const upload = await post(input);
    expect(upload).toEqual({
      id: input.id,
      state: 'UPLOADING',
      failure: null,
      partSize: PART_BYTES,
      urls: [1, 2].map((part) => [origin, 'part', input.id, part].join('/')),
      uploadedParts: [],
    });
    expect(await stored(input.id)).toMatchObject({ ...input, userId: owner.userId, status: 'UPLOADING' });
    expect((await stored(input.id)).postedAt).toBeInstanceOf(Date);
    const sent = JSON.parse(worker.fetch.mock.lastCall![1].body);
    const { trimStartMs, trimEndMs, muted, coverAtMs } = input;
    const edit = { trimStartMs, trimEndMs, muted, coverAtMs };
    expect(sent).toEqual({ sizeBytes: input.bytes, edit, portraitOnly: true });
  });

  it('follows the upload to the end without anyone calling finish', async () => {
    const input = makeInput();
    await post(input);
    worker.land(input.id, 2);
    await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING', uploadedParts: [2] });
    worker.land(input.id, 1);
    const done = { urls: [], uploadedParts: [1, 2] };
    await expect(post(input)).resolves.toMatchObject({ state: 'PROCESSING', ...done });
    worker.ready(input.id);
    await expect(post(input)).resolves.toMatchObject({ state: 'READY', ...done });
    worker.calls.length = 0;
    await expect(post(input)).resolves.toMatchObject({ state: 'READY', ...done });
    expect(worker.calls).toEqual([]);
    expect(await db.select().from(videos)).toHaveLength(1);
  });

  it('says that nothing is left to send while the Worker still puts the parts together', async () => {
    const input = makeInput();
    await post(input);
    worker.jobs.get(input.id)!.parts = new Set([1, 2]);
    await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING', urls: [], uploadedParts: [1, 2] });
  });

  it('keeps one video when the reply is lost or two calls arrive at once', async () => {
    const input = makeInput();
    worker.loseNextReply('begin');
    await expect(post(input)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_BUSY'));
    const first = await post(input);
    expect(first).toMatchObject({ state: 'UPLOADING', urls: [expect.any(String), expect.any(String)] });
    await expect(post(input)).resolves.toEqual(first);

    const twice = makeInput();
    const [left, right] = await Promise.all([post(twice), post(twice)]);
    expect(left).toEqual(right);
    expect(await db.select().from(videos)).toHaveLength(2);
  });

  it('starts at the Worker when the first call died in between', async () => {
    const input = makeInput();
    await post(input);
    worker.jobs.delete(input.id);
    await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING', uploadedParts: [] });
    expect(worker.jobs.get(input.id)?.status).toBe('uploading');
  });

  it('starts nothing while the Worker is out of reach, and still knows a video that is all there', async () => {
    const input = makeInput();
    await post(input);
    worker.land(input.id, 1);
    worker.land(input.id, 2);
    await post(input);
    worker.fetch.mockRejectedValue(new Error('outage with a sensitive address'));
    await expect(post(input)).resolves.toMatchObject({ state: 'PROCESSING' });
    const fresh = makeInput();
    await expect(post(fresh)).rejects.toThrow(/^Video service unavailable$/);
    expect(await stored(fresh.id)).toBeUndefined();
  });

  it('refuses the id with another input, and tells another account nothing', async () => {
    const input = makeInput();
    await post(input);
    worker.calls.length = 0;
    const reused = refusedWith('CLIMB_VIDEO_ID_REUSED');
    for (const change of [
      { angle: 45 },
      { isMirror: false },
      { bytes: input.bytes + 1 },
      { trimStartMs: null },
      { trimEndMs: 8000 },
      { muted: false },
      { coverAtMs: null },
      { climbUuid: randomUUID() },
    ]) {
      await expect(post({ ...input, ...change })).rejects.toMatchObject(reused);
    }
    const attempt = await post(input, other).catch((error: unknown) => error);
    expect(attempt).toMatchObject(reused);
    expect(JSON.stringify(attempt)).not.toContain(owner.userId);
    await expect(remove(input.id, other)).resolves.toBe(true);
    expect(worker.calls).toEqual([]);
    expect(await stored(input.id)).toMatchObject({ userId: owner.userId, status: 'UPLOADING' });
  });

  it('hands out no new links once the day is over', async () => {
    const input = makeInput();
    await post(input);
    const yesterday = new Date(Date.now() - 1000);
    await db.update(videos).set({ cleanupAfter: yesterday }).where(eq(videos.id, input.id));
    const over = { state: 'FAILED', failure: 'EXPIRED', urls: [], uploadedParts: [] };
    // The answer does not wait for the Worker to clear the parts away.
    worker.loseNextReply('delete');
    await expect(post(input)).resolves.toMatchObject(over);
    expect(await stored(input.id)).toMatchObject({ status: 'FAILED', failureReason: 'EXPIRED' });
    await expect(post(input)).resolves.toMatchObject(over);
    expect(worker.jobs.get(input.id)?.status).toBe('deleted');
  });

  it('refuses an id that the Worker holds for another file', async () => {
    const input = makeInput();
    await post(input);
    worker.jobs.get(input.id)!.asked = 'something else';
    await expect(post(input)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_ID_REUSED'));
  });

  it('gives an id that two accounts send at once to one of them', async () => {
    const input = makeInput();
    const answers = await Promise.allSettled([post(input), post(input, other)]);
    expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(answers.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: refusedWith('CLIMB_VIDEO_ID_REUSED'),
    });
  });

  it('accepts a whole clip and a cut of up to 61 seconds, and nothing that makes no sense', async () => {
    const whole = makeInput({ trimStartMs: null, trimEndMs: null, muted: false, coverAtMs: null });
    await post(whole);
    expect(await stored(whole.id)).toMatchObject({ trimStartMs: 0, trimEndMs: null, muted: false, coverAtMs: null });
    await expect(post({ ...whole, trimStartMs: undefined })).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(post(makeInput({ trimStartMs: 5000, trimEndMs: 66_000 }))).resolves.toBeDefined();
    worker.calls.length = 0;
    for (const change of [
      { trimStartMs: -1 },
      { trimStartMs: 9000 },
      { trimStartMs: null, trimEndMs: 0 },
      { trimStartMs: 5000, trimEndMs: 66_001 },
      { trimStartMs: 0.5 },
      { coverAtMs: -1 },
      { bytes: 0 },
      { bytes: MAX_VIDEO_BYTES + 1 },
      { angle: -89 },
      { boardName: 'unknown' },
      { id: 'one' },
      { id: randomUUID().toUpperCase().replace(/^./, 'A') },
    ]) {
      await expect(post(makeInput(change))).rejects.toThrow();
    }
    expect(worker.calls).toEqual([]);
  });

  it('needs a climb that the climber can open, also to go on', async () => {
    const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
    await expect(post(makeInput({ climbUuid: randomUUID() }))).rejects.toMatchObject(unavailable);
    const input = makeInput();
    await post(input);
    await db.update(boardClimbs).set({ isDraft: true }).where(eq(boardClimbs.uuid, climbUuid));
    await expect(post(input)).rejects.toMatchObject(unavailable);
  });

  it.each([
    [200, 2 * 24 * 60 * 60 * 1000],
    [20, 60_000],
  ])('stops at %i videos, not counting failures or the pilot', async (limit, ageMs) => {
    const rows = await haveReady(limit, ageMs);
    const input = makeInput();
    await expect(post(input)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LIMIT'));
    expect(worker.jobs.size).toBe(0);
    // Asking about a video that is there takes no room.
    await expect(post({ ...input, id: rows[0].id })).resolves.toMatchObject({ state: 'READY' });
    await db.update(videos).set({ status: 'FAILED', failureReason: 'INTERNAL' }).where(eq(videos.id, rows[0].id));
    await db.insert(videos).values({ ...rows[0], id: randomUUID(), postedAt: null });
    // The last free place, by a phone that asks twice.
    await expect(Promise.all([post(input), post(input)])).resolves.toMatchObject([{ id: input.id }, { id: input.id }]);
    await expect(post(makeInput())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LIMIT'));
  });

  it('gives the last free place to one of many videos that arrive at once', async () => {
    await haveReady(19, 60_000);
    const answers = await Promise.allSettled(Array.from({ length: 12 }, () => post(makeInput())));
    const refusals = answers.flatMap((answer) => (answer.status === 'rejected' ? [answer.reason] : []));
    expect(refusals).toHaveLength(11);
    refusals.forEach((reason) => expect(reason).toMatchObject(refusedWith('CLIMB_VIDEO_LIMIT')));
    expect(await db.select().from(videos)).toHaveLength(20);
  });

  it('starts at most 40 videos a day, also when each one is deleted or fails', async () => {
    let input = makeInput();
    for (let started = 0; started < 40; started += 1) {
      input = makeInput();
      await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING' });
      if (started % 2) {
        await remove(input.id);
      } else {
        worker.fail(input.id, 'unreadable');
        await runHostedBetaCleanup();
      }
    }
    const next = makeInput();
    await expect(post(next)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LIMIT'));
    expect(await stored(next.id)).toBeUndefined();
    // Asking about one that is there starts nothing.
    await expect(post(input)).resolves.toEqual(removed(input.id));
    await expect(post(makeInput(), other)).resolves.toMatchObject({ state: 'UPLOADING' });
  });
});

describe('deleteClimbVideo', () => {
  it('ends the id for good, also once the row is gone', async () => {
    const input = makeInput();
    await post(input);
    await expect(remove(input.id)).resolves.toBe(true);
    expect(await stored(input.id)).toBeUndefined();
    await expect(post(input)).resolves.toEqual(removed(input.id));
    expect(await stored(input.id)).toBeUndefined();
    await expect(remove(input.id)).resolves.toBe(true);
    // Neither the limits nor a climb that is gone too may hide that answer.
    await db.delete(boardClimbs).where(eq(boardClimbs.uuid, climbUuid));
    await expect(post(input)).resolves.toEqual(removed(input.id));
  });

  it('works for the owner with everything switched off, and is retried when the Worker is down', async () => {
    const input = makeInput();
    await post(input);
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    worker.fetch.mockRejectedValueOnce(new Error('outage'));
    await expect(remove(input.id)).resolves.toBe(true);
    expect((await stored(input.id)).userId).toBeNull();
    vi.stubEnv('HOSTED_BETA_ENABLED', 'true');
    await expect(post(input)).resolves.toEqual(removed(input.id));
    await runHostedBetaCleanup();
    expect(await stored(input.id)).toBeUndefined();
    expect(worker.jobs.get(input.id)?.status).toBe('deleted');
  });

  it('turns down a post that arrives after its delete', async () => {
    const input = makeInput();
    await expect(remove(input.id)).resolves.toBe(true);
    await expect(post(input)).resolves.toEqual(removed(input.id));
    expect(await stored(input.id)).toBeUndefined();
    // The phone stops asking at true, so without the Worker the answer cannot be true.
    const next = makeInput();
    worker.fetch.mockRejectedValueOnce(new Error('outage'));
    await expect(remove(next.id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_BUSY'));
    await expect(remove(next.id)).resolves.toBe(true);
    await expect(post(next)).resolves.toEqual(removed(next.id));
  });

  it('takes along a post that writes its row while the delete is looking', async () => {
    const [early, late] = [makeInput(), makeInput()];
    const select = db.select.bind(db);
    // There was no row to delete a moment ago. Now there is.
    const lookLater = async () => {
      await post(early);
      return select().from(videos).where(eq(videos.id, early.id));
    };
    vi.spyOn(db, 'select')
      // Whether they ever agreed to the rules.
      .mockImplementationOnce(select as never)
      .mockReturnValueOnce({ from: () => ({ where: lookLater }) } as never);
    await expect(remove(early.id)).resolves.toBe(true);

    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementation(async (url, init) => {
      if (url.endsWith('/delete')) {
        worker.fetch.mockImplementation(real);
        await post(late);
      }
      return real(url, init);
    });
    await expect(remove(late.id)).resolves.toBe(true);
    for (const input of [early, late]) {
      expect(await stored(input.id)).toBeUndefined();
      await expect(post(input)).resolves.toEqual(removed(input.id));
    }
  });

  it('wins from a post that is about to begin', async () => {
    const input = makeInput();
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementation(async (url, init) => {
      if (url.endsWith('/begin')) {
        worker.fetch.mockImplementation(real);
        await remove(input.id);
      }
      return real(url, init);
    });
    await expect(post(input)).resolves.toEqual(removed(input.id));
    expect(await stored(input.id)).toBeUndefined();
  });

  it('wins from a post that just heard the video is ready', async () => {
    const input = makeInput();
    await post(input);
    worker.land(input.id, 1);
    worker.land(input.id, 2);
    worker.ready(input.id);
    const real = worker.fetch.getMockImplementation()!;
    worker.fetch.mockImplementation(async (url, init) => {
      const reply = await real(url, init);
      if (url.endsWith('/status')) {
        // The files are still to go.
        await db.update(videos).set({ userId: null }).where(eq(videos.id, input.id));
      }
      return reply;
    });
    await expect(post(input)).resolves.toEqual(removed(input.id));
    expect(await stored(input.id)).toMatchObject({ userId: null, status: 'UPLOADING' });
  });

  it('answers removed when the climb went, and the files follow', async () => {
    const input = makeInput();
    await post(input);
    await db.transaction((tx) => deleteClimbDependentRows(tx, 'kilter', [climbUuid]));
    await expect(post(input)).resolves.toEqual(removed(input.id));
    await runHostedBetaCleanup();
    await expect(post(input)).resolves.toEqual(removed(input.id));
  });

  it('needs an account', async () => {
    await expect(remove(randomUUID(), { ...owner, isAuthenticated: false })).rejects.toThrow('Authentication');
  });
});

describe('a clip from the pilot', () => {
  it('never becomes a posted video, whatever is called with its id', async () => {
    const { boardName, angle, isMirror, bytes } = makeInput();
    const target = { boardName, climbUuid, angle, isMirror, bytes };
    const { id } = await hostedBetaMutations.beginHostedBetaUpload(null, { input: target }, owner);
    const postedRows = () =>
      db
        .select()
        .from(videos)
        .where(sql`${videos.postedAt} is not null`);
    const wholeClip = { trimStartMs: null, trimEndMs: null, muted: false, coverAtMs: null };
    const tryToPost = () =>
      expect(post({ ...target, ...wholeClip, id })).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_ID_REUSED'));

    await tryToPost();
    // Not even when nothing but posted_at tells the two apart.
    await db.update(videos).set({ trimStartMs: 0, muted: false }).where(eq(videos.id, id));
    await tryToPost();
    await hostedBetaMutations.resumeHostedBetaUpload(null, { id }, owner);
    await runHostedBetaCleanup();
    worker.land(id, 1);
    worker.land(id, 2);
    await hostedBetaQueries.hostedBetaVideos(null, target, owner);
    await tryToPost();
    worker.ready(id);
    await hostedBetaQueries.hostedBetaVideos(null, target, owner);
    await runHostedBetaCleanup();
    await tryToPost();
    expect(
      await db
        .select()
        .from(videos)
        .where(and(eq(videos.id, id), eq(videos.status, 'READY'))),
    ).toHaveLength(1);
    expect(await postedRows()).toEqual([]);
  });

  it('is what a backend without these columns writes', async () => {
    const id = randomUUID();
    await db.execute(sql`
      INSERT INTO hosted_beta_videos (id, user_id, board_name, climb_uuid, angle, is_mirror, bytes, status, cleanup_after)
      VALUES (${id}, ${owner.userId}, 'kilter', ${climbUuid}, 40, false, 1, 'UPLOADING', now() + interval '1 day')
    `);
    expect(await stored(id)).toMatchObject({ postedAt: null, muted: null, generation: null, hiddenAt: null });
  });
});
