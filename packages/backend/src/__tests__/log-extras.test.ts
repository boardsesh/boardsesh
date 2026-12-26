import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';
import { keepVoteCounts } from './helpers/video-likes';

const { hostedBetaVideos: videos } = schema;
let world: LogThreadWorld;
type Name = Parameters<LogThreadWorld['as']>[0];

let dropTrigger: () => Promise<unknown>;
beforeAll(async () => {
  dropTrigger = await keepVoteCounts();
});
afterAll(() => dropTrigger());

beforeEach(async () => {
  world = await logThreadWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** [how many videos it says, the ids it gives] for each log, by its uuid. */
const videosOn = async (uuids: string[], name: Name) =>
  Object.fromEntries(
    (await world.logExtras(uuids, name)).map((row) => [row.tickUuid, [row.videoCount, row.videos.map(({ id }) => id)]]),
  );
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

it('gives each log its own videos, the newest first and at most ten', async () => {
  const [busy, plain] = [await world.addLog(world.on), await world.addLog(world.on)];
  const onBusy: string[] = [];
  for (let days = 1; days <= 12; days += 1) {
    onBusy.push(await world.addVideo({ tickUuid: busy, postedAt: daysAgo(days) }));
  }
  const asked = [plain, busy, world.tickUuid, busy];
  for (const name of ['stranger', 'signedOut', 'owner'] as const) {
    const rows = await world.logExtras(asked, name);
    // In the order they were asked for, each once.
    expect(rows.map(({ tickUuid }) => tickUuid)).toEqual([plain, busy, world.tickUuid]);
    await expect(videosOn(asked, name)).resolves.toEqual({
      [plain]: [0, []],
      [busy]: [12, onBusy.slice(0, 10)],
      [world.tickUuid]: [1, [world.videoId]],
    });
  }
  const [{ videos: shown }] = await world.logExtras([world.tickUuid], 'stranger');
  expect(shown).toMatchObject([{ id: world.videoId, posterUrl: expect.stringContaining(world.videoId) }]);
});

it('tells the climber about every video there, and others only about the ones they can watch', async () => {
  const { tickUuid } = world;
  const hidden = { hiddenAt: new Date(), hiddenReason: 'ABUSE' as const };
  const unfinished = { generation: null, width: null, height: null };
  const theirs = [
    world.videoId,
    await world.addVideo({ tickUuid, postedAt: daysAgo(1), ...hidden }),
    await world.addVideo({ tickUuid, postedAt: daysAgo(2), ...hidden, takenDownAt: new Date() }),
    await world.addVideo({ tickUuid, postedAt: daysAgo(3), status: 'PROCESSING', ...unfinished }),
    await world.addVideo({ tickUuid, postedAt: daysAgo(4), status: 'FAILED', ...unfinished }),
  ];
  // A clip from the pilot was never posted.
  await world.addVideo({ tickUuid, postedAt: null });
  await expect(videosOn([tickUuid], 'owner')).resolves.toEqual({ [tickUuid]: [5, theirs] });
  for (const name of ['stranger', 'signedOut'] as const) {
    await expect(videosOn([tickUuid], name)).resolves.toEqual({ [tickUuid]: [1, [world.videoId]] });
  }

  // Deleting the log can take these down, so its climber hears of them without watching too.
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting=false,climb-video-watching=false');
  await expect(videosOn([tickUuid], 'owner')).resolves.toEqual({ [tickUuid]: [5, []] });
  await expect(videosOn([tickUuid], 'stranger')).resolves.toEqual({ [tickUuid]: [0, []] });
});

it('leaves out a log that they can’t read, the same as one that never was', async () => {
  const [followers, onlyMe] = [await world.addLog(world.on), await world.addLog(world.on)];
  await world.addVideo({ tickUuid: followers });
  await world.addVideo({ tickUuid: onlyMe });
  await world.setAudience(followers, 'followers');
  await world.setAudience(onlyMe, 'only_me');
  const asked = [followers, onlyMe, 'no-such-log', world.tickUuid];
  const seenBy = async (name: Name) => (await world.logExtras(asked, name)).map(({ tickUuid }) => tickUuid);
  await expect(seenBy('stranger')).resolves.toEqual([world.tickUuid]);
  await expect(seenBy('signedOut')).resolves.toEqual([world.tickUuid]);
  await expect(seenBy('follower')).resolves.toEqual([followers, world.tickUuid]);
  await expect(seenBy('owner')).resolves.toEqual([followers, onlyMe, world.tickUuid]);
});

it('tells the climber who their log is for, and nobody else', async () => {
  const [plain, open, followers, onlyMe] = await Promise.all([1, 2, 3, 4].map(() => world.addLog(world.on)));
  const [staleChoice, reopened] = await Promise.all([1, 2].map(() => world.addLog(world.on)));
  await world.setAudience(open, 'public');
  await world.setAudience(followers, 'followers');
  await world.setAudience(onlyMe, 'only_me');
  // From before the account went private the last time, and from after.
  await world.setAudience(staleChoice, 'public', 'tick', world.people.owner, 1);
  await world.setAudience(reopened, 'public', 'tick', world.people.owner, 2);
  const notTheirs = await world.addLog(world.on, { userId: world.people.setter });
  const asked = [plain, open, followers, onlyMe, staleChoice, reopened, notTheirs];
  const audiences = async (name: Name) =>
    Object.fromEntries((await world.logExtras(asked, name)).map(({ tickUuid, audience }) => [tickUuid, audience]));

  await expect(audiences('owner')).resolves.toEqual({
    [plain]: 'public',
    [open]: 'public',
    [followers]: 'followers',
    [onlyMe]: 'only_me',
    [staleChoice]: 'public',
    [reopened]: 'public',
    [notTheirs]: null,
  });
  await expect(audiences('follower')).resolves.toEqual({
    ...Object.fromEntries([plain, open, followers, staleChoice, reopened].map((uuid) => [uuid, null])),
    [notTheirs]: null,
  });
  for (const name of ['stranger', 'signedOut'] as const) {
    const told = await audiences(name);
    expect(Object.keys(told).sort()).toEqual([plain, open, staleChoice, reopened, notTheirs].sort());
    expect(Object.values(told)).toEqual([null, null, null, null, null]);
  }

  await db.insert(schema.userProfiles).values({ userId: world.people.owner, isPrivate: true, privacyRevision: 2 });
  await expect(audiences('owner')).resolves.toEqual({
    [plain]: 'followers',
    [open]: 'followers',
    [followers]: 'followers',
    [onlyMe]: 'only_me',
    [staleChoice]: 'followers',
    [reopened]: 'public',
    [notTheirs]: null,
  });
  // The words say what the rule does.
  await expect(audiences('stranger')).resolves.toEqual({ [reopened]: null, [notTheirs]: null });
});

it('still counts the climber’s own videos when nobody can open the climb any more', async () => {
  const onWall = await world.addClimb(world.onWall);
  await world.letOnWall([world.people.owner]);
  const tickUuid = await world.addLog(onWall);
  const videoId = await world.addVideo({ tickUuid }, onWall);
  await expect(videosOn([tickUuid], 'insider')).resolves.toEqual({ [tickUuid]: [1, [videoId]] });
  await expect(videosOn([tickUuid], 'stranger')).resolves.toEqual({});
  await db.delete(schema.boardClimbs).where(eq(schema.boardClimbs.uuid, onWall.climbUuid));
  await expect(videosOn([tickUuid], 'insider')).resolves.toEqual({});
  await expect(world.logExtras([tickUuid], 'owner')).resolves.toMatchObject([{ videoCount: 1, commentCount: 0 }]);
});

it('takes a hundred logs and not one more', async () => {
  await expect(world.logExtras([], 'stranger')).resolves.toEqual([]);
  const uuids = Array.from({ length: 100 }, (_, index) => `log-${index}`);
  await expect(world.logExtras(uuids, 'stranger')).resolves.toEqual([]);
  await expect(world.logExtras([...uuids, 'one-more'], 'stranger')).rejects.toThrow('At most 100 logs at once');
});

it('answers a list of videos the same as the logs they are on', async () => {
  await world.giveLike(world.log, 'stranger');
  await world.giveLike(world.video, 'follower');
  await world.giveComment(world.log, 'follower', 'Nice');
  const [{ likeCount, viewerLiked, commentCount, videos: shown }] = await world.logExtras([world.tickUuid], 'stranger');
  expect([likeCount, viewerLiked, commentCount]).toEqual([2, true, 1]);
  expect(shown).toMatchObject([{ likeCount, viewerLiked, commentCount }]);
  // Hidden: nobody finds its thread, so it says nothing of the log's either.
  await db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, world.videoId));
  await expect(world.logExtras([world.tickUuid], 'owner')).resolves.toMatchObject([
    { likeCount: 1, commentCount: 1, videos: [{ likeCount: 0, commentCount: 0, removedReason: 'CHECKING' }] },
  ]);
});
