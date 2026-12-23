import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { boardPresenceQueries } from '../graphql/resolvers/board-presence/queries';
import { boardSessionPrivacyResolvers } from '../graphql/resolvers/shared/board-session-privacy';
import { enrichBoard } from '../graphql/resolvers/social/boards';
import { pubsub } from '../pubsub';

const ownerId = 'wall-timer-owner';
const climberId = 'wall-timer-climber';
const timerName = 'Rogue Echo Gym Timer';
const owner = { connectionId: 'owner-phone', isAuthenticated: true, userId: ownerId };
const climber = { connectionId: 'climber-phone', isAuthenticated: true, userId: climberId };

beforeAll(async () => {
  await db
    .insert(schema.users)
    .values([ownerId, climberId].map((id) => ({ id, email: `${id}@test.invalid`, name: id })));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function seedBoard(overrides: Partial<typeof schema.userBoards.$inferInsert> = {}) {
  const uuid = uuidv4();
  const [board] = await db
    .insert(schema.userBoards)
    .values({
      uuid,
      slug: `wall-timer-${uuid}`,
      ownerId,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,2',
      name: 'Training wall',
      isPublic: true,
      litByWallDevice: true,
      serialNumber: `wall-${uuid}`,
      timerName,
      ...overrides,
    })
    .returning();
  return board;
}

function readTimer(board: { id: number; uuid: string }, ctx: ConnectionContext) {
  return boardPresenceQueries.boardWallTimerName(undefined, { boardId: board.id, boardUuid: board.uuid }, ctx);
}

// Keep the real board and audience checks. Isolate only the current writer,
// so handoffs can be exercised even when a test worker has no Redis connection.
describe('boardWallTimerName', () => {
  it('lets the signed-in climber use the paired timer only while holding this wall', async () => {
    const board = await seedBoard();
    const writer = vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(ownerId);
    await expect(readTimer(board, climber)).resolves.toBeNull();

    writer.mockResolvedValue(climberId);
    await expect(readTimer(board, climber)).resolves.toBe(timerName);
    expect(writer).toHaveBeenCalledWith(String(board.id));

    writer.mockResolvedValue(null);
    await expect(readTimer(board, climber)).resolves.toBeNull();
    writer.mockResolvedValue('conn:climber-phone');
    await expect(readTimer(board, climber)).resolves.toBeNull();
  });

  it('keeps the normal board fields private even during a non-owner take', async () => {
    const board = await seedBoard();
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    const activeBoard = await enrichBoard(board, climberId);
    expect(activeBoard.canEdit).toBe(false);
    expect(boardSessionPrivacyResolvers.UserBoard.timerName(activeBoard, null, climber)).toBeNull();
    expect(boardSessionPrivacyResolvers.UserBoard.serialNumber(activeBoard, null, climber)).toBeNull();
    const ownedBoard = await enrichBoard(board, ownerId);
    expect(boardSessionPrivacyResolvers.UserBoard.timerName(ownedBoard, null, owner)).toBe(timerName);
  });

  it('requires a login even when the board is public or a wall device supplies an owner', async () => {
    const board = await seedBoard();
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    const anonymous = { connectionId: 'other-phone', isAuthenticated: false };
    await expect(readTimer(board, anonymous)).resolves.toBeNull();
    await expect(readTimer(board, { ...anonymous, controllerOwnerUserId: climberId })).resolves.toBeNull();
    await expect(readTimer(board, { ...anonymous, userId: climberId })).resolves.toBeNull();
  });

  it('binds the timer to the exact board id and uuid, even on public boards', async () => {
    const board = await seedBoard();
    const otherBoard = await seedBoard({ timerName: 'Another timer' });
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    await expect(readTimer({ id: board.id, uuid: otherBoard.uuid }, climber)).resolves.toBeNull();
  });

  it('returns no timer for ordinary Bluetooth boards, unpaired boards or spray walls', async () => {
    const bluetooth = await seedBoard({ litByWallDevice: false });
    const unpaired = await seedBoard({ timerName: null });
    const spray = await seedBoard({ boardType: 'spray', layoutId: 90001, sizeId: 90001 });
    await db.insert(schema.sprayWalls).values({ boardUuid: spray.uuid, layoutId: spray.layoutId });
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    for (const board of [bluetooth, unpaired, spray]) {
      await expect(readTimer(board, climber)).resolves.toBeNull();
    }
  });

  it('rechecks invite-only access after revocation even when the writer has not changed', async () => {
    const board = await seedBoard({ isPublic: false });
    await db.insert(schema.resourcePrivacy).values({
      kind: 'board',
      resourceId: board.uuid,
      ownerId,
      audience: 'invite_only',
    });
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    const notFound = { extensions: { code: 'NOT_FOUND' } };
    await expect(readTimer(board, climber)).rejects.toMatchObject(notFound);

    await db.insert(schema.resourceGrants).values({
      kind: 'board',
      resourceId: board.uuid,
      userId: climberId,
      status: 'approved',
    });
    await expect(readTimer(board, climber)).resolves.toBe(timerName);

    await db
      .update(schema.resourceGrants)
      .set({ status: 'revoked' })
      .where(eq(schema.resourceGrants.resourceId, board.uuid));
    await expect(readTimer(board, climber)).rejects.toMatchObject(notFound);
  });

  it('masks deleted boards even if the holder record is still live', async () => {
    const board = await seedBoard({ deletedAt: new Date() });
    vi.spyOn(pubsub, 'getBoardWriter').mockResolvedValue(climberId);
    await expect(readTimer(board, climber)).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
  });
});
