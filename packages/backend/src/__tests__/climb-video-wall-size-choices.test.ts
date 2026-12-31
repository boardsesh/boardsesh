import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { viewer } from './helpers/climb-video-world';
import { climbVideoBoardWorld, type ClimbVideoBoardWorld } from './helpers/climb-video-board-world';

const { boardseshTicks, userBoardActivity, userBoards } = schema;
type Board = typeof userBoards.$inferSelect;
/** The sizes of the Kilter Original, as the catalogue has them. */
const [COMMERCIAL, HOME, SQUARE, SMALL, NO_KICKBOARD, SUPER_WIDE] = [7, 8, 10, 14, 27, 28];
let world: ClimbVideoBoardWorld;
let climber: ConnectionContext;

beforeEach(async () => {
  world = await climbVideoBoardWorld();
  climber = viewer(world.people.owner);
});

const choices = (on = world.on, alsoBoardUuids: string[] = []) =>
  climbVideoQueries.climbVideoBoards(null, { ...on, alsoBoardUuids }, climber);
const sizeIds = async (on = world.on) => (await choices(on)).wallSizes?.map(({ id }) => id) ?? null;
const names = async () => (await choices()).boards.map(({ name }) => name);
const mine = (sizeId: number, change: Partial<Board> = {}) =>
  world.addBoard({ ownerId: world.people.owner, name: 'Size ' + sizeId, sizeId, ...change });
const activity = ({ uuid: boardUuid }: Board, change: { lastUsedAt?: Date; pinnedAt?: Date } = {}) =>
  db.insert(userBoardActivity).values({ userId: world.people.owner, boardUuid, ...change });

const log = (board: Board, howMany: number, userId = world.people.owner) =>
  db.insert(boardseshTicks).values(
    Array.from({ length: howMany }, () => ({
      uuid: randomUUID(),
      userId,
      boardId: board.id,
      boardType: 'kilter',
      climbUuid: randomUUID(),
      angle: 40,
      status: 'send' as const,
      climbedAt: '2026-01-01T12:00:00Z',
    })),
  );

async function join(board: Board) {
  const id = randomUUID();
  await db
    .insert(schema.boardSessions)
    .values({ id, boardPath: '/kilter/1/10/1/40', boardId: board.id, createdByUserId: world.people.setter });
  await db.insert(schema.boardSessionParticipants).values({ sessionId: id, userId: world.people.owner });
}

describe('the sizes to pick from', () => {
  it('are there for a climber without boards, and none is suggested', async () => {
    await expect(choices()).resolves.toEqual({
      boards: [],
      loggedOnUuid: null,
      wallSizes: [
        { id: COMMERCIAL, label: '12×14' },
        { id: HOME, label: '8×12' },
        { id: SQUARE, label: '12×12 with kickboard' },
        { id: SMALL, label: '7×10' },
        { id: NO_KICKBOARD, label: '12×12 without kickboard' },
        { id: SUPER_WIDE, label: '16×12' },
      ],
    });
  });

  it('are only those that the climb fits on', async () => {
    const on = await world.addClimb({ compatibleSizeIds: [SQUARE, COMMERCIAL, 987654] });
    await expect(sizeIds(on)).resolves.toEqual([COMMERCIAL, SQUARE]);
  });

  it('are none on a Spraywall, on a layout with one size, for a climb they can’t open and signed out', async () => {
    await world.letOnWall([world.people.owner]);
    await expect(sizeIds(await world.addClimb(world.onWall))).resolves.toBeNull();
    await expect(sizeIds(await world.addClimb({ boardType: 'moonboard', layoutId: 2 }))).resolves.toBeNull();
    await expect(sizeIds(await world.addClimb({ isDraft: true }))).resolves.toBeNull();
    const nobody = await climbVideoQueries.climbVideoBoards(null, world.on, world.nobody);
    expect(nobody).toEqual({ boards: [], loggedOnUuid: null, wallSizes: null });
  });

  it('start with the ones they log on most, then those of their other boards', async () => {
    const small = await mine(SMALL);
    const square = await mine(SQUARE);
    const otherSquare = await mine(SQUARE);
    await activity(await mine(SUPER_WIDE), { lastUsedAt: new Date('2026-02-02') });
    await activity(await mine(NO_KICKBOARD), { lastUsedAt: new Date('2026-02-01') });
    await log(small, 3);
    // Two boards of one size count together.
    await log(square, 2);
    await log(otherSquare, 2);
    // Somebody else's logs say nothing about this climber.
    await log(small, 5, world.people.stranger);
    await expect(sizeIds()).resolves.toEqual([SQUARE, SMALL, SUPER_WIDE, NO_KICKBOARD, COMMERCIAL, HOME]);
  });

  it('start with the size of their only board', async () => {
    await mine(SMALL);
    await expect(sizeIds()).resolves.toEqual([SMALL, COMMERCIAL, HOME, SQUARE, NO_KICKBOARD, SUPER_WIDE]);
  });
});

describe('the boards to pick from', () => {
  it('say their size, also one that the catalogue doesn’t have', async () => {
    await mine(HOME);
    await mine(987654);
    const { boards } = await choices();
    expect(boards.map(({ wallSize }) => wallSize)).toEqual([{ id: HOME, label: '8×12' }, null]);
  });

  it('leave out one of a size that the climb doesn’t fit on, wherever it comes from', async () => {
    const on = await world.addClimb({ compatibleSizeIds: [SQUARE] });
    const fits = await mine(SQUARE);
    const small = await mine(SMALL);
    await activity(small, { lastUsedAt: new Date() });
    await join(small);
    const climbedAt = new Date().toISOString();
    await log(small, 1);
    await db
      .update(boardseshTicks)
      .set({ climbUuid: on.climbUuid, climbedAt })
      .where(eq(boardseshTicks.boardId, small.id));
    await expect(choices(on, [small.uuid])).resolves.toMatchObject({
      boards: [{ uuid: fits.uuid }],
      loggedOnUuid: null,
      wallSizes: [{ id: SQUARE }],
    });
  });

  it('have those they opened, pinned or joined a session on without following', async () => {
    await activity(await world.addBoard({ name: 'Opened' }), { lastUsedAt: new Date() });
    await activity(await world.addBoard({ name: 'Pinned' }), { pinnedAt: new Date() });
    await activity(await world.addBoard({ name: 'Pinned once' }));
    await join(await world.addBoard({ name: 'Session' }));
    await world.addBoard({ name: 'Never seen' });
    await expect(names()).resolves.toEqual(['Opened', 'Pinned', 'Session']);
  });

  it.each<[string, Partial<Board>]>([
    ['is private', { isPublic: false }],
    ['was deleted', { deletedAt: new Date() }],
    ['has another layout', { layoutId: 8 }],
    ['is of another type', { boardType: 'tension' }],
  ])('leave out one they opened and joined that %s', async (_what, change) => {
    const board = await world.addBoard(change);
    await activity(board, { lastUsedAt: new Date() });
    await join(board);
    await expect(names()).resolves.toEqual([]);
  });

  it('have an unlisted board that they opened, and not one that a session alone gave away', async () => {
    await activity(await world.addBoard({ name: 'By link', isUnlisted: true }), { lastUsedAt: new Date() });
    await join(await world.addBoard({ name: 'Not told', isUnlisted: true }));
    await expect(names()).resolves.toEqual(['By link']);
  });

  it('have the board that is on their video now, whatever its size and however many they have', async () => {
    const on = await world.addClimb({ compatibleSizeIds: [SQUARE] });
    const current = await mine(SMALL, { name: 'Zenith' });
    const other = await mine(SMALL, { name: 'Zero' });
    const id = await world.addVideo({ ...on, boardId: current.id });
    for (let index = 0; index < 50; index += 1) {
      await activity(await world.addBoard({ name: 'Opened ' + index }), { lastUsedAt: new Date(index * 1000) });
    }
    const { boards } = await choices(on, [current.uuid, other.uuid]);
    expect([boards.length, boards.at(-1)?.name]).toEqual([50, 'Zenith']);
    // The app asks for it by name. Without that there is no video to keep it for.
    expect((await choices(on)).boards.map(({ name }) => name)).not.toContain('Zenith');
    // Only while they may open it, and only for their own video.
    await db
      .update(schema.hostedBetaVideos)
      .set({ userId: world.people.stranger })
      .where(eq(schema.hostedBetaVideos.id, id));
    expect((await choices(on, [current.uuid])).boards.map(({ name }) => name)).not.toContain('Zenith');
  });

  it('have one that the app names, however many they have', async () => {
    const named = await world.addBoard({ name: 'Zenith' });
    for (let index = 0; index < 50; index += 1) {
      await activity(await world.addBoard({ name: 'Opened ' + index }), { lastUsedAt: new Date(index * 1000) });
    }
    const { boards } = await choices(world.on, [named.uuid]);
    expect([boards.length, boards.at(-1)?.name]).toEqual([50, 'Zenith']);
  });

  it('stay at 50', async () => {
    for (let index = 0; index < 51; index += 1) {
      await activity(await world.addBoard({ name: 'Opened ' + index }), { lastUsedAt: new Date(index * 1000) });
    }
    const found = await names();
    expect([found.length, found[0], found[49]]).toEqual([50, 'Opened 50', 'Opened 1']);
  });
});
