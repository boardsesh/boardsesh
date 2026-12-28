import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { redisClientManager } from '../redis/client';
import { climbVideoFeedWorld, DAY, minutesAgo, type ClimbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { signedOut, viewer } from './helpers/climb-video-world';

const { hostedBetaVideos: videos } = schema;
const closed = { items: [], endCursor: null, hasMore: false, openForHome: false };
let world: ClimbVideoFeedWorld;

beforeEach(async () => {
  world = await climbVideoFeedWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const isOpen = async () => (await world.page()).openForHome;

it('needs 30 videos, and says no more than that there is no feed', async () => {
  const [first] = await world.fillBar(29);
  for (const ctx of [world.me, viewer(world.people.owner), signedOut()]) {
    await expect(world.page({}, ctx)).resolves.toEqual(closed);
  }
  await world.post('the last one');
  await expect(world.page({}, world.me)).resolves.toMatchObject({ hasMore: true, openForHome: true });
  // Signed out the feed stays shut, whatever the bar says.
  await expect(world.page({}, signedOut())).resolves.toEqual(closed);
  await db.delete(videos).where(eq(videos.id, first));
  await expect(world.page()).resolves.toEqual(closed);
});

it('needs 8 climbers', async () => {
  await world.fillBar(40, 7);
  await expect(isOpen()).resolves.toBe(false);
  await world.post('of the eighth');
  await expect(isOpen()).resolves.toBe(true);
});

it('needs 5 from the last 14 days', async () => {
  await world.fillBar(40, 8, 15 * DAY);
  for (let nth = 0; nth < 4; nth++) {
    await world.post('new', { postedAt: minutesAgo(13 * DAY) });
  }
  await expect(isOpen()).resolves.toBe(false);
  await world.post('the fifth', { postedAt: minutesAgo(13 * DAY) });
  await expect(isOpen()).resolves.toBe(true);
});

it('is for one type of board', async () => {
  await world.fillBar();
  await world.post('elsewhere', {}, { boardType: 'tension' });
  await expect(isOpen()).resolves.toBe(true);
  await expect(world.page({ boardName: 'tension' })).resolves.toEqual(closed);
});

it('counts only what anybody may watch, so it never tells of the rest', async () => {
  const { people, post, page } = world;
  await db.insert(schema.userProfiles).values({ userId: people.setter, isPrivate: true });
  await world.fillBar(29);
  // `insider` may watch this one, and still gets the answer everybody gets.
  await db.insert(schema.userFollows).values({ followerId: people.insider, followingId: people.setter });
  await post('of a private account', { userId: people.setter });
  await post('taken down', { hiddenAt: new Date(), takenDownAt: new Date() });
  await post('on a hidden climb', {}, { isHidden: true });
  await post('unfinished', { status: 'PROCESSING', generation: null });
  for (const ctx of [world.me, viewer(people.insider), viewer(people.setter), signedOut()]) {
    await expect(page({}, ctx)).resolves.toEqual(closed);
  }
});

it('ends a feed that somebody is in the middle of', async () => {
  const [first] = await world.fillBar();
  const { endCursor: after } = await world.page();
  await db.delete(videos).where(eq(videos.id, first));
  await expect(world.page({ after })).resolves.toEqual(closed);
});

it('is asked once in five minutes for everybody, and holds nothing but the answer', async () => {
  const kept = new Map<string, string>();
  const publisher = {
    get: vi.fn(async (key: string) => kept.get(key) ?? null),
    set: vi.fn(async (key: string, answer: string) => void kept.set(key, answer)),
  };
  vi.spyOn(redisClientManager, 'getClients').mockReturnValue({ publisher } as never);
  await world.fillBar();
  // Only here: the limits of the other parts use Redis as well.
  const { isFeedOpen } = await import('../services/climb-video-feed/bar');
  vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
  await expect(isFeedOpen('kilter')).resolves.toBe(true);
  expect(publisher.set).toHaveBeenCalledExactlyOnceWith('climb-video-feed-bar:v1:kilter', 'true', 'EX', 300);
  await db.delete(videos);
  await expect(isFeedOpen('kilter')).resolves.toBe(true);
  await expect(isFeedOpen('tension')).resolves.toBe(false);
  expect(publisher.set).toHaveBeenCalledTimes(2);
});
