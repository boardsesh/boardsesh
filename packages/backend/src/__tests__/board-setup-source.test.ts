import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type * as GraphQLModule from 'graphql';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import {
  auroraWallSources,
  gyms,
  kilterWallSources,
  locationSyncGymSources,
  userBoards,
  users,
} from '@boardsesh/db/schema';
import { GYM_BOARD_SETUPS, type GymBoardSetupsQueryResponse } from '@boardsesh/graphql/operations';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema } from '../graphql/index';

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

async function makeGymWithBoards() {
  await db
    .insert(users)
    .values({ id: SYSTEM_BOARD_OWNER_ID, email: 'system@boardsesh.test', name: 'Boardsesh' })
    .onConflictDoNothing();
  const person = randomUUID();
  await db.insert(users).values({ id: person, email: `${person}@example.com`, name: 'Climber' });
  const gymUuid = randomUUID();
  const [gym] = await db
    .insert(gyms)
    .values({
      uuid: gymUuid,
      ownerId: SYSTEM_BOARD_OWNER_ID,
      name: gymUuid,
      slug: gymUuid,
      isPublic: true,
      isListed: true,
      latitude: -55,
      longitude: -145,
    })
    .returning();
  const addBoard = async (
    boardType: string,
    ownerId = SYSTEM_BOARD_OWNER_ID,
    setup: Partial<typeof userBoards.$inferInsert> = {},
  ) => {
    const uuid = randomUUID();
    await db.insert(userBoards).values({
      uuid,
      slug: uuid,
      name: boardType,
      ownerId,
      gymId: gym.id,
      boardType,
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
      angle: 40,
      isPublic: true,
      ...setup,
    });
    return uuid;
  };
  return { gym, gymUuid, person, addBoard };
}

async function setupSources(gymUuid: string): Promise<Record<string, string | null>> {
  const result = await graphql({
    schema,
    source: GYM_BOARD_SETUPS,
    contextValue: { connectionId: randomUUID(), isAuthenticated: false },
    variableValues: { gymUuid },
  });
  expect(result.errors).toBeUndefined();
  const data = result.data as unknown as GymBoardSetupsQueryResponse;
  return Object.fromEntries(data.gymBoards.map((board) => [board.uuid, board.setupSource]));
}

describe('UserBoard.setupSource', () => {
  let fixture: Awaited<ReturnType<typeof makeGymWithBoards>>;
  const expected: Record<string, string> = {};

  beforeAll(async () => {
    fixture = await makeGymWithBoards();
    const { gym, person, addBoard } = fixture;

    const kilter = await addBoard('kilter');
    await db.insert(kilterWallSources).values({
      sourceKey: `kilter:${randomUUID()}`,
      sourceBoardUuid: kilter,
      gymUuid: randomUUID(),
      productLayoutUuid: randomUUID(),
      wallUuid: randomUUID(),
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
    });
    expected[kilter] = 'KILTER_IMPORT';

    const wall = await addBoard('tension');
    await db.insert(auroraWallSources).values({
      sourceKey: `tension:${randomUUID()}`,
      sourceBoardUuid: wall,
      boardType: 'tension',
      gymUserId: 7,
      wallUuid: randomUUID(),
      serialNumber: 'SERIAL',
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
    });
    expected[wall] = 'AURORA_CRAWL';

    // A frozen board still reads as crawled when a listed wall row names it.
    const frozenWall = await addBoard('tension', SYSTEM_BOARD_OWNER_ID, { syncFrozenAt: new Date() });
    await db.insert(auroraWallSources).values({
      sourceKey: `tension:${randomUUID()}`,
      sourceBoardUuid: frozenWall,
      boardType: 'tension',
      gymUserId: 8,
      wallUuid: randomUUID(),
      serialNumber: 'SERIAL-2',
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
    });
    expected[frozenWall] = 'AURORA_CRAWL';

    // The gym's Tension walls were crawled: a board still on the pin sync's
    // guess stays unconfirmed, one the crawl changed is crawl data.
    await db
      .insert(locationSyncGymSources)
      .values({ sourceKey: `tension:${randomUUID()}`, gymId: gym.id, wallsCrawledAt: new Date() });
    const guess = { layoutId: 10, sizeId: 6, setIds: '12,13', angle: 40, isAngleAdjustable: true };
    expected[await addBoard('tension', SYSTEM_BOARD_OWNER_ID, guess)] = 'DEFAULT';
    expected[await addBoard('tension', SYSTEM_BOARD_OWNER_ID, { ...guess, layoutId: 11 })] = 'AURORA_CRAWL';
    // A person corrected it ("Set up wrong" or updateBoard), which freezes the
    // row: the change is theirs, not the crawl's.
    const corrected = { ...guess, angle: 45, syncFrozenAt: new Date() };
    expected[await addBoard('tension', SYSTEM_BOARD_OWNER_ID, corrected)] = 'DEFAULT';
    expected[await addBoard('grasshopper')] = 'DEFAULT';
    expected[await addBoard('kilter', person)] = 'OWNER';
    expected[await addBoard('moonboard')] = 'MOONBOARD_SYNC';
    expected[await addBoard('moonboard', person)] = 'OWNER';
  });

  it('names where each board setup came from', async () => {
    expect(await setupSources(fixture.gymUuid)).toEqual(expected);
  });

  it('reads every board in one statement, however many boards the query lists', async () => {
    const selectSpy = vi.spyOn(db, 'select');
    try {
      await setupSources(fixture.gymUuid);
      const setupReads = selectSpy.mock.calls.filter(([fields]) => fields && 'hasKilterSource' in fields);
      expect(setupReads).toHaveLength(1);
    } finally {
      selectSpy.mockRestore();
    }
  });
});
