import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { listVideos } from '../graphql/resolvers/climb-videos/list';
import { climbVideoWorld, letWatch, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

const videos = schema.hostedBetaVideos;
type Target = { boardName: string; climbUuid: string };
type Person = keyof ClimbVideoWorld['people'] | 'signedOut';
/** `listed` is only for the climber's own: it is there to delete, with nothing to watch. */
type Sight = 'watch' | 'listed' | 'nothing';
let world: ClimbVideoWorld;

const setPrivate = (isPrivate: boolean) =>
  db
    .insert(schema.userProfiles)
    .values({ userId: world.people.owner, isPrivate })
    .onConflictDoUpdate({ target: schema.userProfiles.userId, set: { isPrivate } });
const setAudience = (entityId: string, audience: 'followers' | 'only_me') =>
  db.insert(schema.contentPrivacy).values({ entityType: 'beta', entityId, ownerId: world.people.owner, audience });

function sightOf(list: ClimbVideo[], id: string): Sight {
  const video = list.find((candidate) => candidate.id === id);
  if (!video) {
    return 'nothing';
  }
  return video.posterUrl ? 'watch' : 'listed';
}

const everything = { limit: 100 };
/** What one person sees of a video: on the climb, on the climber's profile, and with its id in hand. */
async function look(person: Person, id: string, { boardName, climbUuid }: Target, userId: string = world.people.owner) {
  if (person === 'signedOut') {
    // Nobody signed out gets past the switches yet, so ask the rule itself.
    const onClimb = and(eq(videos.boardName, boardName), eq(videos.climbUuid, climbUuid));
    const [playable] = await db
      .select({ id: videos.id })
      .from(videos)
      .where(and(eq(videos.id, id), climbVideoWatchableCondition(null)));
    return {
      climb: sightOf(await listVideos(null, onClimb, everything), id),
      profile: sightOf(await listVideos(null, eq(videos.userId, userId), everything), id),
      link: playable ? 'watch' : 'nothing',
    };
  }
  const ctx = viewer(world.people[person]);
  const link = await climbVideoQueries.climbVideoPlayback(null, { id }, ctx).then(
    ({ hlsUrl }) => (hlsUrl.includes(id) ? 'watch' : 'wrong video'),
    (error: unknown) => {
      expect(error).toMatchObject({ message: 'Video unavailable', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } });
      return 'nothing';
    },
  );
  return {
    climb: sightOf(await climbVideoQueries.climbVideos(null, { boardName, climbUuid }, ctx), id),
    profile: sightOf(await climbVideoQueries.userVideos(null, { userId }, ctx), id),
    link,
  };
}

const everybody: Person[] = ['signedOut', 'stranger', 'pending', 'follower', 'member', 'insider', 'setter', 'owner'];
async function expectSight(id: string, on: Target, expected: Partial<Record<Person, Sight>>) {
  const seen: Partial<Record<Person, unknown>> = {};
  const wanted: Partial<Record<Person, unknown>> = {};
  for (const person of everybody) {
    const sight = expected[person] ?? 'nothing';
    seen[person] = await look(person, id, on);
    wanted[person] = { climb: sight, profile: sight, link: sight === 'watch' ? 'watch' : 'nothing' };
  }
  expect(seen).toEqual(wanted);
}
const watchedBy = (...people: Person[]): Partial<Record<Person, Sight>> =>
  Object.fromEntries(people.map((person) => [person, 'watch']));
const onlyListed = { owner: 'listed' } as const;

beforeEach(async () => {
  await db.delete(videos);
  world = await climbVideoWorld();
  letWatch(Object.values(world.people));
});

afterEach(() => vi.unstubAllEnvs());

type Case = {
  video?: Partial<typeof videos.$inferInsert>;
  climb?: Partial<typeof schema.boardClimbs.$inferInsert>;
  onWall?: boolean;
  isPrivate?: boolean;
  audience?: 'followers' | 'only_me';
  /** The climber was let on the wall. */
  isMember?: boolean;
  reportedBy?: keyof ClimbVideoWorld['people'];
  expected: Partial<Record<Person, Sight>>;
};
const unfinished = { generation: null, width: null, height: null, durationMs: null, hasAudio: null };

describe('who sees a climb video', () => {
  it.each<[string, Case]>([
    ['a normal account', { expected: watchedBy(...everybody) }],
    ['a private account', { isPrivate: true, expected: watchedBy('follower', 'insider', 'owner') }],
    ['a video for followers', { audience: 'followers', expected: watchedBy('follower', 'insider', 'owner') }],
    ['a video for its climber alone', { audience: 'only_me', expected: watchedBy('owner') }],
    ['a private wall', { onWall: true, isMember: true, expected: watchedBy('member', 'insider', 'setter', 'owner') }],
    [
      'a private wall that the climber can no longer see',
      { onWall: true, expected: { ...watchedBy('member', 'insider', 'setter'), ...onlyListed } },
    ],
    [
      'a private account on a private wall',
      { onWall: true, isMember: true, isPrivate: true, expected: watchedBy('insider', 'owner') },
    ],
    [
      'a draft shared on a private wall',
      {
        onWall: true,
        climb: { isDraft: true },
        isMember: true,
        expected: watchedBy('member', 'insider', 'setter', 'owner'),
      },
    ],
    ['an unlisted climb', { climb: { isListed: false }, expected: watchedBy('owner') }],
    ['a hidden climb', { climb: { isHidden: true }, expected: watchedBy('owner') }],
    ['a draft', { climb: { isDraft: true }, expected: watchedBy('owner') }],
    [
      'a climb on a board that is not released',
      { climb: { boardType: 'quantum', layoutId: 999_999 }, expected: watchedBy('owner') },
    ],
    ['a video that is hidden while we check', { video: { hiddenAt: new Date() }, expected: watchedBy('owner') }],
    [
      'a video that is taken down',
      { video: { hiddenAt: new Date(), takenDownAt: new Date() }, expected: watchedBy('owner') },
    ],
    [
      'a video that one climber reported',
      {
        reportedBy: 'follower',
        expected: watchedBy('signedOut', 'stranger', 'pending', 'member', 'insider', 'setter', 'owner'),
      },
    ],
    ['an unfinished video', { video: { ...unfinished, status: 'PROCESSING' }, expected: onlyListed }],
    ['a video that is not done, with files', { video: { status: 'PROCESSING' }, expected: onlyListed }],
    ['a failed video', { video: { ...unfinished, status: 'FAILED', failureReason: 'NO_VIDEO' }, expected: onlyListed }],
    // The sweep gave up on it while the encoder still made files.
    ['a failed video with files', { video: { status: 'FAILED', failureReason: 'EXPIRED' }, expected: onlyListed }],
    ['a ready video with a failure', { video: { failureReason: 'EXPIRED' }, expected: onlyListed }],
    ['a ready video without its files', { video: { generation: null }, expected: onlyListed }],
    ['a ready video of unknown size', { video: { width: null, height: null }, expected: onlyListed }],
    ['a video whose climb is on another board', { video: { boardName: 'tension' }, expected: onlyListed }],
    ['a clip from the pilot', { video: { postedAt: null }, expected: {} }],
  ])('%s', async (_name, { video, climb, onWall, isPrivate, audience, isMember, reportedBy, expected }) => {
    const on = await world.addClimb({ ...(onWall && world.onWall), ...climb });
    on.boardName = video?.boardName ?? on.boardName;
    const id = await world.addVideo(on, video);
    if (isPrivate) {
      await setPrivate(true);
    }
    if (audience) {
      await setAudience(id, audience);
    }
    if (isMember) {
      await world.letOnWall([world.people.owner]);
    }
    if (reportedBy) {
      const reporterId = world.people[reportedBy];
      await db.insert(schema.climbVideoReports).values({ videoId: id, reporterId, reason: 'NOT_THE_CLIMB' });
    }
    await expectSight(id, on, expected);
  });

  it('is nobody once the account is gone, also with the id or the old profile', async () => {
    const on = await world.addClimb();
    const id = await world.addVideo(on);
    await expectSight(id, on, watchedBy(...everybody));
    await db.delete(schema.users).where(eq(schema.users.id, world.people.owner));
    const [row] = await db.select().from(videos).where(eq(videos.id, id));
    expect(row).toMatchObject({ userId: null, status: 'READY' });
    await expectSight(id, on, {});
    // Nor for an account that never was, or one that asks for nobody's videos.
    await expect(look('stranger', id, on, '')).resolves.toEqual({
      climb: 'nothing',
      profile: 'nothing',
      link: 'nothing',
    });
  });
});

describe('a block', () => {
  const block = (blocker: keyof ClimbVideoWorld['people'], blocked: keyof ClimbVideoWorld['people']) =>
    db.insert(schema.userBlocks).values({ blockerId: world.people[blocker], blockedId: world.people[blocked] });

  it.each<[string, { onWall: boolean; before: Person[] }]>([
    ['a climb', { onWall: false, before: everybody }],
    ['a private wall that both are on', { onWall: true, before: ['member', 'insider', 'setter', 'owner'] }],
  ])(
    'hides a video on %s from the other of the two, whoever blocked, and gives it back',
    async (_name, { onWall, before }) => {
      const on = await world.addClimb(onWall ? world.onWall : {});
      const id = await world.addVideo(on);
      await world.letOnWall([world.people.owner]);
      await expectSight(id, on, watchedBy(...before));
      const without = (person: Person) => watchedBy(...before.filter((other) => other !== person));

      await block('owner', 'insider');
      await expectSight(id, on, without('insider'));
      await db.delete(schema.userBlocks);
      await expectSight(id, on, watchedBy(...before));

      await block('member', 'owner');
      await expectSight(id, on, without('member'));
      await db.delete(schema.userBlocks);
      await expectSight(id, on, watchedBy(...before));
    },
  );
});

describe('what changes after posting', () => {
  it('follows the climb, the wall, the account and the follower at once', async () => {
    const { people, wall } = world;
    const { boardClimbs, userFollows, resourceGrants, resourcePrivacy } = schema;
    const on = await world.addClimb();
    const id = await world.addVideo(on);
    const climb = eq(boardClimbs.uuid, on.climbUuid);
    await db.update(boardClimbs).set({ isListed: false }).where(climb);
    await expectSight(id, on, watchedBy('owner'));
    await db.update(boardClimbs).set({ isListed: true }).where(climb);
    await expectSight(id, on, watchedBy(...everybody));

    await setPrivate(true);
    await expectSight(id, on, watchedBy('follower', 'insider', 'owner'));
    await db.delete(userFollows).where(eq(userFollows.followerId, people.follower));
    await expectSight(id, on, watchedBy('insider', 'owner'));
    await setPrivate(false);

    await db.update(resourcePrivacy).set({ audience: 'public' }).where(eq(resourcePrivacy.resourceId, wall));
    const onWall = await world.addClimb(world.onWall);
    const wallVideo = await world.addVideo(onWall);
    await expectSight(wallVideo, onWall, watchedBy(...everybody));
    await db.update(resourcePrivacy).set({ audience: 'invite_only' }).where(eq(resourcePrivacy.resourceId, wall));
    await expectSight(wallVideo, onWall, { ...watchedBy('member', 'insider', 'setter'), ...onlyListed });
    await db.update(resourceGrants).set({ status: 'revoked' }).where(eq(resourceGrants.userId, people.member));
    await expectSight(wallVideo, onWall, { ...watchedBy('insider', 'setter'), ...onlyListed });
  });
});
