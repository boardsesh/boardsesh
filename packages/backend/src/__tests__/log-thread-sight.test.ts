import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { socialVoteMutations } from '../graphql/resolvers/social/votes';
import { onVideo } from '../services/hosted-beta/log-thread';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { viewer } from './helpers/climb-video-world';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';
import { keepVoteCounts } from './helpers/video-likes';

// Who finds what in the one conversation of a log and its videos, asked at both ends.

const { hostedBetaVideos: videos, userBlocks, userProfiles } = schema;
let world: LogThreadWorld;
let dropTrigger: () => Promise<unknown>;

beforeAll(async () => {
  dropTrigger = await keepVoteCounts();
});
afterAll(() => dropTrigger());

/** A like and a comment at each end, from two people. */
async function talk() {
  await world.giveLike(world.log, 'member');
  await world.giveLike(world.video, 'setter');
  await world.giveComment(world.log, 'member', 'on the log');
  await world.giveComment(world.video, 'setter', 'on the video');
}
const both = ['on the log', 'on the video'];

beforeEach(async () => {
  world = await logThreadWorld();
  await talk();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Name = Parameters<LogThreadWorld['as']>[0];
async function expectBothEnds(name: Name, numbers: [number, boolean, number], bodies: string[]) {
  await expect(world.numbers(name)).resolves.toEqual(world.same(...numbers));
  await expect(world.read(world.log, name)).resolves.toEqual(bodies);
  await expect(world.read(world.video, name)).resolves.toEqual(bodies);
}
/** The same as for a log and a video that never were. */
async function expectNothing(name: Name) {
  await expect(world.numbers(name)).resolves.toEqual(world.nothing);
  await expect(world.read(world.log, name)).resolves.toEqual([]);
  await expect(world.read(world.video, name)).resolves.toEqual([]);
  if (name !== 'signedOut') {
    for (const place of [world.log, world.video]) {
      await expect(world.like(place, name)).rejects.toThrow('Content not available');
      await expect(world.comment(place, name, 'Hello')).rejects.toThrow();
    }
  }
}

/** The log and what was said on it, without the video and what was said there. */
async function onLogOnly(name: Name) {
  await expect(world.read(world.log, name)).resolves.toEqual(['on the log']);
  await expect(world.read(world.video, name)).resolves.toEqual([]);
  const { logSummary, videoSummary, extras } = await world.numbers(name);
  expect({ logSummary, videoSummary, extras }).toEqual({
    logSummary: [1, false],
    videoSummary: [0, false],
    extras: [1, false, 1],
  });
}

it('is the same conversation at both ends, for everybody who is signed in', async () => {
  for (const name of ['stranger', 'owner'] as const) {
    await expectBothEnds(name, [2, false, 2], both);
  }
  // Signed out nobody watches, so the video and what was said on it stay out of the log.
  await onLogOnly('signedOut');
  await expectBothEnds('member', [2, true, 2], both);
  await expectBothEnds('setter', [2, true, 2], both);
});

describe('a log that is not for everybody', () => {
  const setPrivate = () => db.insert(userProfiles).values({ userId: world.people.owner, isPrivate: true });
  it.each<[string, () => Promise<unknown>, Name[]]>([
    ['for its climber alone', () => world.setAudience(world.tickUuid, 'only_me'), []],
    ['for followers', () => world.setAudience(world.tickUuid, 'followers'), ['follower', 'insider']],
    ['of a private account', setPrivate, ['follower', 'insider']],
  ])('%s shows nothing at either end to anybody else, from the moment it closes', async (_name, close, inside) => {
    await expectBothEnds('stranger', [2, false, 2], both);
    await close();
    for (const name of ['stranger', 'signedOut', 'pending', 'member', 'setter', 'follower'] as const) {
      if (inside.includes(name)) {
        continue;
      }
      // Also for the two who wrote in it before.
      await expectNothing(name);
    }
    for (const name of [...inside, 'owner'] as const) {
      await expectBothEnds(name, [2, false, 2], both);
    }
  });

  it('answers a vote no differently than for a log that never was', async () => {
    await world.setAudience(world.tickUuid, 'only_me');
    const [closed, unknown] = await Promise.allSettled(
      [world.tickUuid, 'no-such-log'].map((entityId) =>
        socialVoteMutations.vote(null, { input: { entityType: 'tick', entityId, value: 1 } }, world.as('stranger')),
      ),
    );
    expect(closed).toEqual(unknown);
    // The like they gave before can't be asked about or taken back either.
    await expect(world.like(world.video, 'setter')).rejects.toThrow('Content not available');
    await expect(world.likesAt(world.video)).resolves.toEqual([world.people.setter]);
  });
});

it('keeps the two apart for others where the climber goes unnamed', async () => {
  const onWall = await world.addClimb(world.onWall);
  await world.letOnWall([world.people.owner]);
  const tickUuid = await world.addLog(onWall);
  const videoId = await world.addVideo({ tickUuid }, onWall);
  const [log, video] = [{ ...world.log, entityId: tickUuid }, onVideo(videoId)];
  await world.giveLike(log, 'member');
  await world.giveLike(video, 'setter');
  await world.giveComment(log, 'member', 'well climbed, whoever you are');
  await world.giveComment(video, 'setter', 'nice one, Olivia');
  const extras = async (name: Name) =>
    (await world.logExtras([tickUuid], name)).map((row) => [
      row.likeCount,
      row.commentCount,
      row.videoCount,
      row.videos.map(({ id }) => id),
    ]);
  await expect(extras('insider')).resolves.toEqual([[2, 2, 1, [videoId]]]);

  await db.insert(userProfiles).values({ userId: world.people.owner, anonymousOnForeignBoards: true });
  // A comment on the video can hold the name that the log leaves out.
  await expect(extras('insider')).resolves.toEqual([[1, 1, 0, []]]);
  await expect(world.read(log, 'insider')).resolves.toEqual(['well climbed, whoever you are']);
  await expect(world.read(video, 'insider')).resolves.toEqual(['nice one, Olivia']);
  // Nor does a reply cross over, or a like from the other end go.
  const [there] = await db.select().from(schema.comments).where(eq(schema.comments.entityId, videoId));
  await expect(world.comment(log, 'insider', 'Hi', there.uuid)).rejects.toThrow('Parent comment');
  await world.like(log, 'insider');
  await world.like(video, 'insider');
  await expect(world.likesAt(log)).resolves.toContain(world.people.insider);
  await expect(world.likesAt(video)).resolves.toContain(world.people.insider);
  // To the climber themselves it is one.
  await expect(extras('owner')).resolves.toEqual([[3, 2, 1, [videoId]]]);
  await expect(world.read(log, 'owner')).resolves.toHaveLength(2);
});

describe('a video that somebody can’t watch', () => {
  it('takes its part along while it is hidden, for its climber too, and brings it back', async () => {
    await db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, world.videoId));
    for (const name of ['stranger', 'signedOut', 'owner'] as const) {
      await onLogOnly(name);
    }
    // Who liked the video before can like the log now. It is still one like when it is back.
    await expect(world.like(world.log, 'setter')).resolves.toMatchObject({ upvotes: 2, userVote: 1 });
    await db.update(videos).set({ hiddenAt: null, hiddenReason: null }).where(eq(videos.id, world.videoId));
    await expectBothEnds('stranger', [2, false, 2], both);
    await expect(world.like(world.log, 'setter')).resolves.toMatchObject({ upvotes: 1, userVote: 0 });
    await expect(world.likesAt(world.log)).resolves.toEqual([world.people.member]);
    await expect(world.likesAt(world.video)).resolves.toEqual([]);
  });

  it('is gone with its part for whoever reported it, and for nobody else', async () => {
    await world.report(world.videoId, 'NOT_THE_CLIMB', viewer(world.people.stranger));
    await onLogOnly('stranger');
    await expectBothEnds('follower', [2, false, 2], both);
  });

  it('is gone for everybody while watching is off, and the log goes on as before', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching=false');
    for (const name of ['stranger', 'signedOut', 'owner'] as const) {
      await onLogOnly(name);
    }
    await expect(world.like(world.log, 'stranger')).resolves.toMatchObject({ upvotes: 2 });
    await expect(world.comment(world.log, 'stranger', 'still open')).resolves.toMatchObject({ body: 'still open' });
  });

  it.each(['UPLOADING', 'PROCESSING', 'FAILED'] as const)('has no part in it while it is %s', async (status) => {
    await db
      .update(videos)
      .set({ status, generation: null, width: null, height: null })
      .where(eq(videos.id, world.videoId));
    await onLogOnly('stranger');
  });
});

describe('blocks and reports about comments', () => {
  it.each(['owner', 'stranger'] as const)('closes both ends when the %s blocks the other', async (blocker) => {
    const { owner, stranger } = world.people;
    await db
      .insert(userBlocks)
      .values({ blockerId: world.people[blocker], blockedId: blocker === 'owner' ? stranger : owner });
    await expectNothing('stranger');
  });

  it.each(['member', 'setter'] as const)(
    'leaves out what the %s wrote, wherever that is, across a block',
    async (w) => {
      const [log, video] = [world.log, world.video];
      await db.insert(userBlocks).values({ blockerId: world.people[w], blockedId: world.people.stranger });
      const left = both.filter((body) => body !== (w === 'member' ? 'on the log' : 'on the video'));
      await expect(world.read(log, 'stranger')).resolves.toEqual(left);
      await expect(world.read(video, 'stranger')).resolves.toEqual(left);
      // Likes count everybody, like everywhere. The number of comments is what they find.
      await expect(world.numbers('stranger')).resolves.toEqual(world.same(2, false, 1));
    },
  );

  it('leaves out a comment that they reported, at both ends and in both numbers', async () => {
    const [comment] = await db
      .select()
      .from(schema.comments)
      .where(and(eq(schema.comments.entityId, world.videoId), eq(schema.comments.body, 'on the video')));
    await db.insert(schema.commentReports).values({
      commentUuid: comment.uuid,
      authorId: comment.userId,
      entityType: comment.entityType,
      entityId: comment.entityId,
      reporterId: world.people.stranger,
      reason: 'ABUSE',
      seenBody: comment.body,
    });
    await expectBothEnds('stranger', [2, false, 1], ['on the log']);
    await expectBothEnds('follower', [2, false, 2], both);
  });
});

it('keeps a log to itself that this viewer can’t read, whatever they can watch', async () => {
  // Can't happen by itself, because a video is as closed as its log. But then it is this that keeps it in.
  const onWall = await world.addLog(await world.addClimb(world.onWall));
  await db.update(videos).set({ tickUuid: onWall }).where(eq(videos.id, world.videoId));
  const log = { ...world.log, entityId: onWall };
  await world.giveLike(log, 'member');
  await world.giveComment(log, 'member', 'on the wall');
  await expect(world.canWatch(world.videoId, viewer(world.people.stranger))).resolves.toBe(true);
  await expect(world.read(world.video, 'stranger')).resolves.toEqual(['on the video']);
  await expect(world.numbers('stranger')).resolves.toMatchObject({ videoSummary: [1, false], video: [1, false, 1] });
  await expect(world.read(world.video, 'signedOut')).resolves.toEqual([]);
  await expect(world.read(world.video, 'insider')).resolves.toEqual(['on the video', 'on the wall']);
});

it('joins nothing to a log of somebody else that the video names', async () => {
  const theirs = await climbVideoLogs(world).addLog(world.on, { userId: world.people.setter });
  await db.update(videos).set({ tickUuid: theirs }).where(eq(videos.id, world.videoId));
  const log = { ...world.log, entityId: theirs };
  await world.giveComment(log, 'member', 'for the setter');
  await expect(world.read(log, 'stranger')).resolves.toEqual(['for the setter']);
  await expect(world.read(world.video, 'owner')).resolves.toEqual(['on the video']);
  await expect(world.read(world.video, 'stranger')).resolves.toEqual([]);
  await expect(world.logExtras([theirs], 'setter')).resolves.toMatchObject([{ videoCount: 0, videos: [] }]);
});

it('gives the admins’ queue the numbers of the whole conversation, also for a hidden video', async () => {
  const [second, hidden, alone] = [
    await world.addVideo({ tickUuid: world.tickUuid }),
    await world.addVideo({ tickUuid: world.tickUuid, hiddenAt: new Date(), hiddenReason: 'ABUSE' }),
    await world.addVideo(),
  ];
  await world.giveLike(onVideo(second), 'follower');
  await world.giveLike(onVideo(second), 'member');
  await world.giveLike(onVideo(hidden), 'pending');
  const [ofMember] = await db.select().from(schema.comments).where(eq(schema.comments.entityId, world.tickUuid));
  await db.insert(schema.contentPrivacy).values({
    entityType: 'comment',
    entityId: ofMember.uuid,
    ownerId: world.people.member,
    audience: 'only_me',
  });
  await world.setAudience(world.tickUuid, 'only_me');
  const queue = async () =>
    Object.fromEntries(
      (await world.queue()).items.map(({ video }) => [video.id, [video.likeCount, video.commentCount]]),
    );
  await db.update(videos).set({ reviewSince: new Date() }).where(eq(videos.id, world.videoId));
  const [select, execute] = [vi.spyOn(db, 'select'), vi.spyOn(db, 'execute')];
  const asked = () => select.mock.calls.length + execute.mock.calls.length;
  await expect(queue()).resolves.toEqual({ [world.videoId]: [3, 2] });
  const forOne = asked();
  await db.update(videos).set({ reviewSince: new Date() });
  select.mockClear();
  execute.mockClear();
  await expect(queue()).resolves.toEqual({
    [world.videoId]: [3, 2],
    [second]: [3, 2],
    [hidden]: [4, 2],
    [alone]: [0, 0],
  });
  expect(asked()).toBe(forOne);
});

it('asks the same number of queries for one log and for many', async () => {
  const uuids = [world.tickUuid];
  const calls = async (name: Name) => {
    const [select, execute] = [vi.spyOn(db, 'select'), vi.spyOn(db, 'execute')];
    await world.logExtras(uuids, name);
    const total = select.mock.calls.length + execute.mock.calls.length;
    vi.restoreAllMocks();
    return total;
  };
  const forOne = [await calls('owner'), await calls('stranger')];
  for (let extra = 0; extra < 20; extra += 1) {
    const tickUuid = await world.addLog(world.on);
    await world.addVideo({ tickUuid });
    await world.addVideo({ tickUuid });
    uuids.push(tickUuid);
  }
  await expect(world.logExtras(uuids, 'stranger')).resolves.toHaveLength(21);
  expect([await calls('owner'), await calls('stranger')]).toEqual(forOne);
  const [forOwner, forStranger] = forOne;
  // One more for the owner: which other logs a delete would take along.
  expect(forOwner).toBeLessThanOrEqual(15);
  expect(forStranger).toBeLessThanOrEqual(14);
});
