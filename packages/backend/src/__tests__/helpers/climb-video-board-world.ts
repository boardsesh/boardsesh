import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { signedOut, viewer } from './climb-video-world';
import { climbVideoReviewWorld } from './climb-video-review-world';

type NewBoard = Partial<typeof schema.userBoards.$inferInsert>;

/** `climbVideoReviewWorld` with a gym that has a public listing, and boards that fit the climb. */
export async function climbVideoBoardWorld() {
  const world = await climbVideoReviewWorld();
  const [gym] = await db
    .insert(schema.gyms)
    .values({ uuid: randomUUID(), slug: randomUUID(), name: 'Blochaus', ownerId: world.people.setter })
    .returning();
  const newcomer = randomUUID();
  await db.insert(schema.users).values({ id: newcomer, name: 'newcomer', email: newcomer + '@example.test' });

  /** A public board in that gym, of whoever set the climb. */
  async function addBoard(change: NewBoard = {}) {
    const uuid = randomUUID();
    const board = { ownerId: world.people.setter, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1' };
    const [created] = await db
      .insert(schema.userBoards)
      .values({ ...board, name: 'Kilter Fullride', isPublic: true, gymId: gym.id, uuid, slug: uuid, ...change })
      .returning();
    return created;
  }

  const letOnBoard = ({ uuid }: { uuid: string }, userId: string) =>
    db
      .insert(schema.resourceGrants)
      .values({ kind: 'board', resourceId: uuid, userId, status: 'approved' })
      .onConflictDoNothing();

  /** The board of this video for this viewer, in the list of its climb and on its own. Undefined when it isn't there. */
  async function boardSeenBy(id: string, ctx: ConnectionContext) {
    const [video] = await db.select().from(schema.hostedBetaVideos).where(eq(schema.hostedBetaVideos.id, id));
    const list = await climbVideoQueries.climbVideos(null, video, ctx);
    const listed = list.find((candidate) => candidate.id === id);
    await expect(climbVideoQueries.climbVideo(null, { id }, ctx)).resolves.toEqual(listed ?? null);
    return listed?.board;
  }

  return {
    ...world,
    gym,
    stranger: viewer(world.people.stranger),
    /** Signed out: sees no video at all. */
    nobody: signedOut() as ConnectionContext,
    /** An account that follows nobody and is on no board: what the public sees once signed in. */
    newcomer: viewer(newcomer),
    addBoard,
    letOnBoard,
    boardSeenBy,
  };
}

export type ClimbVideoBoardWorld = Awaited<ReturnType<typeof climbVideoBoardWorld>>;
