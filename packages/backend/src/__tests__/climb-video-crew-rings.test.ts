import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CrewVideoRing } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoFeedWorld, DAY, HOUR, minutesAgo, type ClimbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { signedOut, viewer } from './helpers/climb-video-world';

const { climbVideoWatches: watches, climbVideoWatchSettings, userBlocks, userFollows, userProfiles } = schema;
let world: ClimbVideoFeedWorld;

/** `stranger` looks at Home, and follows nobody yet. */
beforeEach(async () => {
  world = await climbVideoFeedWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const rings = (ctx: ConnectionContext = world.me, args: { first?: number | null } = {}): Promise<CrewVideoRing[]> =>
  climbVideoQueries.crewVideoRings(null, args, ctx);
/** Who has a ring and how many they haven't watched, in order. */
const summary = async (ctx?: ConnectionContext) =>
  (await rings(ctx)).map(({ climber, unwatchedCount }) => [climber.id, unwatchedCount]);
const idsIn = async (ctx?: ConnectionContext) => (await rings(ctx)).flatMap(({ videos }) => videos.map(({ id }) => id));
const watch = (...ids: string[]) =>
  db.insert(watches).values(
    ids.map((videoId) => ({
      userId: world.watcher,
      videoId,
      firstWatchedAt: new Date(),
      lastWatchedAt: new Date(),
    })),
  );

describe('whose videos', () => {
  it('are of climbers they follow, on any type of board and without a bar', async () => {
    const { post, follow, people } = world;
    const kilter = await post('kilter', { postedAt: minutesAgo(2) });
    const tension = await post('tension', { postedAt: minutesAgo(1) }, { boardType: 'tension', layoutId: 9 });
    await post('not followed', { userId: people.setter });
    await expect(rings()).resolves.toEqual([]);
    await follow(people.owner);
    const [ring, ...others] = await rings();
    expect(others).toEqual([]);
    expect(ring).toMatchObject({ climber: { id: people.owner, displayName: 'owner' }, unwatchedCount: 2 });
    expect(ring.videos.map(({ id }) => id)).toEqual([tension.id, kilter.id]);
    expect(ring.latestPostedAt).toBe(ring.videos[0].postedAt);
    expect(ring.videos[0].posterUrl).toContain(tension.id);
  });

  it('are never their own', async () => {
    const { post, follow, people } = world;
    await post('mine', { userId: people.stranger });
    const { id } = await post('theirs');
    await follow(people.owner);
    await expect(idsIn()).resolves.toEqual([id]);
  });

  it('are of the last 14 days', async () => {
    const { post, follow, people } = world;
    await follow(people.owner);
    await follow(people.setter);
    await post('too old', { userId: people.setter, postedAt: minutesAgo(14 * DAY + 1) });
    await post('too old as well', { postedAt: minutesAgo(15 * DAY) });
    const { id } = await post('just in time', { postedAt: minutesAgo(14 * DAY - HOUR) });
    await expect(summary()).resolves.toEqual([[people.owner, 1]]);
    await expect(idsIn()).resolves.toEqual([id]);
  });

  it('are nobody’s for somebody who is signed out, or while watching is off', async () => {
    const { post, follow, people } = world;
    await post('one');
    await follow(people.owner);
    await expect(rings()).resolves.toHaveLength(1);
    const select = vi.spyOn(db, 'select');
    await expect(rings(signedOut())).resolves.toEqual([]);
    // A claimed id counts for nothing without a session.
    await expect(rings({ ...world.me, isAuthenticated: false })).resolves.toEqual([]);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching=false');
    await expect(rings()).resolves.toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('who gets to see what', () => {
  it('leaves out and doesn’t count what this climber may not watch', async () => {
    const { post, follow, people, report, me } = world;
    await follow(people.owner);
    const now = new Date();
    const reported = await post('reported by me');
    await report(reported.id, 'NOT_THE_CLIMB', me);
    await post('being checked', { hiddenAt: now });
    await post('taken down', { hiddenAt: now, takenDownAt: now });
    await post('unfinished', { status: 'PROCESSING', generation: null });
    await post('failed', { status: 'FAILED', failureReason: 'TOO_LONG' });
    await post('pilot', { postedAt: null });
    await post('waits for a yes', { awaitingSince: now, forUserId: people.stranger });
    await post('draft', {}, { isDraft: true });
    await post('unlisted climb', {}, { isListed: false });
    await post('hidden climb', {}, { isHidden: true });
    // Nothing to open, so no ring either.
    await expect(rings()).resolves.toEqual([]);
    const { id } = await post('open');
    await expect(summary()).resolves.toEqual([[people.owner, 1]]);
    await expect(idsIn()).resolves.toEqual([id]);
  });

  it('shows videos on a private wall only to who can see the wall', async () => {
    const { post, people, onWall } = world;
    const { id } = await post('on the wall', {}, onWall);
    // Both follow the climber, and only one of them is let on the wall.
    await expect(idsIn(viewer(people.insider))).resolves.toEqual([id]);
    await expect(rings(viewer(people.follower))).resolves.toEqual([]);
  });

  it('leaves out a blocked climber, whoever blocked whom', async () => {
    const { post, follow, people } = world;
    const { owner, setter, member, stranger } = people;
    for (const userId of [owner, setter, member]) {
      await post(userId, { userId });
      await follow(userId);
    }
    // The follows stay here on purpose: the block alone has to do it.
    await db.insert(userBlocks).values([
      { blockerId: setter, blockedId: stranger },
      { blockerId: stranger, blockedId: member },
    ]);
    await expect(summary()).resolves.toEqual([[owner, 1]]);
  });

  it('goes by the audience of the log that a video is on', async () => {
    const { post, addClimb, addVideo, follow, people } = world;
    const { addLog, setAudience } = climbVideoLogs(world);
    await follow(people.owner);
    const climb = await addClimb();
    const tickUuid = await addLog(climb);
    const onLog = await addVideo({ tickUuid, postedAt: minutesAgo(1) }, climb);
    const { id: open } = await post('open', { postedAt: minutesAgo(2) });
    await expect(idsIn()).resolves.toEqual([onLog, open]);
    await setAudience(tickUuid, 'only_me');
    await expect(idsIn()).resolves.toEqual([open]);
    await expect(summary()).resolves.toEqual([[people.owner, 1]]);
    await setAudience(tickUuid, 'followers');
    await expect(idsIn()).resolves.toEqual([onLog, open]);
  });

  it('shows a private account to its followers, and not to who only asked', async () => {
    const { post, people } = world;
    await db.insert(userProfiles).values({ userId: people.owner, isPrivate: true, displayName: 'Ow Ner' });
    await post('one');
    await expect(rings(viewer(people.follower))).resolves.toMatchObject([{ climber: { displayName: 'Ow Ner' } }]);
    await expect(rings(viewer(people.pending))).resolves.toEqual([]);
  });
});

describe('what they watched', () => {
  it('counts what is unwatched, and keeps a climber whose videos are all watched', async () => {
    const { post, follow, people } = world;
    await follow(people.owner);
    const older = await post('older', { postedAt: minutesAgo(2) });
    const newer = await post('newer', { postedAt: minutesAgo(1) });
    await expect(summary()).resolves.toEqual([[people.owner, 2]]);
    await watch(newer.id);
    await expect(rings()).resolves.toMatchObject([{ unwatchedCount: 1, unwatchedVideoIds: [older.id] }]);
    await watch(older.id);
    await expect(rings()).resolves.toMatchObject([{ unwatchedCount: 0, unwatchedVideoIds: [] }]);
    await expect(idsIn()).resolves.toEqual([newer.id, older.id]);
    // What somebody else watched changes nothing.
    await expect(summary(viewer(people.follower))).resolves.toEqual([[people.owner, 2]]);
  });

  it('is nothing while the history is off, so everything counts', async () => {
    const { post, follow, people, turn } = world;
    await follow(people.owner);
    const { id } = await post('one');
    await turn(false);
    // Also not a row that is there all the same.
    await watch(id);
    await expect(rings()).resolves.toMatchObject([{ unwatchedCount: 1, unwatchedVideoIds: [id] }]);
    await db.update(climbVideoWatchSettings).set({ keepsHistory: true });
    await expect(summary()).resolves.toEqual([[people.owner, 0]]);
  });
});

describe('the order and the limits', () => {
  it('puts climbers with something unwatched first, then whoever posted last', async () => {
    const { post, follow, people } = world;
    const { owner, setter, member, insider } = people;
    for (const userId of [owner, setter, member, insider]) {
      await follow(userId);
    }
    const newest = await post('watched, newest', { userId: owner, postedAt: minutesAgo(1) });
    const watched = await post('watched', { userId: setter, postedAt: minutesAgo(2) });
    await post('unwatched', { userId: member, postedAt: minutesAgo(HOUR) });
    await post('unwatched, oldest', { userId: insider, postedAt: minutesAgo(DAY) });
    await watch(newest.id, watched.id);
    const expected = [member, insider, owner, setter];
    expect((await rings()).map(({ climber }) => climber.id)).toEqual(expected);
    expect((await rings(world.me, { first: 2 })).map(({ climber }) => climber.id)).toEqual(expected.slice(0, 2));
  });

  it('gives five videos each, the newest, and an older unwatched one before a watched one', async () => {
    const { post, follow, people } = world;
    await follow(people.owner);
    const ids: string[] = [];
    for (let nth = 0; nth < 7; nth++) {
      ids.push((await post('nth ' + nth, { postedAt: minutesAgo(nth + 1) })).id);
    }
    await expect(summary()).resolves.toEqual([[people.owner, 7]]);
    await expect(idsIn()).resolves.toEqual(ids.slice(0, 5));
    // No more than the videos that are there, though the count goes on.
    expect((await rings())[0].unwatchedVideoIds).toEqual(ids.slice(0, 5));
    await watch(...ids.slice(0, 5));
    await expect(summary()).resolves.toEqual([[people.owner, 2]]);
    const [ring] = await rings();
    expect(ring.videos.map(({ id }) => id)).toEqual([ids[0], ids[1], ids[2], ids[5], ids[6]]);
    expect(ring.unwatchedVideoIds).toEqual([ids[5], ids[6]]);
  });

  it('gives at most 20 climbers, whatever is asked for', async () => {
    const { addPeople, post, people, me } = world;
    const crew = await addPeople(21);
    await db.insert(userFollows).values(crew.map((followingId) => ({ followerId: people.stranger, followingId })));
    for (const userId of crew) {
      await post(userId, { userId });
    }
    await expect(rings()).resolves.toHaveLength(20);
    await expect(rings(me, { first: null })).resolves.toHaveLength(20);
    await expect(rings(me, { first: 500 })).resolves.toHaveLength(20);
    await expect(rings(me, { first: 0 })).resolves.toHaveLength(1);
  });
});
