import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { viewer } from './helpers/climb-video-world';
import { climbVideoBoardWorld, type ClimbVideoBoardWorld } from './helpers/climb-video-board-world';

const { gyms, resourcePrivacy, userBoards, userProfiles } = schema;
type Board = typeof userBoards.$inferSelect;
let world: ClimbVideoBoardWorld;
let board: Board;
let id: string;
let climber: ConnectionContext;
/** For whoever watches, and for the climber when everyone sees it. */
let named: Record<string, unknown>;
let own: Record<string, unknown>;

/** The same board to pick from: only there does it say its size. */
const onList = <Named>(board: Named) => ({ ...board, wallSize: { id: 10, label: '12×12 with kickboard · Square' } });

beforeEach(async () => {
  world = await climbVideoBoardWorld();
  board = await world.addBoard();
  id = await world.addVideo({ boardId: board.id });
  climber = viewer(world.people.owner);
  named = {
    uuid: board.uuid,
    name: 'Kilter Fullride',
    gymUuid: world.gym.uuid,
    gymName: 'Blochaus',
    seenBy: null,
  };
  own = { ...named, seenBy: 'EVERYONE' };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const changeBoard = (change: Partial<Board>) => db.update(userBoards).set(change).where(eq(userBoards.id, board.id));
const changeGym = (change: Partial<typeof gyms.$inferSelect>) =>
  db.update(gyms).set(change).where(eq(gyms.id, world.gym.id));
type Policy = typeof resourcePrivacy.$inferInsert;
const setPolicy = (audience: Policy['audience'], locationAudience: Policy['locationAudience'] = 'public') =>
  db
    .insert(resourcePrivacy)
    .values({ kind: 'board', resourceId: board.uuid, ownerId: board.ownerId, audience, locationAudience });

/** Whatever hides the name from everybody but the climber. */
const hidden: Record<string, () => Promise<unknown>> = {
  'has no gym': () => changeBoard({ gymId: null }),
  'is in a gym that is not public': () => changeGym({ isPublic: false }),
  'is in a gym that is not listed': () => changeGym({ isListed: false }),
  'is in a gym that was deleted': () => changeGym({ deletedAt: new Date() }),
  'hides its location': () => changeBoard({ hideLocation: true }),
  'shows its location to followers only': () => setPolicy('public', 'followers'),
  'is its owner’s alone': () => changeBoard({ isPublic: false }),
  'was made its owner’s alone': () => setPolicy('only_me'),
};

describe('the board on a video', () => {
  it('has its name and its gym, for whoever watches', async () => {
    for (const ctx of [world.stranger, world.nobody, viewer(world.people.setter)]) {
      await expect(world.boardSeenBy(id, ctx)).resolves.toEqual(named);
    }
    await expect(world.boardSeenBy(id, climber)).resolves.toEqual(own);
    const [onProfile] = await climbVideoQueries.userVideos(null, { userId: world.people.owner }, world.stranger);
    expect(onProfile.board).toEqual(named);
  });

  it('shows a gym that a climber listed and nobody claimed', async () => {
    const owners = await db.select().from(schema.gymClaims).where(eq(schema.gymClaims.gymId, world.gym.id));
    expect(owners).toEqual([]);
    await expect(world.boardSeenBy(id, world.stranger)).resolves.toMatchObject({ gymName: 'Blochaus' });
  });

  it.each(Object.keys(hidden))('says nothing to others when it %s', async (kind) => {
    await hidden[kind]();
    for (const ctx of [world.stranger, world.nobody, viewer(world.people.follower)]) {
      await expect(world.boardSeenBy(id, ctx)).resolves.toBeNull();
    }
  });

  it.each(Object.keys(hidden).filter((kind) => !kind.includes('alone')))(
    'still tells its climber when it %s, and that nobody else sees it',
    async (kind) => {
      await hidden[kind]();
      const onlyTheirs = { ...named, gymUuid: null, gymName: null, seenBy: 'NOBODY' };
      await expect(world.boardSeenBy(id, climber)).resolves.toEqual(onlyTheirs);
    },
  );

  it('tells the owner of a board that is theirs alone that nobody else sees it', async () => {
    const isTheirs = { ownerId: world.people.owner };
    await changeBoard({ ...isTheirs, isPublic: false });
    await expect(world.boardSeenBy(id, climber)).resolves.toMatchObject({ seenBy: 'NOBODY' });
    await changeBoard({ isPublic: true });
    await expect(world.boardSeenBy(id, climber)).resolves.toMatchObject({ seenBy: 'EVERYONE' });
    await setPolicy('only_me');
    await expect(world.boardSeenBy(id, climber)).resolves.toMatchObject({ seenBy: 'NOBODY' });
  });

  it('says nothing to a climber who lost the board, or once it is deleted', async () => {
    await setPolicy('invite_only');
    await expect(world.boardSeenBy(id, climber)).resolves.toBeNull();
    await world.letOnBoard(board, world.people.owner);
    await expect(world.boardSeenBy(id, climber)).resolves.toEqual({ ...own, seenBy: 'WITH_ACCESS' });
    await changeBoard({ deletedAt: new Date() });
    for (const ctx of [climber, world.stranger]) {
      await expect(world.boardSeenBy(id, ctx)).resolves.toBeNull();
    }
  });

  it('tells a climber that it names a board they lost, only while others can still see it', async () => {
    const lost = async (ctx = climber) => {
      const [video] = await climbVideoQueries.climbVideos(null, world.on, ctx);
      return { board: video.board, namesLostBoard: video.namesLostBoard };
    };
    await expect(lost()).resolves.toEqual({ board: own, namesLostBoard: false });
    await setPolicy('invite_only');
    await world.letOnBoard(board, world.people.follower);
    await expect(lost()).resolves.toEqual({ board: null, namesLostBoard: true });
    // Somebody who sees the name, and somebody who does not: neither hears of it.
    await expect(lost(viewer(world.people.follower))).resolves.toEqual({ board: named, namesLostBoard: false });
    await expect(lost(world.stranger)).resolves.toEqual({ board: null, namesLostBoard: false });
    await changeBoard({ hideLocation: true });
    await expect(lost()).resolves.toEqual({ board: null, namesLostBoard: false });
    await changeBoard({ hideLocation: false });
    await expect(lost()).resolves.toMatchObject({ namesLostBoard: true });
    await changeBoard({ deletedAt: new Date() });
    await expect(lost()).resolves.toEqual({ board: null, namesLostBoard: false });
    await changeBoard({ deletedAt: null });
    const cleared = await climbVideoMutations.setClimbVideoBoard(null, { id, boardUuid: null }, climber);
    expect(cleared).toMatchObject({ board: null, namesLostBoard: false });
    await expect(world.boardSeenBy(id, viewer(world.people.follower))).resolves.toBeNull();
  });

  it.each(['followers', 'invite_only'] as const)(
    'never promises a climber that everyone sees one for %s',
    async (who) => {
      await setPolicy(who);
      await world.letOnBoard(board, world.people.owner);
      await expect(world.boardSeenBy(id, climber)).resolves.toEqual({ ...own, seenBy: 'WITH_ACCESS' });
      const { boards } = await climbVideoQueries.climbVideoBoards(
        null,
        { ...world.on, alsoBoardUuids: [board.uuid] },
        climber,
      );
      expect(boards).toEqual([onList({ ...own, seenBy: 'WITH_ACCESS' })]);
    },
  );

  it('names a board for followers or by invitation to those people only', async () => {
    const setterFollower = viewer(world.people.stranger);
    await setPolicy('followers');
    await expect(world.boardSeenBy(id, setterFollower)).resolves.toBeNull();
    await expect(world.boardSeenBy(id, world.nobody)).resolves.toBeNull();
    await db.insert(schema.userFollows).values({ followerId: world.people.stranger, followingId: world.people.setter });
    await expect(world.boardSeenBy(id, setterFollower)).resolves.toEqual(named);
    await expect(world.boardSeenBy(id, viewer(world.people.follower))).resolves.toBeNull();
  });

  it('keeps an unlisted board to those who hold it', async () => {
    await changeBoard({ isUnlisted: true });
    await expect(world.boardSeenBy(id, world.stranger)).resolves.toBeNull();
    await expect(world.boardSeenBy(id, climber)).resolves.toEqual({ ...own, seenBy: 'WITH_ACCESS' });
    await world.letOnBoard(board, world.people.stranger);
    await expect(world.boardSeenBy(id, world.stranger)).resolves.toEqual(named);
  });

  it('never leaks a private Spraywall, also not one in a listed gym', async () => {
    const [wall] = await db
      .update(userBoards)
      .set({ gymId: world.gym.id })
      .where(eq(userBoards.uuid, world.wall))
      .returning();
    // Whoever sees the video at all, sees the wall as well.
    const onWall = await world.addVideo({ boardId: wall.id }, await world.addClimb(world.onWall));
    // A video of an open climb should never point at the wall. If one does, that says nothing either.
    const astray = await world.addVideo({ boardId: wall.id });
    const member = viewer(world.people.member);
    await expect(world.boardSeenBy(onWall, member)).resolves.toBeNull();
    await db
      .update(resourcePrivacy)
      .set({ locationAudience: 'public' })
      .where(eq(resourcePrivacy.resourceId, wall.uuid));
    await expect(world.boardSeenBy(onWall, member)).resolves.toMatchObject({ name: 'Garage wall' });
    await expect(world.boardSeenBy(onWall, world.stranger)).resolves.toBeUndefined();
    for (const ctx of [world.stranger, world.nobody, viewer(world.people.follower)]) {
      await expect(world.boardSeenBy(astray, ctx)).resolves.toBeNull();
    }
  });

  describe('of a climber who stays anonymous on boards they don’t own', () => {
    beforeEach(async () => {
      await db.insert(userProfiles).values({ userId: world.people.owner, anonymousOnForeignBoards: true });
    });

    it('is nobody else’s business', async () => {
      for (const ctx of [world.stranger, world.nobody, viewer(world.people.setter)]) {
        await expect(world.boardSeenBy(id, ctx)).resolves.toBeNull();
      }
      await expect(world.boardSeenBy(id, climber)).resolves.toMatchObject({ gymName: null, seenBy: 'NOBODY' });
    });

    it('is shown when it is their own', async () => {
      await changeBoard({ ownerId: world.people.owner });
      await expect(world.boardSeenBy(id, world.stranger)).resolves.toEqual(named);
    });

    it('comes back when they change their mind', async () => {
      await db
        .update(userProfiles)
        .set({ anonymousOnForeignBoards: false })
        .where(eq(userProfiles.userId, world.people.owner));
      await expect(world.boardSeenBy(id, world.stranger)).resolves.toEqual(named);
    });
  });

  it('follows the same rule in the admins’ queue', async () => {
    await world.report(id, 'OTHER', world.stranger, 'Look at this one');
    await expect(world.inQueue(id)).resolves.toMatchObject({ video: { board: named } });
    await changeBoard({ hideLocation: true });
    expect((await world.inQueue(id))!.video.board).toBeNull();
  });

  it('takes one more query for a whole list', async () => {
    await Promise.all(Array.from({ length: 12 }, () => world.addVideo({ boardId: board.id })));
    const select = vi.spyOn(db, 'select');
    const list = await climbVideoQueries.climbVideos(null, world.on, world.stranger);
    expect(list).toHaveLength(13);
    expect(list.every((video) => video.board?.uuid === board.uuid)).toBe(true);
    // The videos, their boards, their logs, their links elsewhere, the likes and the comments. Two more
    // only build the condition inside the comments.
    expect(select).toHaveBeenCalledTimes(8);
  });
});

describe('the boards to pick from', () => {
  const choices = (ctx: ConnectionContext, alsoBoardUuids?: string[], on = world.on) =>
    climbVideoQueries.climbVideoBoards(null, { ...on, alsoBoardUuids }, ctx);
  const pick = async (ctx = climber, alsoBoardUuids?: string[], on = world.on) =>
    (await choices(ctx, alsoBoardUuids, on)).boards;
  const log = (change: Partial<typeof schema.boardseshTicks.$inferInsert>) =>
    db.insert(schema.boardseshTicks).values({
      uuid: randomUUID(),
      userId: world.people.owner,
      boardType: world.on.boardName,
      climbUuid: world.on.climbUuid,
      angle: 40,
      status: 'send',
      climbedAt: new Date().toISOString(),
      ...change,
    });
  const names = (list: { name: string }[]) => list.map(({ name }) => name);

  it('are the climber’s own and the ones they follow that fit, the last used first', async () => {
    const { owner } = world.people;
    const home = await world.addBoard({ name: 'Home', ownerId: owner, isPublic: false, gymId: null });
    await world.addBoard({ name: 'Other layout', ownerId: owner, layoutId: 8 });
    await world.addBoard({ name: 'Other type', ownerId: owner, boardType: 'tension' });
    await world.addBoard({ name: 'Gone', ownerId: owner, deletedAt: new Date() });
    await db.insert(schema.boardFollows).values({ userId: owner, boardUuid: board.uuid });
    await db.insert(schema.userBoardActivity).values({ userId: owner, boardUuid: home.uuid, lastUsedAt: new Date() });
    const theirs = onList({ uuid: home.uuid, name: 'Home', gymUuid: null, gymName: null, seenBy: 'NOBODY' });
    await expect(pick()).resolves.toEqual([theirs, onList(own)]);
  });

  it('take in the ones asked for that they may use', async () => {
    const closed = await world.addBoard({ name: 'Closed', isPublic: false });
    const tension = await world.addBoard({ name: 'Tension', boardType: 'tension' });
    await expect(pick()).resolves.toEqual([]);
    await expect(pick(climber, [board.uuid, closed.uuid, tension.uuid, randomUUID()])).resolves.toEqual([onList(own)]);
  });

  it('say the same as the video will', async () => {
    await db.insert(userProfiles).values({ userId: world.people.owner, anonymousOnForeignBoards: true });
    const onVideo = await world.boardSeenBy(id, climber);
    expect(onVideo?.seenBy).toBe('NOBODY');
    await expect(pick(climber, [board.uuid])).resolves.toEqual([onList(onVideo)]);
  });

  it('start with the one they logged it on', async () => {
    const hour = 60 * 60 * 1000;
    const ago = (ms: number) => ({ climbedAt: new Date(Date.now() - ms).toISOString() });
    const closed = await world.addBoard({ isPublic: false });
    await log({ boardId: board.id, ...ago(8 * 24 * hour) });
    await expect(choices(climber)).resolves.toMatchObject({ boards: [], loggedOnUuid: null });
    await log({ boardId: board.id, ...ago(3 * hour) });
    await log({ boardId: closed.id, userId: world.people.stranger });
    await expect(choices(climber)).resolves.toMatchObject({ boards: [onList(own)], loggedOnUuid: board.uuid });
    await log({ boardId: closed.id, ...ago(2 * hour) });
    await expect(choices(climber)).resolves.toMatchObject({ boards: [], loggedOnUuid: null });
    // Without a board, that is what the newest log says.
    await log({ boardId: null, ...ago(hour) });
    await expect(choices(climber, [board.uuid])).resolves.toMatchObject({ boards: [onList(own)], loggedOnUuid: null });
  });

  it('are none when signed out, or for a climb they can’t open', async () => {
    await expect(pick(world.nobody, [board.uuid])).resolves.toEqual([]);
    const onWall = await world.addClimb(world.onWall);
    await expect(pick(climber, [world.wall], onWall)).resolves.toEqual([]);
    expect(names(await pick(viewer(world.people.member), [world.wall], onWall))).toEqual(['Garage wall']);
    const draft = await world.addClimb({ isDraft: true });
    await expect(pick(climber, [board.uuid], draft)).resolves.toEqual([]);
    await expect(pick(viewer(world.people.setter), [board.uuid], draft)).resolves.toEqual([onList(own)]);
  });
});
