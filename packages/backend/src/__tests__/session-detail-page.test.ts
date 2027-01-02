// The videos and the gym on a session's page, for everybody who could look. Real Postgres, through the document
// that the app sends, so the parent is what `sessionDetail` answers that viewer.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import type * as GraphQLModule from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext, SessionDetail } from '@boardsesh/shared-schema';
import { GET_SESSION_DETAIL_WITH_ARTWORK, GET_SESSION_PAGE } from '@boardsesh/graphql/operations/activity-feed';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { sessionDetailVideos } from '../graphql/resolvers/social/session-detail-page';
import { sessionFeedQueries } from '../graphql/resolvers/social/session-feed';
import { updateSessionBoardPathIfChanged } from '../services/room-manager/session-discovery';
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
const GYM = 'Session page gym';
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** A gym with a board of `setter`, and sessions of `owner` on it. */
async function pageWorld() {
  switchVideosOn();
  const world = await climbVideoWorld();
  const logs = climbVideoLogs(world);
  const { owner, setter } = world.people;
  const [gym] = await db
    .insert(schema.gyms)
    .values({ uuid: randomUUID(), ownerId: setter, name: GYM, isPublic: true, isListed: true })
    .returning();
  const boardUuid = randomUUID();
  const [board] = await db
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
      gymId: gym.id,
    })
    .returning();
  const on = await world.addClimb();

  async function addSession(session: Partial<typeof schema.boardSessions.$inferInsert> = {}) {
    const id = randomUUID();
    const boardPath = 'kilter/1/10/1,20/40';
    await db
      .insert(schema.boardSessions)
      .values({ id, boardPath, createdByUserId: owner, name: 'Evening', boardId: board.id, ...session });
    return id;
  }

  async function addClip(sessionId: string | null, video: Video = {}, log: Log = {}) {
    const userId = video.userId ?? owner;
    const climbedAt = `${DAY} 10:00:00`;
    const tickUuid = await logs.addLog(on, { userId, sessionId, boardId: board.id, climbedAt, ...log });
    return { tickUuid, id: await world.addVideo(on, { userId, tickUuid, ...video }) };
  }

  async function page(sessionId: string, contextValue: Context, query: string = GET_SESSION_PAGE) {
    const document = parse(query);
    const answer = await execute({ schema: executableSchema, document, variableValues: { sessionId }, contextValue });
    expect(answer.errors).toBeUndefined();
    return answer.data?.sessionDetail as SessionDetail | null;
  }
  const videosFor = async (sessionId: string, ctx: Context) =>
    (await page(sessionId, ctx))?.videos?.map(({ id }) => id);
  const gymFor = async (sessionId: string, ctx: Context) => (await page(sessionId, ctx))?.gymName;
  const goUnnamed = (userId: string) =>
    db.insert(schema.userProfiles).values({ userId, anonymousOnForeignBoards: true });
  const join = (sessionId: string, userId: string) =>
    db.insert(schema.boardSessionParticipants).values({ sessionId, userId });

  return {
    ...world,
    ...logs,
    gym,
    board,
    boardUuid,
    on,
    addSession,
    addClip,
    page,
    videosFor,
    gymFor,
    goUnnamed,
    join,
  };
}

describe('the videos on a session page', () => {
  it('are all of them, newest first, with what a card needs', async () => {
    const world = await pageWorld();
    const { setter, stranger } = world.people;
    const session = await world.addSession();
    const clips: string[] = [];
    for (const minutes of [3, 1, 5, 2, 4]) {
      clips.push((await world.addClip(session, { postedAt: minutesAgo(minutes) })).id);
    }
    const mates = await world.addClip(session, { userId: setter, postedAt: minutesAgo(9) });
    await world.addClip(await world.addSession());
    const newest = [clips[1], clips[3], clips[0], clips[4], clips[2], mates.id];
    await expect(world.videosFor(session, viewer(stranger))).resolves.toEqual(newest);
    await expect(world.videosFor(session, signedOut())).resolves.toEqual(newest);
    const last = (await world.page(session, viewer(stranger)))?.videos?.at(-1);
    expect(last).toMatchObject({
      logUuid: mates.tickUuid,
      climber: { id: setter },
      posterUrl: expect.stringContaining('poster-small.jpg'),
      largePosterUrl: expect.stringContaining('poster.jpg'),
      linksElsewhere: [],
    });
  });

  it('stop at a hundred', async () => {
    const world = await pageWorld();
    const session = await world.addSession();
    const oldest = await world.addClip(session, { postedAt: minutesAgo(500) });
    for (let minutes = 1; minutes <= 100; minutes++) {
      await world.addVideo(world.on, { tickUuid: oldest.tickUuid, postedAt: minutesAgo(minutes) });
    }
    const shown = await world.videosFor(session, viewer(world.people.stranger));
    expect(shown).toHaveLength(100);
    expect(shown).not.toContain(oldest.id);
  });

  it('follow the audience of the log', async () => {
    const world = await pageWorld();
    const { owner, follower, stranger } = world.people;
    const session = await world.addSession();
    const open = await world.addClip(session, { postedAt: minutesAgo(3) });
    const followers = await world.addClip(session, { postedAt: minutesAgo(2) });
    const own = await world.addClip(session, { postedAt: minutesAgo(1) });
    await world.setAudience(followers.tickUuid, 'followers');
    await world.setAudience(own.tickUuid, 'only_me');
    await expect(world.videosFor(session, viewer(stranger))).resolves.toEqual([open.id]);
    await expect(world.videosFor(session, signedOut())).resolves.toEqual([open.id]);
    await expect(world.videosFor(session, viewer(follower))).resolves.toEqual([followers.id, open.id]);
    await expect(world.videosFor(session, viewer(owner))).resolves.toEqual([own.id, followers.id, open.id]);
  });

  it('leave out one that is taken down, not ready, reported by the viewer, or on no log here', async () => {
    const world = await pageWorld();
    const { stranger, follower, setter } = world.people;
    const session = await world.addSession();
    const reported = await world.addClip(session);
    await world.addClip(session, { hiddenAt: new Date(), takenDownAt: new Date() });
    await world.addClip(session, { status: 'PROCESSING' });
    await world.addVideo(world.on);
    const theirs = await world.addLog(world.on, { userId: setter, sessionId: session });
    await world.addVideo(world.on, { tickUuid: theirs });
    await db
      .insert(schema.climbVideoReports)
      .values({ videoId: reported.id, reporterId: stranger, reason: 'OTHER', note: 'Look' });
    await expect(world.videosFor(session, viewer(stranger))).resolves.toEqual([]);
    await expect(world.videosFor(session, viewer(follower))).resolves.toEqual([reported.id]);
  });

  it('leave out those of a climber in a block with the viewer', async () => {
    const world = await pageWorld();
    const { owner, setter, stranger } = world.people;
    const session = await world.addSession({ createdByUserId: setter });
    await world.addClip(session);
    const other = await world.addClip(session, { userId: setter });
    await db.insert(schema.userBlocks).values({ blockerId: stranger, blockedId: owner });
    await expect(world.videosFor(session, viewer(stranger))).resolves.toEqual([other.id]);
  });

  it('say nothing about a climber who goes unnamed, except to whom the page names them', async () => {
    const world = await pageWorld();
    const { owner, setter, stranger, member } = world.people;
    const session = await world.addSession();
    const unnamed = await world.addClip(session, { postedAt: minutesAgo(1) });
    const named = await world.addClip(session, { userId: setter, postedAt: minutesAgo(2) });
    await world.goUnnamed(owner);
    const page = await world.page(session, viewer(stranger));
    expect(page?.videos?.map(({ id }) => id)).toEqual([named.id]);
    expect(JSON.stringify(page)).not.toContain(owner);
    await world.join(session, member);
    await expect(world.videosFor(session, viewer(member))).resolves.toEqual([unnamed.id, named.id]);
    await expect(world.videosFor(session, viewer(owner))).resolves.toEqual([unnamed.id, named.id]);
  });

  it('are there on a day, and not on the day on a board of a climber who goes unnamed there', async () => {
    const world = await pageWorld();
    const { owner, stranger } = world.people;
    const { id, tickUuid } = await world.addClip(null);
    const day = `daily:${owner}:${DAY}`;
    const onBoard = `daily:board:${world.boardUuid}:${tickUuid}`;
    await expect(world.videosFor(day, viewer(stranger))).resolves.toEqual([id]);
    await expect(world.videosFor(onBoard, viewer(stranger))).resolves.toEqual([id]);
    await world.goUnnamed(owner);
    await expect(world.videosFor(onBoard, viewer(stranger))).resolves.toEqual([]);
    await expect(world.videosFor(onBoard, viewer(owner))).resolves.toEqual([id]);
  });

  it('cost nothing for who cannot watch, or does not ask', async () => {
    const world = await pageWorld();
    const session = await world.addSession();
    await world.addClip(session);
    const ctx = viewer(world.people.stranger);
    const select = vi.spyOn(db, 'select');
    const asked = () => select.mock.calls.some(([fields]) => fields && 'isWatchable' in fields);
    await world.page(session, ctx, GET_SESSION_DETAIL_WITH_ARTWORK);
    expect(asked()).toBe(false);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '!climb-video-watching');
    await expect(world.videosFor(session, ctx)).resolves.toEqual([]);
    expect(asked()).toBe(false);
  });

  it('are none where only the totals were asked for', async () => {
    const world = await pageWorld();
    const session = await world.addSession();
    await world.addClip(session);
    // As the live stats read it: on the server alone, past the access check.
    const ctx = signedOut() as ConnectionContext;
    const totals = await sessionFeedQueries.sessionDetail(null, { sessionId: session, aggregateOnly: true }, ctx);
    expect(totals).toMatchObject({ tickCount: 1, participants: [] });
    await expect(sessionDetailVideos(totals!, null, ctx)).resolves.toEqual([]);
  });
});

describe('the gym on a session page', () => {
  it('is there for everybody when it is a listed gym', async () => {
    const world = await pageWorld();
    const session = await world.addSession();
    await world.addClip(session);
    await expect(world.gymFor(session, signedOut())).resolves.toBe(GYM);
    await expect(world.gymFor(session, viewer(world.people.stranger))).resolves.toBe(GYM);
  });

  it.each([
    ['is not listed', { isListed: false }, {}],
    ['is private', { isPublic: false }, {}],
    ['is deleted', { deletedAt: new Date() }, {}],
    ['has a board that hides its place', {}, { hideLocation: true }],
  ] as const)('is not there for others when it %s', async (_name, gym, board) => {
    const world = await pageWorld();
    const session = await world.addSession();
    await world.addClip(session);
    if (Object.keys(gym).length > 0) {
      await db.update(schema.gyms).set(gym).where(eq(schema.gyms.id, world.gym.id));
    }
    if (Object.keys(board).length > 0) {
      await db.update(schema.userBoards).set(board).where(eq(schema.userBoards.id, world.board.id));
    }
    await expect(world.gymFor(session, signedOut())).resolves.toBeNull();
    await expect(world.gymFor(session, viewer(world.people.stranger))).resolves.toBeNull();
  });

  it.each(['owner', 'setter'] as const)('is not on a page that leaves %s unnamed', async (person) => {
    const world = await pageWorld();
    const { owner, setter, stranger, insider, member } = world.people;
    const session = await world.addSession({ createdByUserId: insider });
    // Not on a board of their own, for either of them.
    await db.update(schema.userBoards).set({ ownerId: insider }).where(eq(schema.userBoards.id, world.board.id));
    await world.addClip(session);
    await world.addClip(session, { userId: setter });
    await world.goUnnamed(world.people[person]);
    await expect(world.gymFor(session, signedOut())).resolves.toBeNull();
    await expect(world.gymFor(session, viewer(stranger))).resolves.toBeNull();
    // Fellow members see them named. Where they were is still for them alone to read, as on a video.
    await world.join(session, owner);
    await world.join(session, setter);
    await world.join(session, member);
    for (const mate of [stranger, insider, member]) {
      await expect(world.gymFor(session, viewer(mate))).resolves.toBeNull();
    }
    await expect(world.gymFor(session, viewer(world.people[person]))).resolves.toBe(GYM);
  });

  it('is not on a page with an unnamed host', async () => {
    const world = await pageWorld();
    const { owner, setter, stranger } = world.people;
    const session = await world.addSession();
    await world.addClip(session, { userId: setter });
    await expect(world.gymFor(session, viewer(stranger))).resolves.toBe(GYM);
    await world.goUnnamed(owner);
    await expect(world.gymFor(session, viewer(stranger))).resolves.toBeNull();
  });

  it('does not give away that the unnamed climber is who owns the board', async () => {
    const world = await pageWorld();
    const { setter, stranger } = world.people;
    const otherUuid = randomUUID();
    const [otherWall] = await db
      .insert(schema.userBoards)
      .values({ ...world.board, id: undefined, uuid: otherUuid, slug: otherUuid })
      .returning();
    const session = await world.addSession();
    await world.addClip(session);
    await world.goUnnamed(setter);
    // The board of the session is theirs, and in this session they only climbed on their other one.
    await world.addClip(session, { userId: setter }, { boardId: otherWall.id });
    for (const ctx of [signedOut(), viewer(stranger)]) {
      const page = await world.page(session, ctx);
      expect(page?.participants.filter(({ displayName }) => displayName === null).length).toBeGreaterThan(0);
      expect(page?.participants.map(({ userId }) => userId)).not.toContain(setter);
      expect(page?.gymName).toBeNull();
    }
  });

  it('is not there for somebody who put a log of their own on the session', async () => {
    const world = await pageWorld();
    const { owner, stranger, insider } = world.people;
    const session = await world.addSession({ createdByUserId: insider });
    await world.addClip(session);
    await world.goUnnamed(owner);
    await world.addLog(world.on, { userId: stranger, sessionId: session, boardId: world.board.id });
    await expect(world.gymFor(session, viewer(stranger))).resolves.toBeNull();
  });

  it('follows the place of the board for the climbers of the session as well', async () => {
    const world = await pageWorld();
    const { owner, setter } = world.people;
    const session = await world.addSession();
    await world.addClip(session);
    await world.join(session, owner);
    await db
      .update(schema.userBoards)
      .set({ hideLocation: true, isUnlisted: true, isPublic: false })
      .where(eq(schema.userBoards.id, world.board.id));
    await expect(world.gymFor(session, viewer(owner))).resolves.toBeNull();
    await expect(world.gymFor(session, viewer(setter))).resolves.toBeNull();
  });

  it('is not there for a wall that we took down', async () => {
    const world = await pageWorld();
    const session = await world.addSession();
    await world.addClip(session);
    const layoutId = 900_000_000 + Math.floor(Math.random() * 1_000_000);
    await db.insert(schema.sprayWalls).values({ boardUuid: world.boardUuid, layoutId });
    await expect(world.gymFor(session, signedOut())).resolves.toBe(GYM);
    await db
      .update(schema.sprayWalls)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.sprayWalls.boardUuid, world.boardUuid));
    await expect(world.gymFor(session, signedOut())).resolves.toBeNull();
  });

  it('never comes from a log', async () => {
    const world = await pageWorld();
    const { stranger } = world.people;
    const session = await world.addSession({ boardId: null });
    await world.addClip(session, {}, { boardId: null });
    await world.addLog(world.on, { userId: stranger, sessionId: session, boardId: world.board.id });
    await expect(world.gymFor(session, viewer(stranger))).resolves.toBeNull();
    await expect(world.gymFor(session, signedOut())).resolves.toBeNull();
  });

  it('does not come from the name in the path, which another board can have by now', async () => {
    const world = await pageWorld();
    const session = await world.addSession({ boardId: null, boardPath: `/b/${world.boardUuid}/40` });
    await world.addClip(session);
    await expect(world.gymFor(session, signedOut())).resolves.toBeNull();
  });

  it('stays what it was once the session is over', async () => {
    const world = await pageWorld();
    const { owner, stranger } = world.people;
    const session = await world.addSession({ status: 'ended', endedAt: new Date() });
    await world.addClip(session);
    await world.join(session, owner);
    const [elsewhere] = await db
      .insert(schema.gyms)
      .values({ uuid: randomUUID(), ownerId: stranger, name: 'Elsewhere', isPublic: true, isListed: true })
      .returning();
    const uuid = randomUUID();
    await db
      .insert(schema.userBoards)
      .values({ ...world.board, id: undefined, uuid, slug: uuid, ownerId: stranger, gymId: elsewhere.id });
    await world.join(session, stranger);
    await expect(updateSessionBoardPathIfChanged(session, `/b/${uuid}/40`, stranger)).resolves.toBeNull();
    await expect(world.gymFor(session, signedOut())).resolves.toBe(GYM);
    await db.update(schema.boardSessions).set({ status: 'active' }).where(eq(schema.boardSessions.id, session));
    await updateSessionBoardPathIfChanged(session, `/b/${uuid}/40`, stranger);
    await expect(world.gymFor(session, signedOut())).resolves.toBe('Elsewhere');
  });

  it('is not there without a board that the session names', async () => {
    const world = await pageWorld();
    const session = await world.addSession({ boardId: null });
    await world.addClip(session, {}, { boardId: null });
    await expect(world.gymFor(session, viewer(world.people.owner))).resolves.toBeNull();
  });

  it('is there on a day on one board, and not on a day of a climber', async () => {
    const world = await pageWorld();
    const { owner, stranger } = world.people;
    const { tickUuid } = await world.addClip(null);
    const onBoard = `daily:board:${world.boardUuid}:${tickUuid}`;
    await expect(world.gymFor(onBoard, viewer(stranger))).resolves.toBe(GYM);
    await expect(world.gymFor(`daily:${owner}:${DAY}`, viewer(stranger))).resolves.toBeNull();
    await world.goUnnamed(owner);
    await expect(world.gymFor(onBoard, viewer(stranger))).resolves.toBeNull();
    await expect(world.gymFor(onBoard, viewer(owner))).resolves.toBe(GYM);
  });
});
