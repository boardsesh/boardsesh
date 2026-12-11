import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { resolveRecommendationBoardTarget } from '../graphql/resolvers/playlists/helpers/recommendation-board-target';

const PREFIX = 'rec-target-';
const CLIMBER = `${PREFIX}climber`;
const OTHER_OWNER = `${PREFIX}other-owner`;
let ownBoardUuid: string;

async function insertBoard(overrides: Partial<typeof dbSchema.userBoards.$inferInsert> = {}): Promise<string> {
  const uuid = `${PREFIX}${randomUUID()}`;
  await db.insert(dbSchema.userBoards).values({
    uuid,
    slug: uuid,
    ownerId: OTHER_OWNER,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 7,
    setIds: '1,20',
    name: 'Gym wall',
    angle: 40,
    isPublic: true,
    ...overrides,
  });
  return uuid;
}

async function clearFixture(): Promise<void> {
  await db.delete(dbSchema.resourcePrivacy).where(like(dbSchema.resourcePrivacy.resourceId, `${PREFIX}%`));
  await db.delete(dbSchema.boardFollows).where(like(dbSchema.boardFollows.boardUuid, `${PREFIX}%`));
  await db.delete(dbSchema.userBoards).where(like(dbSchema.userBoards.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.users).where(like(dbSchema.users.id, `${PREFIX}%`));
}

beforeAll(async () => {
  await clearFixture();
  await db
    .insert(dbSchema.users)
    .values([CLIMBER, OTHER_OWNER].map((id) => ({ id, email: `${id}@test.com`, name: id })));
  ownBoardUuid = await insertBoard({ ownerId: CLIMBER, sizeId: 10, name: 'Home wall' });
});

afterAll(clearFixture);

describe('selected recommendation board', () => {
  it('uses an owned board and applies the same size and angle overrides as a playlist', async () => {
    const target = await resolveRecommendationBoardTarget(
      CLIMBER,
      { boardUuid: ownBoardUuid, sizeId: 7, angle: 25 },
      db,
    );

    expect(target).toEqual({ boardType: 'kilter', layoutId: 1, sizeId: 7, angle: 25, setIds: [1, 20] });
  });

  it('keeps the registered-board fallback when no board is selected', async () => {
    expect(await resolveRecommendationBoardTarget(CLIMBER, undefined, db)).toEqual({
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      angle: 40,
      setIds: [1, 20],
    });
  });

  it('returns no target for an unknown explicit board instead of substituting the home wall', async () => {
    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid: `${PREFIX}missing` }, db)).toBeNull();
  });

  it('does not accept another public board until the climber follows it', async () => {
    const boardUuid = await insertBoard({ boardType: 'tension', layoutId: 10, setIds: '12' });
    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid }, db)).toBeNull();

    await db.insert(dbSchema.boardFollows).values({ userId: CLIMBER, boardUuid });

    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid }, db)).toEqual({
      boardType: 'tension',
      layoutId: 10,
      sizeId: 7,
      angle: 40,
      setIds: [12],
    });
  });

  it('rechecks access when a followed board becomes Only me', async () => {
    const boardUuid = await insertBoard();
    await db.insert(dbSchema.boardFollows).values({ userId: CLIMBER, boardUuid });
    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid }, db)).not.toBeNull();

    await db.update(dbSchema.userBoards).set({ isPublic: false }).where(eq(dbSchema.userBoards.uuid, boardUuid));
    await db.insert(dbSchema.resourcePrivacy).values({
      kind: 'board',
      resourceId: boardUuid,
      audience: 'only_me',
      locationAudience: 'only_me',
    });

    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid }, db)).toBeNull();
  });

  it('returns no target for a deleted or unsupported explicit board', async () => {
    const deletedUuid = await insertBoard({ ownerId: CLIMBER, deletedAt: new Date() });
    const unsupportedUuid = await insertBoard({ ownerId: CLIMBER, boardType: 'moonboard', layoutId: 2 });

    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid: deletedUuid }, db)).toBeNull();
    expect(await resolveRecommendationBoardTarget(CLIMBER, { boardUuid: unsupportedUuid }, db)).toBeNull();
  });
});
