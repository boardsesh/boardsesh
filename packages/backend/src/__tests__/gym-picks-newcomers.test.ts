import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { db } from '../db/client';
import { GYM_PICKS_TICK_PROBE } from '../graphql/resolvers/social/gym-picks-newcomer';
import { resetGymPicksFlagForTests } from '../services/gym-picks-flag';
import { climber, OWNER, read, save, tick, world } from './helpers/gym-picks-world';

/** A gym with one picked Kilter list, the shape every test here starts from. */
async function pickedGym() {
  const { home, wall, list } = await world();
  await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }]);
  return home;
}

/** One Kilter tick on each of the first `days` days of December 2026, two on the first. */
async function ticksOnDays(userId: string, days: number, boardType = 'kilter') {
  for (let day = 1; day <= days; day += 1) {
    await tick(userId, boardType, `2026-12-0${day} 18:00:00`);
  }
  await tick(userId, boardType, '2026-12-01 19:30:00');
}

beforeEach(() => {
  resetGymPicksFlagForTests();
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks');
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymPicksFlagForTests();
});

describe('gym picks for climbers new to a board', () => {
  it('shows picks signed out and to a climber with no ticks', async () => {
    const home = await pickedGym();
    for (const viewer of [null, await climber()]) {
      expect(await read(home.uuid, viewer)).toMatchObject([{ position: 0, shownToViewer: true }]);
    }
  });

  it('keeps showing them through 2 days of ticks on the board and stops on the 3rd', async () => {
    const home = await pickedGym();
    const newcomer = await climber();
    await ticksOnDays(newcomer, 2);
    expect(await read(home.uuid, newcomer)).toMatchObject([{ shownToViewer: true }]);
    await tick(newcomer, 'kilter', '2026-12-09 10:00:00');
    expect(await read(home.uuid, newcomer)).toEqual([]);
  });

  it('counts imported ticks, and only ticks on the pick board type', async () => {
    const home = await pickedGym();
    const otherBoards = await climber();
    await ticksOnDays(otherBoards, 5, 'tension');
    expect(await read(home.uuid, otherBoards)).toMatchObject([{ shownToViewer: true }]);
    const imported = await climber();
    await tick(imported, 'kilter', '2025-03-01 12:00:00', 'aurora_pull');
    await tick(imported, 'kilter', '2025-03-08 12:00:00', 'kilter_pull');
    await tick(imported, 'kilter', '2025-03-15 12:00:00', 'json_import');
    expect(await read(home.uuid, imported)).toEqual([]);
  });

  it('treats a climber with a full probe of ticks as familiar, however few days', async () => {
    const home = await pickedGym();
    const busy = await climber();
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at)
      SELECT gen_random_uuid()::text, ${busy}, 'kilter', gen_random_uuid()::text, 40, 'attempt', '2026-12-01 18:00:00'
      FROM generate_series(1, ${GYM_PICKS_TICK_PROBE})
    `);
    expect(await read(home.uuid, busy)).toEqual([]);
  });

  it('gives staff every pick with their own shownToViewer, so the editor can mark it', async () => {
    const home = await pickedGym();
    await ticksOnDays(OWNER, 3);
    try {
      expect(await read(home.uuid, OWNER)).toMatchObject([
        { position: 0, isVisibleToClimbers: true, shownToViewer: false },
      ]);
      expect(await read(home.uuid, null)).toMatchObject([{ shownToViewer: true }]);
    } finally {
      await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${OWNER}`);
    }
  });
});
