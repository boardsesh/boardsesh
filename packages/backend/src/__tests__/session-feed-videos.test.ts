import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';

import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext, SessionFeedItem } from '@boardsesh/shared-schema';
import { GET_CREW_FEED, GET_SESSION_GROUPED_FEED } from '@boardsesh/graphql/operations/activity-feed';
import { CLIMB_VIDEO_FIELDS } from '@boardsesh/graphql/operations/climb-videos';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { crewFeedQueries } from '../graphql/resolvers/social/crew-feed';
import { sessionFeedQueries } from '../graphql/resolvers/social/session-feed';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { climbVideoWorld, signedOut, switchVideosOn, viewer } from './helpers/climb-video-world';

// The schema was built with the CJS copy of `graphql`, so `execute` comes from the same one.
const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Context = ReturnType<typeof viewer> | ReturnType<typeof signedOut>;
type Video = Partial<typeof schema.hostedBetaVideos.$inferInsert>;
type Log = Partial<typeof schema.boardseshTicks.$inferInsert>;

const DAY = '2026-03-02';

/** `climbVideoWorld` with a gym board of `setter`, sessions on it, and videos on the logs in them. */
async function sessionWorld() {
  switchVideosOn();
  const world = await climbVideoWorld();
  const logs = climbVideoLogs(world);
  const { owner, setter } = world.people;
  const boardUuid = randomUUID();
  const [{ boardId }] = await db
    .insert(schema.userBoards)
    .values({
      uuid: boardUuid,
      slug: boardUuid,
      ownerId: setter,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      name: 'Gym board',
    })
    .returning({ boardId: schema.userBoards.id });
  const on = await world.addClimb();

  async function addSession(createdByUserId = owner) {
    const id = randomUUID();
    const boardPath = 'kilter/1/10/1,20/40';
    await db.insert(schema.boardSessions).values({ id, boardPath, createdByUserId, name: 'Evening', boardId });
    return id;
  }

  /** A log with a video on it. Without a session it goes on the climber's daily card. */
  async function addClip(sessionId: string | null, video: Video = {}, log: Log = {}, where = on) {
    const userId = video.userId ?? owner;
    const climbedAt = `${DAY} 10:00:00`;
    const tickUuid = await logs.addLog(where, { userId, sessionId, boardId, climbedAt, ...log });
    return { tickUuid, id: await world.addVideo(where, { userId, tickUuid, ...video }) };
  }

  async function cards(input: Record<string, unknown>, ctx: Context): Promise<SessionFeedItem[]> {
    const asked = { limit: 50, includeDailyHighlights: true, ...input };
    return (await sessionFeedQueries.sessionGroupedFeed(null, { input: asked }, ctx as ConnectionContext)).sessions;
  }
  /** What the card says about its videos, in the feed of the climber or the one of `input`. */
  async function onCard(cardId: string, ctx: Context, input: Record<string, unknown> = { userId: owner }) {
    const card = (await cards(input, ctx)).find(({ sessionId }) => sessionId === cardId);
    return card && { ids: (card.videos ?? []).map(({ id }) => id), count: card.videoCount };
  }
  const daily = (userId = owner, day = DAY) => `daily:${userId}:${day}`;

  return { ...world, ...logs, boardUuid, on, addSession, addClip, cards, onCard, daily };
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const nothing = { ids: [], count: 0 };

describe('the videos on a session card', () => {
  it('are the three newest, with how many there are', async () => {
    const world = await sessionWorld();
    const { stranger } = world.people;
    const [none, one, five] = [await world.addSession(), await world.addSession(), await world.addSession()];
    await world.addLog(world.on, { sessionId: none });
    const single = await world.addClip(one);
    const clips = [];
    for (const minutes of [3, 1, 5, 2, 4]) {
      clips.push((await world.addClip(five, { postedAt: minutesAgo(minutes) })).id);
    }
    await expect(world.onCard(none, viewer(stranger))).resolves.toEqual(nothing);
    await expect(world.onCard(one, viewer(stranger))).resolves.toEqual({ ids: [single.id], count: 1 });
    const newest = { ids: [clips[1], clips[3], clips[0]], count: 5 };
    await expect(world.onCard(five, viewer(stranger))).resolves.toEqual(newest);
    await expect(world.onCard(five, signedOut(), {})).resolves.toEqual(newest);
  });

  it('count for the whole session, and for one climber where the feed is theirs', async () => {
    const world = await sessionWorld();
    const { owner, setter, follower } = world.people;
    const session = await world.addSession();
    const theirs = await world.addClip(session, { postedAt: minutesAgo(1) });
    const mates = await world.addClip(session, { userId: setter, postedAt: minutesAgo(2) });
    const both = { ids: [theirs.id, mates.id], count: 2 };
    await expect(world.onCard(session, viewer(follower), { followingOnly: true })).resolves.toEqual(both);
    await expect(world.onCard(session, viewer(follower), { userId: owner })).resolves.toEqual({
      ids: [theirs.id],
      count: 1,
    });
  });

  it('come with everything a video says, in the crew feed too', async () => {
    const world = await sessionWorld();
    const session = await world.addSession();
    const { id, tickUuid } = await world.addClip(session);
    const ctx = viewer(world.people.follower) as ConnectionContext;
    const { items } = await crewFeedQueries.crewFeed(null, { input: { limit: 20 } }, ctx);
    const [card] = items.flatMap((item) => (item.__typename === 'CrewSessionItem' ? [item.session] : []));
    expect(card).toMatchObject({
      sessionId: session,
      videoCount: 1,
      videos: [
        {
          id,
          logUuid: tickUuid,
          climber: { id: world.people.owner },
          posterUrl: expect.stringMatching(/^https:\/\/video\.example\/play\/.*\/poster-small\.jpg$/),
          largePosterUrl: expect.stringMatching(/^https:\/\/video\.example\/play\/.*\/poster\.jpg$/),
        },
      ],
    });
  });

  it('leave out a video on no log, or on a log of somebody else', async () => {
    const world = await sessionWorld();
    const session = await world.addSession();
    const tickUuid = await world.addLog(world.on, { userId: world.people.setter, sessionId: session });
    await world.addLog(world.on, { sessionId: session });
    await world.addVideo(world.on);
    await world.addVideo(world.on, { tickUuid });
    for (const person of ['stranger', 'owner'] as const) {
      await expect(world.onCard(session, viewer(world.people[person]))).resolves.toEqual(nothing);
    }
  });
});

describe('a daily card', () => {
  it('has the videos of its own day and climber', async () => {
    const world = await sessionWorld();
    const { owner, setter, stranger } = world.people;
    const { id } = await world.addClip(null, {}, { climbedAt: `${DAY} 23:59:59.5` });
    await world.addClip(null, {}, { climbedAt: '2026-03-03 00:00:00' });
    await world.addClip(null, { userId: setter });
    // In a session that they can open, so on that card.
    await world.addClip(await world.addSession());
    await expect(world.onCard(world.daily(owner), viewer(stranger))).resolves.toEqual({ ids: [id], count: 1 });
    await expect(world.onCard(world.daily(owner, '2026-03-03'), viewer(stranger))).resolves.toMatchObject({ count: 1 });
  });

  it('leaves out one on a log that is closed to them', async () => {
    const world = await sessionWorld();
    const { stranger, follower } = world.people;
    await world.addLog(world.on, { climbedAt: `${DAY} 09:00:00` });
    const { id, tickUuid } = await world.addClip(null);
    await world.setAudience(tickUuid, 'followers');
    await expect(world.onCard(world.daily(), viewer(stranger))).resolves.toEqual(nothing);
    await expect(world.onCard(world.daily(), viewer(follower))).resolves.toEqual({ ids: [id], count: 1 });
  });
});

describe('who sees a video on a card', () => {
  it('is up to its log', async () => {
    const world = await sessionWorld();
    const { stranger, follower, owner } = world.people;
    const session = await world.addSession();
    const open = await world.addClip(session, { postedAt: minutesAgo(3) });
    const followers = await world.addClip(session, { postedAt: minutesAgo(2) });
    const own = await world.addClip(session, { postedAt: minutesAgo(1) });
    await world.setAudience(followers.tickUuid, 'followers');
    await world.setAudience(own.tickUuid, 'only_me');
    await expect(world.onCard(session, viewer(stranger))).resolves.toEqual({ ids: [open.id], count: 1 });
    await expect(world.onCard(session, viewer(follower))).resolves.toEqual({ ids: [followers.id, open.id], count: 2 });
    await expect(world.onCard(session, viewer(owner))).resolves.toMatchObject({ count: 3 });
  });

  it('is not who reported it, and nobody once it is taken down or its climb is hidden', async () => {
    const world = await sessionWorld();
    const { stranger, follower } = world.people;
    const session = await world.addSession();
    const reported = await world.addClip(session);
    await world.addClip(session, { hiddenAt: new Date(), takenDownAt: new Date() });
    const hidden = await world.addClimb({ isHidden: true });
    await world.addClip(session, {}, {}, hidden);
    await world.addClip(session, { status: 'PROCESSING' });
    await db
      .insert(schema.climbVideoReports)
      .values({ videoId: reported.id, reporterId: stranger, reason: 'OTHER', note: 'Look' });
    await expect(world.onCard(session, viewer(stranger))).resolves.toEqual(nothing);
    await expect(world.onCard(session, viewer(follower))).resolves.toEqual({ ids: [reported.id], count: 1 });
  });

  it('is nobody in a block with its climber', async () => {
    const world = await sessionWorld();
    const { owner, setter, stranger, follower } = world.people;
    const session = await world.addSession(setter);
    const blocked = await world.addClip(session, { postedAt: minutesAgo(1) });
    const other = await world.addClip(session, { userId: setter, postedAt: minutesAgo(2) });
    await db.insert(schema.userBlocks).values({ blockerId: stranger, blockedId: owner });
    const board = { boardUuid: world.boardUuid };
    await expect(world.onCard(session, viewer(stranger), board)).resolves.toEqual({ ids: [other.id], count: 1 });
    await expect(world.onCard(session, viewer(follower), board)).resolves.toEqual({
      ids: [blocked.id, other.id],
      count: 2,
    });
  });

  it('is nobody while they cannot watch videos', async () => {
    const world = await sessionWorld();
    const session = await world.addSession();
    await world.addClip(session);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '!climb-video-watching');
    const select = vi.spyOn(db, 'select');
    await expect(world.onCard(session, viewer(world.people.stranger))).resolves.toEqual(nothing);
    expect(select.mock.calls.filter(([fields]) => fields && 'climberTotal' in fields)).toHaveLength(0);
  });
});

it('says nothing about a climber who goes unnamed on the card', async () => {
  const world = await sessionWorld();
  const { owner, setter, stranger, member } = world.people;
  const session = await world.addSession();
  for (const minutes of [1, 2, 3, 4]) {
    await world.addClip(session, { postedAt: minutesAgo(minutes) });
  }
  const named = await world.addClip(session, { userId: setter, postedAt: minutesAgo(9) });
  await world.addClip(null);
  await db.insert(schema.userProfiles).values({ userId: owner, anonymousOnForeignBoards: true });
  const board = { boardUuid: world.boardUuid };

  // The climber with a name keeps their place, however new the others are.
  await expect(world.onCard(session, viewer(stranger), board)).resolves.toEqual({ ids: [named.id], count: 1 });
  const dailyCards = async (userId: string) =>
    (await world.cards(board, viewer(userId))).filter(({ sessionType }) => sessionType === 'daily_highlight');
  await expect(dailyCards(stranger)).resolves.toMatchObject([{ participants: [], videos: [], videoCount: 0 }]);
  await expect(dailyCards(owner)).resolves.toMatchObject([{ videoCount: 1 }]);
  // Co-members may see the other climber on the session screen, never on a board card.
  await db.insert(schema.boardSessionParticipants).values({ sessionId: session, userId: member });
  await db.insert(schema.boardSessionParticipants).values({ sessionId: session, userId: owner });
  await world.addLog(world.on, { userId: member, sessionId: session, climbedAt: `${DAY} 10:30:00` });
  await expect(world.onCard(session, viewer(member), board)).resolves.toEqual({ ids: [named.id], count: 1 });
  // The feed of one climber follows their account alone.
  await expect(world.onCard(session, viewer(stranger))).resolves.toMatchObject({ count: 4 });
});

it('takes one query to find the videos of a page and one to read them', async () => {
  const world = await sessionWorld();
  for (let session = 0; session < 4; session++) {
    await world.addClip(await world.addSession());
  }
  await world.addClip(null);
  const select = vi.spyOn(db, 'select');
  const page = await world.cards({ userId: world.people.owner }, viewer(world.people.stranger));
  expect(page.map(({ videoCount }) => videoCount)).toEqual([1, 1, 1, 1, 1]);
  const asking = (field: string) => select.mock.calls.filter(([fields]) => fields && field in fields);
  // `climberTotal` is in the ranking and in the select around it, which are one statement.
  expect(asking('climberTotal')).toHaveLength(2);
  expect(asking('isWatchable')).toHaveLength(1);
});

describe('a query', () => {
  const count = async (query: string, userId: string | null, variableValues: Record<string, unknown>) => {
    const select = vi.spyOn(db, 'select');
    const contextValue = userId === null ? signedOut() : viewer(userId);
    const answer = await execute({ schema: executableSchema, document: parse(query), variableValues, contextValue });
    expect(answer.errors).toBeUndefined();
    const isOfVideos = (field: string) => select.mock.calls.some(([fields]) => fields && field in fields);
    const asked = ['climberTotal', 'isWatchable'].map(isOfVideos);
    select.mockRestore();
    return { asked, answer: JSON.stringify(answer.data) };
  };

  it('that selects no videos costs no video query', async () => {
    const world = await sessionWorld();
    const session = await world.addSession();
    await world.addClip(session);
    const { owner, follower } = world.people;
    const input = { userId: owner, includeDailyHighlights: true };
    const crewWithoutVideos = GET_CREW_FEED.replace(
      /videos \{\s*\.\.\.ClimbVideoFields\s*largePosterUrl\s*\}\s*videoCount/,
      '',
    ).replace(CLIMB_VIDEO_FIELDS, '');
    for (const [query, userId, variables] of [
      [GET_SESSION_GROUPED_FEED, null, { input: {} }],
      [GET_SESSION_GROUPED_FEED, owner, { input }],
      [crewWithoutVideos, follower, {}],
    ] as const) {
      const { asked, answer } = await count(query, userId, variables);
      expect(answer).toContain(session);
      expect(asked).toEqual([false, false]);
    }
  });

  it('that selects either field gets it', async () => {
    const world = await sessionWorld();
    const { id } = await world.addClip(await world.addSession());
    const { follower } = world.people;
    const crew = await count(GET_CREW_FEED, follower, {});
    expect(crew).toMatchObject({ asked: [true, true], answer: expect.stringContaining(id) });
    const onlyCount = `query Q($input: ActivityFeedInput) { sessionGroupedFeed(input: $input) { sessions { videoCount } } }`;
    const { answer } = await count(onlyCount, null, { input: {} });
    expect(answer).toBe('{"sessionGroupedFeed":{"sessions":[{"videoCount":1}]}}');
  });
});
