import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { viewer } from './helpers/climb-video-world';
import { climbVideoBoardWorld, type ClimbVideoBoardWorld } from './helpers/climb-video-board-world';

const { boardClimbAliases, boardseshTicks, userBoards } = schema;
const HOUR = 60 * 60 * 1000;
type Board = typeof userBoards.$inferSelect;
let world: ClimbVideoBoardWorld;
let climber: ConnectionContext;
let old: Board;
let lately: Board;

beforeEach(async () => {
  world = await climbVideoBoardWorld();
  climber = viewer(world.people.owner);
  old = await world.addBoard({ name: 'Back then' });
  lately = await world.addBoard({ name: 'Lately' });
});

/** A send by the climber of seven weeks ago, unless it says otherwise. */
async function log(change: Partial<typeof boardseshTicks.$inferInsert> = {}) {
  const uuid = randomUUID();
  await db.insert(boardseshTicks).values({
    uuid,
    userId: world.people.owner,
    boardType: world.on.boardName,
    climbUuid: world.on.climbUuid,
    angle: 40,
    status: 'send',
    climbedAt: new Date(Date.now() - 50 * 24 * HOUR).toISOString(),
    ...change,
  });
  return uuid;
}
const logLately = () => log({ boardId: lately.id, climbedAt: new Date(Date.now() - HOUR).toISOString() });
const choices = (tickUuid?: string | null, on = world.on) =>
  climbVideoQueries.climbVideoBoards(null, { ...on, tickUuid }, climber);
const names = ({ boards }: { boards: { name: string }[] }) => boards.map(({ name }) => name).sort();

describe('the board of the log that a video is for', () => {
  it('goes before the one of the past week, however old the log is', async () => {
    const tickUuid = await log({ boardId: old.id });
    await expect(choices(tickUuid)).resolves.toMatchObject({ boards: [{ uuid: old.uuid }], loggedOnUuid: old.uuid });
    await logLately();
    const both = await choices(tickUuid);
    expect([both.loggedOnUuid, names(both)]).toEqual([old.uuid, ['Back then', 'Lately']]);
  });

  it.each([undefined, null, ''])('is not looked for without a log (%j)', async (none) => {
    await log({ boardId: old.id });
    await expect(choices(none)).resolves.toEqual({ boards: [], loggedOnUuid: null });
    await logLately();
    const found = await choices(none);
    expect([found.loggedOnUuid, names(found)]).toEqual([lately.uuid, ['Lately']]);
  });

  it.each<[string, () => Promise<Partial<Board>>]>([
    ['was deleted', async () => ({ deletedAt: new Date() })],
    ['they may not open any more', async () => ({ isPublic: false })],
    ['has another layout by now', async () => ({ layoutId: 8 })],
  ])('is not one that %s', async (_what, change) => {
    const tickUuid = await log({ boardId: old.id });
    await db
      .update(userBoards)
      .set(await change())
      .where(eq(userBoards.id, old.id));
    await expect(choices(tickUuid)).resolves.toEqual({ boards: [], loggedOnUuid: null });
    await logLately();
    const found = await choices(tickUuid);
    expect([found.loggedOnUuid, names(found)]).toEqual([lately.uuid, ['Lately']]);
  });

  it('is not a Spraywall that they can’t see, and is one that they were let on', async () => {
    const onWall = await world.addClimb(world.onWall);
    const [wall] = await db.select().from(userBoards).where(eq(userBoards.uuid, world.wall));
    const tickUuid = await log({ boardType: onWall.boardName, climbUuid: onWall.climbUuid, boardId: wall.id });
    await expect(choices(tickUuid, onWall)).resolves.toEqual({ boards: [], loggedOnUuid: null });
    await world.letOnWall([world.people.owner]);
    await expect(choices(tickUuid, onWall)).resolves.toMatchObject({ loggedOnUuid: world.wall });
  });

  it('is the one of the past week for a log without a board', async () => {
    const tickUuid = await log();
    await expect(choices(tickUuid)).resolves.toEqual({ boards: [], loggedOnUuid: null });
    await logLately();
    await expect(choices(tickUuid)).resolves.toMatchObject({ loggedOnUuid: lately.uuid });
  });

  it('says nothing about a log of somebody else, of another climb or of nobody', async () => {
    await logLately();
    const without = await choices();
    const others = [
      await log({ boardId: old.id, userId: world.people.stranger }),
      await log({ boardId: old.id, climbUuid: (await world.addClimb()).climbUuid }),
      randomUUID(),
      'x'.repeat(5000),
      'nul\0',
    ];
    for (const tickUuid of others) {
      await expect(choices(tickUuid)).resolves.toEqual(without);
    }
  });

  it('counts for a log under a uuid that the climb was merged with', async () => {
    const aliasUuid = randomUUID();
    const { boardName: boardType, climbUuid: canonicalUuid } = world.on;
    await db.insert(boardClimbAliases).values({ boardType, aliasUuid, canonicalUuid, source: 'test' });
    const tickUuid = await log({ boardId: old.id, climbUuid: aliasUuid });
    await expect(choices(tickUuid)).resolves.toMatchObject({ loggedOnUuid: old.uuid });
  });
});
