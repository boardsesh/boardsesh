import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { socialNotificationQueries } from '../graphql/resolvers/social/notifications';
import { socialVoteMutations } from '../graphql/resolvers/social/votes';
import { stopJobQueue } from '../services/job-queue';
import { climbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { climbVideoLogs, type LogAudience } from './helpers/climb-video-logs';
import { refusedWith } from './helpers/climb-video-review-world';
import { climbVideoWorld, signedOut, switchVideosOn, viewer } from './helpers/climb-video-world';
import { startPushQueue, videoCommentNoticesWorld } from './helpers/video-comment-notices-world';
import { agreeToRules, comment, commentCounts, thread, writeComment } from './helpers/video-comments';

// Everything that gives something of a video away, for one that is on a closed log. The
// lists, the links and one video by its id are in climb-video-log-audience.test.ts.

beforeAll(startPushQueue);
afterAll(stopJobQueue);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Closing = [LogAudience | 'is missing', boolean];
/** How the log is closed, and whether a follower is still let in. */
const closings: Closing[] = [
  ['only_me', false],
  ['followers', true],
  ['is missing', false],
];

type World = Parameters<typeof climbVideoLogs>[0];
/** Closes the log, after what came before. */
async function close(world: World, tickUuid: string, how: Closing[0]) {
  if (how === 'is missing') {
    await db.delete(schema.boardseshTicks).where(eq(schema.boardseshTicks.uuid, tickUuid));
  } else {
    await climbVideoLogs(world).setAudience(tickUuid, how);
  }
}

describe('the feed', () => {
  it.each(closings)('leaves it out where the log %s closes it', async (how, isForFollowers) => {
    const world = await climbVideoFeedWorld();
    await world.fillBar();
    const { id, ...on } = await world.post('closed');
    const tickUuid = await climbVideoLogs(world).addLog(on);
    await db.update(schema.hostedBetaVideos).set({ tickUuid }).where(eq(schema.hostedBetaVideos.id, id));
    const isIn = async (ctx: ConnectionContext) =>
      (await world.page({ first: 20 }, ctx)).items.some(({ video }) => video.id === id);
    const [stranger, follower] = [viewer(world.people.stranger), viewer(world.people.follower)];
    // Signed out there is no feed at all.
    await expect(Promise.all([stranger, follower, signedOut()].map(isIn))).resolves.toEqual([true, true, false]);
    await close(world, tickUuid, how);
    await expect(Promise.all([stranger, follower, signedOut()].map(isIn))).resolves.toEqual([
      false,
      isForFollowers,
      false,
    ]);
  });

  it('opens on Home only for videos that anybody may watch', async () => {
    const world = await climbVideoFeedWorld();
    const { addLog, setAudience } = climbVideoLogs(world);
    await world.fillBar(29);
    const { id, ...on } = await world.post('the thirtieth');
    const tickUuid = await addLog(on);
    await db.update(schema.hostedBetaVideos).set({ tickUuid }).where(eq(schema.hostedBetaVideos.id, id));
    const isOpenFor = async (userId: string) => (await world.page({}, viewer(userId))).openForHome;
    await expect(isOpenFor(world.people.stranger)).resolves.toBe(true);
    await setAudience(tickUuid, 'followers');
    // Also for one who may watch it, so that nobody learns that it is there.
    for (const person of ['stranger', 'follower', 'owner'] as const) {
      await expect(isOpenFor(world.people[person])).resolves.toBe(false);
    }
  });
});

describe('what others do with a video', () => {
  it.each(closings)('is over for them once the log %s closes it', async (how, isForFollowers) => {
    const world = await climbVideoFeedWorld();
    await agreeToRules(Object.values(world.people));
    const { stranger, follower, owner } = world.people;
    const tickUuid = await climbVideoLogs(world).addLog(world.on);
    const id = await world.addVideo({ tickUuid });
    await writeComment(id, stranger, 'Nice');
    await close(world, tickUuid, how);

    for (const [userId, isLetIn] of [
      [stranger, false],
      [follower, isForFollowers],
    ] as const) {
      const ctx = viewer(userId) as ConnectionContext;
      const does = (call: Promise<unknown>) =>
        call.then(
          () => true,
          () => false,
        );
      const like = { entityType: 'climb_video', entityId: id, value: 1 };
      await world.send([world.look(id, new Date())], userId);
      const tried = {
        reads: (await thread(id, ctx)).toString(),
        counts: Object.values(await commentCounts(world.on, ctx)),
        isWatchKept: (await world.kept(userId)).length > 0,
        likes: await does(socialVoteMutations.vote(null, { input: like }, ctx)),
        comments: await does(comment(id, ctx, 'Thanks')),
        // Last, because nobody sees a video again that they reported.
        reports: await does(world.report(id, 'OTHER', viewer(userId), 'Look at this one')),
      };
      expect(tried).toEqual({
        reads: isLetIn ? 'Nice' : '',
        counts: isLetIn ? [1] : [],
        isWatchKept: isLetIn,
        likes: isLetIn,
        comments: isLetIn,
        reports: isLetIn,
      });
    }
    // It is still all there for the climber.
    await expect(thread(id, viewer(owner) as ConnectionContext)).resolves.toContain('Nice');
  });

  it.each(closings)('is not told about again once the log %s closes it', async (how, isForFollowers) => {
    const world = await videoCommentNoticesWorld();
    const { owner, stranger, follower } = world.people;
    const tickUuid = await climbVideoLogs(world).addLog(world.on);
    const id = await world.addVideo({ tickUuid });
    const people = [stranger, follower];
    await Promise.all(people.map((userId) => world.addPhone(userId)));
    const asked = await Promise.all(people.map((userId) => writeComment(id, userId, 'How?')));
    for (const parent of asked) {
      await world.say(id, owner, 'Like so', parent);
    }
    const inbox = async (userId: string) => {
      const { groups } = await socialNotificationQueries.groupedNotifications(
        null,
        {},
        viewer(userId) as ConnectionContext,
      );
      return groups.length;
    };
    await expect(Promise.all(people.map(inbox))).resolves.toEqual([1, 1]);
    await close(world, tickUuid, how);
    const left = isForFollowers ? 1 : 0;
    await expect(Promise.all(people.map(inbox))).resolves.toEqual([0, left]);
    // Nor by a push that was waiting, or a comment that comes now.
    await expect(world.deliver(stranger)).resolves.toEqual([]);
    await expect(world.deliver(follower)).resolves.toHaveLength(left);
    for (const parent of asked) {
      await world.say(id, owner, 'And like so', parent);
    }
    await expect(world.rowsFor(stranger)).resolves.toHaveLength(1);
    await expect(world.rowsFor(follower)).resolves.toHaveLength(1 + left);
  });
});

it('still comes before an admin, and is taken down as any other', async () => {
  const world = await climbVideoFeedWorld();
  const tickUuid = await climbVideoLogs(world).addLog(world.on);
  const id = await world.addVideo({ tickUuid });
  await world.reportByAnybody(id, 'ABUSE');
  await climbVideoLogs(world).setAudience(tickUuid, 'only_me');
  await expect(world.inQueue(id)).resolves.toMatchObject({ video: { id, logUuid: null } });
  await expect(world.playback(id, world.admin as ConnectionContext)).rejects.toMatchObject(
    refusedWith('CLIMB_VIDEO_UNAVAILABLE'),
  );
  await world.decide(id, 'TAKE_DOWN', 'ABUSE');
  await expect(world.row(id)).resolves.toMatchObject({ takenDownAt: expect.any(Date) });
});

describe('the log that a video says it is on', () => {
  it('is there for whoever may read that log, and names its climber', async () => {
    const world = await climbVideoWorld();
    switchVideosOn();
    const { addLog, setAudience } = climbVideoLogs(world);
    const onWall = await world.addClimb(world.onWall);
    const tickUuid = await addLog(onWall);
    const id = await world.addVideo(onWall, { tickUuid });
    const seenBy = async (person: keyof typeof world.people) =>
      (await climbVideoQueries.climbVideo(null, { id }, viewer(world.people[person])))?.logUuid;
    await expect(seenBy('member')).resolves.toBe(tickUuid);
    await setAudience(tickUuid, 'followers');
    await expect(seenBy('member')).resolves.toBeUndefined();
    await expect(seenBy('insider')).resolves.toBe(tickUuid);
    await db.insert(schema.userProfiles).values({ userId: world.people.owner, anonymousOnForeignBoards: true });
    // They may watch it, and don't learn whose log that is on this wall.
    await expect(seenBy('insider')).resolves.toBeNull();
    await world.letOnWall([world.people.owner]);
    await expect(seenBy('owner')).resolves.toBe(tickUuid);
  });

  it('is no log of somebody else, also for the climber', async () => {
    const world = await climbVideoWorld();
    switchVideosOn();
    const on = await world.addClimb();
    const tickUuid = await climbVideoLogs(world).addLog(on, { userId: world.people.setter });
    const id = await world.addVideo(on, { tickUuid });
    const seen = await climbVideoQueries.climbVideo(null, { id }, viewer(world.people.owner));
    expect(seen).toMatchObject({ id, logUuid: null });
  });
});
