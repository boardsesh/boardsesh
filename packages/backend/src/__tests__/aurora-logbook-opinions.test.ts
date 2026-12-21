import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, sql } from 'drizzle-orm';
import { applyAuroraAscents, applyAuroraBids } from '@boardsesh/aurora-sync/apply-user-logbook';
import { boardClimbRatings } from '@boardsesh/db/schema';
import type { ClimbStatsKey } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { setupWorkerDatabase } from './worker-db';

const userId = 'aurora-opinion-user';
const board = 'tension';
const climb = 'aurora-opinion-climb';
const alias = 'aurora-opinion-alias';
const entry = {
  uuid: 'aurora-opinion-1',
  climb_uuid: alias,
  angle: 40,
  is_listed: true,
  climbed_at: '2025-03-02 12:00:00',
  bid_count: 3,
  quality: 3,
  difficulty: 19,
};

async function pull(apply: typeof applyAuroraAscents, payload: Record<string, unknown>[]) {
  const touched: ClimbStatsKey[] = [];
  await db.transaction((tx) =>
    apply(tx as unknown as Parameters<typeof apply>[0], board, userId, payload, async (_, keys) => {
      touched.push(...keys);
    }),
  );
  return touched;
}

const votes = () =>
  db
    .select({
      climbUuid: boardClimbRatings.climbUuid,
      angle: boardClimbRatings.angle,
      rating: boardClimbRatings.rating,
      difficulty: boardClimbRatings.difficulty,
    })
    .from(boardClimbRatings)
    .where(eq(boardClimbRatings.userId, userId))
    .orderBy(boardClimbRatings.angle);

describe('Aurora logbook opinion reconciliation', () => {
  beforeAll(async () => {
    await setupWorkerDatabase();
    await db.execute(
      sql`INSERT INTO users (id, email) VALUES (${userId}, 'aurora-opinion@test.com') ON CONFLICT DO NOTHING`,
    );
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed)
      VALUES (${climb}, ${board}, 1, 'setter', 'Opinion', '', 'p1r1', true) ON CONFLICT DO NOTHING
    `);
    await db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES (${board}, ${alias}, ${climb}, 'dedup') ON CONFLICT DO NOTHING
    `);
  });

  beforeEach(() => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${userId}`);
    await db.execute(sql`DELETE FROM board_climb_ratings WHERE user_id = ${userId}`);
  });

  afterAll(async () => {
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${climb}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
  });

  it.each(['ascents', 'bids'])('withdraws the old canonical vote after an accepted %s move', async (kind) => {
    const apply = kind === 'ascents' ? applyAuroraAscents : applyAuroraBids;
    await pull(apply, [entry]);
    expect(await votes()).toEqual([{ climbUuid: climb, angle: 40, rating: 5, difficulty: 19 }]);
    const touched = await pull(apply, [{ ...entry, angle: 50, difficulty: 21 }]);
    expect(touched).toContainEqual({ boardType: board, climbUuid: climb, angle: 40 });
    expect(await votes()).toEqual([
      { climbUuid: climb, angle: 40, rating: null, difficulty: null },
      { climbUuid: climb, angle: 50, rating: 5, difficulty: 21 },
    ]);
  });

  it('keeps a shared opinion while another tick remains, then clears it on an alias tombstone', async () => {
    const other = { ...entry, uuid: 'aurora-opinion-2', climb_uuid: climb, climbed_at: '2025-03-03 12:00:00' };
    await pull(applyAuroraAscents, [entry, other]);
    await pull(applyAuroraAscents, [{ ...other, angle: 50 }]);
    expect((await votes())[0]).toEqual({ climbUuid: climb, angle: 40, rating: 5, difficulty: 19 });
    const touched = await pull(applyAuroraAscents, [{ ...entry, is_listed: false }]);
    expect(touched).toContainEqual({ boardType: board, climbUuid: climb, angle: 40 });
    expect((await votes())[0]).toEqual({ climbUuid: climb, angle: 40, rating: null, difficulty: null });
  });

  it.each(['.000001', '.500000'])('never promotes a skipped local edit (%s s after sync)', async (fraction) => {
    // The microsecond case survives JS Date.parse and is rejected by the SQL guard.
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, origin, status, quality,
        difficulty, climbed_at, aurora_type, aurora_id, updated_at, aurora_synced_at)
      VALUES ('aurora-opinion-stale', ${userId}, ${board}, ${alias}, 40, 'aurora_pull', 'send', 1, 12,
        ${entry.climbed_at}, 'ascents', ${entry.uuid}, ${'2025-03-03 12:00:00' + fraction}, '2025-03-03 12:00:00')
    `);
    await pull(applyAuroraAscents, [{ ...entry, angle: 50 }]);
    expect(await votes()).toEqual([]);
  });
});
