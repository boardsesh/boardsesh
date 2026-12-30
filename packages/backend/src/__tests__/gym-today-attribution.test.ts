import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/db/queries/constants';

// Side effects saveTick fires after the insert; none are under test.
vi.mock('../events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../events')>()),
  publishSocialEvent: vi.fn(async () => undefined),
}));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));
vi.mock('../services/analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { db } from '../db/client';
import { socialBoardMutations } from '../graphql/resolvers/social/boards';
import { gymTodayQueries } from '../graphql/resolvers/social/gym-today';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { seedAuroraCatalogFixtures } from './helpers/board-catalog-fixture';
import { climber, ctx, gym } from './helpers/gym-picks-world';

/** gymToday over logs the real saveTick wrote, so its board fallback cannot drift from what the read trusts. */
const CONFIG = { boardType: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29' };

async function publishedClimb() {
  const uuid = randomUUID();
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, frames, is_listed, is_draft, compatible_size_ids, required_set_ids)
    VALUES (${uuid}, 'kilter', ${CONFIG.layoutId}, 'p1r1', true, false, ARRAY[25], ARRAY[26])`);
  return uuid;
}

async function logClimb(userId: string, climbUuid: string, boardUuid?: string) {
  await tickMutations.saveTick(
    undefined,
    {
      input: {
        uuid: randomUUID(),
        ...CONFIG,
        climbUuid,
        boardUuid,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date(Date.now() - 60_000).toISOString(),
      },
    },
    ctx(userId),
  );
}

const boardRow = async (uuid: string) => {
  const [row] = await db.execute<{ id: string; gym_id: string | null }>(
    sql`SELECT id, gym_id FROM user_boards WHERE uuid = ${uuid}`,
  );
  return { id: Number(row.id), gymId: Number(row.gym_id) };
};
const latestBoardId = async (userId: string) => {
  const [row] = await db.execute<{ board_id: string }>(
    sql`SELECT board_id FROM boardsesh_ticks WHERE user_id = ${userId} ORDER BY id DESC LIMIT 1`,
  );
  return Number(row.board_id);
};
const today = (gymUuid: string) => gymTodayQueries.gymToday(null, { gymUuid }, ctx(null));

let removeCatalog: () => Promise<void> = async () => {};
beforeAll(async () => {
  // createBoard refuses a setup the hardware catalogue does not list.
  removeCatalog = await seedAuroraCatalogFixtures([
    {
      boardType: CONFIG.boardType,
      productId: 2_100_413_001,
      layoutId: CONFIG.layoutId,
      sizeId: CONFIG.sizeId,
      setIds: CONFIG.setIds.split(',').map(Number),
      associationIdBase: 2_100_413_010,
    },
  ]);
});
afterAll(() => removeCatalog());

describe('gymToday and where saveTick puts a log', () => {
  it('leaves out a log filed under the climber’s own board at the gym only because the setup matched', async () => {
    const home = await gym();
    const visitor = await climber();
    const climbUuid = await publishedClimb();
    const uuid = randomUUID();
    await db.execute(sql`
      INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, gym_id, is_public)
      VALUES (${uuid}, ${uuid}, ${visitor}, 'kilter', ${CONFIG.layoutId}, ${CONFIG.sizeId}, ${CONFIG.setIds}, 'Row',
        ${home.id}, true)`);
    // Somewhere else on the same setup, with no board, session or connection to say where.
    await logClimb(visitor, climbUuid);
    expect(await latestBoardId(visitor)).toBe((await boardRow(uuid)).id);
    expect(await today(home.uuid)).toMatchObject({ climberCount: 0, sendCount: 0, climbers: [] });
    // Picking the board itself is evidence.
    await logClimb(visitor, climbUuid, uuid);
    expect(await today(home.uuid)).toMatchObject({ climberCount: 1, sendCount: 1, climbers: [{ id: visitor }] });
  });

  it('counts a home board createBoard attached to the gym next door only when the log names that board', async () => {
    const nextDoor = await gym();
    // A synced gym nobody has claimed, alone on the map: the one gym within 150 m.
    const latitude = -40 - Math.random() * 10;
    const longitude = -120 - Math.random() * 10;
    await db.execute(sql`INSERT INTO users (id, email, name)
      VALUES (${SYSTEM_BOARD_OWNER_ID}, 'system@test.invalid', 'System') ON CONFLICT (id) DO NOTHING`);
    await db.execute(sql`UPDATE gyms SET owner_id = ${SYSTEM_BOARD_OWNER_ID}, latitude = ${latitude},
      longitude = ${longitude} WHERE id = ${nextDoor.id}`);
    const neighbour = await climber();
    const climbUuid = await publishedClimb();
    const created = (await socialBoardMutations.createBoard(
      null,
      { input: { ...CONFIG, name: 'Garage', latitude: latitude + 0.0005, longitude } },
      ctx(neighbour),
    )) as { uuid: string };
    const garage = await boardRow(created.uuid);
    expect(garage.gymId).toBe(nextDoor.id);

    await logClimb(neighbour, climbUuid);
    expect(await latestBoardId(neighbour)).toBe(garage.id);
    expect(await today(nextDoor.uuid)).toMatchObject({ climberCount: 0, sendCount: 0, climbers: [] });

    // Known limit, shared with Gym Insights: a log that names the garage is
    // attributed to the gym the garage is linked to.
    await logClimb(neighbour, climbUuid, created.uuid);
    expect(await today(nextDoor.uuid)).toMatchObject({ climberCount: 1, climbers: [{ id: neighbour }] });
  });
});
