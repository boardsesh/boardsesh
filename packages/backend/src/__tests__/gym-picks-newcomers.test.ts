import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { db } from '../db/client';
import { GYM_PICKS_TICK_PROBE } from '../graphql/resolvers/social/gym-picks-newcomer';
import { resetGymPicksFlagForTests } from '../services/gym-picks-flag';
import { board, climber, gym, OWNER, read, save, tick, world } from './helpers/gym-picks-world';

/** A gym with one picked Kilter list and a second, unpicked board, the shape every test here starts from. */
async function pickedGym() {
  const { home, wall, list } = await world();
  await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }]);
  const otherWall = await board(home.id);
  return { home, wall, otherWall, list };
}

/** One tick on `boardId` on each of the first `days` days of December 2026, two on the first. */
async function ticksOnDays(userId: string, days: number, boardId: number | null) {
  for (let day = 1; day <= days; day += 1) {
    await tick(userId, boardId, `2026-12-0${day} 18:00:00`);
  }
  await tick(userId, boardId, '2026-12-01 19:30:00');
}

beforeEach(() => {
  resetGymPicksFlagForTests();
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks');
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymPicksFlagForTests();
});

describe('gym picks for climbers new to the gym', () => {
  it('shows picks signed out and to a climber with no ticks', async () => {
    const { home } = await pickedGym();
    for (const viewer of [null, await climber()]) {
      expect(await read(home.uuid, viewer)).toMatchObject([{ position: 0, shownToViewer: true }]);
    }
  });

  it('keeps showing them through 2 days of ticks at the gym and stops on the 3rd, on any of its boards', async () => {
    const { home, wall, otherWall } = await pickedGym();
    const newcomer = await climber();
    await ticksOnDays(newcomer, 2, wall.id);
    expect(await read(home.uuid, newcomer)).toMatchObject([{ shownToViewer: true }]);
    // The 3rd day is on a board with no picks: it is still a day at this gym.
    await tick(newcomer, otherWall.id, '2026-12-09 10:00:00');
    expect(await read(home.uuid, newcomer)).toEqual([]);
  });

  it('ignores ticks at another gym, on a deleted board, and without a board', async () => {
    const { home, otherWall } = await pickedGym();
    const elsewhere = await gym();
    const away = await board(elsewhere.id);
    const visitor = await climber();
    await ticksOnDays(visitor, 5, away.id);
    await ticksOnDays(visitor, 5, null);
    await tick(visitor, otherWall.id, '2025-03-01 12:00:00', 'aurora_pull');
    await tick(visitor, otherWall.id, '2025-03-08 12:00:00', 'json_import');
    expect(await read(home.uuid, visitor)).toMatchObject([{ shownToViewer: true }]);
    // An import that does carry this gym's board counts: the 3rd day hides the picks.
    await tick(visitor, otherWall.id, '2025-03-15 12:00:00', 'kilter_pull');
    expect(await read(home.uuid, visitor)).toEqual([]);
    await db.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${otherWall.id}`);
    expect(await read(home.uuid, visitor)).toMatchObject([{ shownToViewer: true }]);
  });

  it('files a tick under its UTC date, and a day-precision tick under its reported day', async () => {
    const { home, wall } = await pickedGym();
    const newcomer = await climber();
    // Both ends of one UTC date are one day; 30 seconds past midnight is the 2nd.
    await tick(newcomer, wall.id, '2026-12-01 00:00:00');
    await tick(newcomer, wall.id, '2026-12-01 23:59:59');
    await tick(newcomer, wall.id, '2026-12-02 00:00:30');
    expect(await read(home.uuid, newcomer)).toMatchObject([{ shownToViewer: true }]);
    // A day-precision tick reported for the 1st counts on the 1st, not on its instant's date.
    await tick(newcomer, wall.id, '2026-12-03 09:00:00');
    await db.execute(sql`
      UPDATE boardsesh_ticks
      SET reporting_time_precision = 'day', reporting_climbed_at = climbed_at, reporting_date = '2026-12-01'
      WHERE user_id = ${newcomer} AND climbed_at = '2026-12-03 09:00:00'
    `);
    expect(await read(home.uuid, newcomer)).toMatchObject([{ shownToViewer: true }]);
    await tick(newcomer, wall.id, '2026-12-03 10:00:00');
    expect(await read(home.uuid, newcomer)).toEqual([]);
  });

  it('counts ticks a board merge moved onto the surviving board', async () => {
    const { home, wall, otherWall } = await pickedGym();
    const newcomer = await climber();
    await ticksOnDays(newcomer, 3, otherWall.id);
    // What mergeLockedBoards does: repoint the ticks, then tombstone the merged-away board.
    await db.execute(sql`UPDATE boardsesh_ticks SET board_id = ${wall.id} WHERE board_id = ${otherWall.id}`);
    await db.execute(sql`
      UPDATE user_boards SET deleted_at = now(), merged_into_board_uuid = ${wall.uuid} WHERE id = ${otherWall.id}
    `);
    expect(await read(home.uuid, newcomer)).toEqual([]);
  });

  it('treats a climber with a full probe of ticks as a regular, however few days', async () => {
    const { home, wall } = await pickedGym();
    const busy = await climber();
    const sameDayTicks = (count: number) =>
      db.execute(sql`
        INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, board_id)
        SELECT gen_random_uuid()::text, ${busy}, 'kilter', gen_random_uuid()::text, 40, 'attempt',
          '2026-12-01 18:00:00', ${wall.id}
        FROM generate_series(1, ${count})
      `);
    await sameDayTicks(GYM_PICKS_TICK_PROBE - 1);
    expect(await read(home.uuid, busy)).toMatchObject([{ shownToViewer: true }]);
    await sameDayTicks(1);
    expect(await read(home.uuid, busy)).toEqual([]);
  });

  it('gives staff every pick with their own shownToViewer, so the editor can mark it', async () => {
    const { home, wall } = await pickedGym();
    await ticksOnDays(OWNER, 3, wall.id);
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

describe('gym picks on Home', () => {
  it('shows them to a regular and a newcomer alike, while Climbs keeps the newcomer rule', async () => {
    const { home, wall } = await pickedGym();
    const regular = await climber();
    await ticksOnDays(regular, 3, wall.id);
    const newcomer = await climber();
    for (const viewer of [regular, newcomer, null]) {
      expect(await read(home.uuid, viewer, 'HOME')).toMatchObject([
        { position: 0, isVisibleToClimbers: true, shownToViewer: true, fitCount: null },
      ]);
    }
    // No argument, null and CLIMBS are the same answer.
    for (const surface of [undefined, null, 'CLIMBS'] as const) {
      expect(await read(home.uuid, regular, surface)).toEqual([]);
      expect(await read(home.uuid, newcomer, surface)).toMatchObject([{ shownToViewer: true }]);
    }
  });

  it('gives regular staff true too, with their fit', async () => {
    const { home, wall } = await pickedGym();
    await ticksOnDays(OWNER, 3, wall.id);
    try {
      expect(await read(home.uuid, OWNER, 'HOME')).toMatchObject([{ shownToViewer: true, fitCount: 2, angle: 40 }]);
    } finally {
      await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${OWNER}`);
    }
  });

  it('leaves "Private now" picks out for staff on Home, and keeps them everywhere else', async () => {
    const { home, wall } = await pickedGym();
    expect(await read(home.uuid, OWNER, 'HOME')).toHaveLength(1);
    await db.execute(sql`UPDATE user_boards SET is_unlisted = true WHERE id = ${wall.id}`);
    expect(await read(home.uuid, OWNER, 'HOME')).toEqual([]);
    expect(await read(home.uuid, OWNER)).toMatchObject([{ isVisibleToClimbers: false }]);
  });

  it('keeps showing what a gym has with the flag off, and hides private gyms and private lists', async () => {
    const { home, list } = await pickedGym();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    resetGymPicksFlagForTests();
    const viewer = await climber();
    expect(await read(home.uuid, viewer, 'HOME')).toMatchObject([{ shownToViewer: true }]);
    await db.execute(sql`UPDATE playlists SET is_public = false WHERE uuid = ${list.uuid}`);
    expect(await read(home.uuid, viewer, 'HOME')).toEqual([]);
    await db.execute(sql`UPDATE playlists SET is_public = true WHERE uuid = ${list.uuid}`);
    await db.execute(sql`UPDATE gyms SET is_public = false WHERE uuid = ${home.uuid}`);
    expect(await read(home.uuid, viewer, 'HOME')).toEqual([]);
  });
});
