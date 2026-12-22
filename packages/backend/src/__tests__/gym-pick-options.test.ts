import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { db } from '../db/client';
import { GYM_INVENTORY_MAX_REFS } from '../graphql/resolvers/social/gym-inventory';
import {
  GYM_PICK_OPTIONS_SCAN,
  GYM_PICK_OPTIONS_SCAN_REFS,
  scanFloor,
} from '../graphql/resolvers/social/gym-pick-options';
import { resetGymPicksFlagForTests } from '../services/gym-picks-flag';
import { AUTHOR, board, climb, gym, options, playlist, type OptionsPage } from './helpers/gym-picks-world';

beforeEach(() => {
  resetGymPicksFlagForTests();
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks');
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymPicksFlagForTests();
});

const fitsOf = (page: OptionsPage) => page.options.map(({ playlist, fitCount }) => [playlist.uuid, fitCount]);

/** `count` public Kilter lists with no layout, each holding only `climbUuid`, named `${prefix} n`. */
async function bulkLists(count: number, prefix: string, climbUuid: string) {
  await db.execute(sql`
    WITH made AS (
      INSERT INTO playlists (uuid, name, board_type, layout_id, is_public)
      SELECT gen_random_uuid()::text, ${prefix} || ' ' || n, 'kilter', NULL, true FROM generate_series(1, ${count}) n
      RETURNING id
    ), owned AS (
      INSERT INTO playlist_ownership (playlist_id, user_id) SELECT id, ${AUTHOR} FROM made
    )
    INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle) SELECT id, ${climbUuid}, 40 FROM made
  `);
}

describe('gym pick options', () => {
  it('offers only public lists the save would take, newest first, with their fit', async () => {
    const home = await gym();
    const wall = await board(home.id);
    const token = randomUUID().slice(0, 8);
    const fits = await playlist([{ uuid: await climb() }, { uuid: await climb() }], { name: `Fits ${token}` });
    await playlist([{ uuid: await climb(), angle: 45 }], { name: `Steep ${token}` });
    await playlist([{ uuid: await climb() }], { isPublic: false, name: `Private ${token}` });
    await playlist([{ uuid: await climb(2) }], { layout: 2, name: `Other layout ${token}` });
    const page = await options(home.uuid, wall.uuid, token);
    expect(fitsOf(page)).toEqual([[fits.uuid, 2]]);
    expect(page.nextCursor).toBeNull();
  });

  it('skips newer lists with no climb on the board and keeps an older one that has some', async () => {
    const home = await gym();
    const wall = await board(home.id, { layout: 8 });
    const token = randomUUID().slice(0, 8);
    const older = await playlist([{ uuid: await climb(8) }], { layout: null, name: `Older ${token}` });
    const mixed = await playlist([{ uuid: await climb(1) }, { uuid: await climb(8) }], {
      layout: null,
      name: `Mixed ${token}`,
    });
    // Newer lists with no layout that hold climbs on another layout, or another size, or nothing.
    await playlist([{ uuid: await climb(1) }, { uuid: await climb(1) }], { layout: null, name: `Original ${token}` });
    await playlist([{ uuid: await climb(8, [9]) }], { layout: null, name: `Other size ${token}` });
    await playlist([], { layout: null, name: `Empty ${token}` });
    const page = await options(home.uuid, wall.uuid, token);
    expect(fitsOf(page)).toEqual([
      [mixed.uuid, 1],
      [older.uuid, 1],
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it('leaves out a list longer than a save takes, even when its climbs fit', async () => {
    const home = await gym();
    const wall = await board(home.id);
    const token = randomUUID().slice(0, 8);
    const long = await playlist([{ uuid: await climb() }], { name: `Long ${token}` });
    await db.execute(sql`INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle)
      SELECT ${long.id}::bigint, gen_random_uuid()::text, 40 FROM generate_series(1, ${GYM_INVENTORY_MAX_REFS})`);
    expect((await options(home.uuid, wall.uuid, token)).options).toEqual([]);
  });

  it('reads a bounded number of lists per page and hands back a cursor past them', async () => {
    const home = await gym();
    const wall = await board(home.id);
    const token = randomUUID().slice(0, 8);
    const fits = await playlist([{ uuid: await climb() }], { name: `Old fit ${token}` });
    await bulkLists(GYM_PICK_OPTIONS_SCAN, `Miss ${token}`, await climb(2));
    const first = await options(home.uuid, wall.uuid, token);
    expect(first.options).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
    const second = await options(home.uuid, wall.uuid, token, first.nextCursor);
    expect(fitsOf(second)).toEqual([[fits.uuid, 1]]);
    expect(second.nextCursor).toBeNull();
  });

  it('stops a page once the lists it read hold more climbs than one request probes', async () => {
    const home = await gym();
    const wall = await board(home.id);
    const token = randomUUID().slice(0, 8);
    const fits = await playlist([{ uuid: await climb() }], { name: `Old fit ${token}` });
    for (const name of ['Long miss A', 'Long miss B']) {
      const long = await playlist([], { name: `${name} ${token}` });
      await db.execute(sql`INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle)
        SELECT ${long.id}::bigint, gen_random_uuid()::text, 40
        FROM generate_series(1, ${Math.ceil(GYM_PICK_OPTIONS_SCAN_REFS * 0.75)})`);
    }
    const first = await options(home.uuid, wall.uuid, token);
    expect(first.options).toEqual([]);
    const second = await options(home.uuid, wall.uuid, token, first.nextCursor);
    expect(fitsOf(second)).toEqual([[fits.uuid, 1]]);
    expect(second.nextCursor).toBeNull();
  });

  it('always reads the newest list, and skips the probe cost of one over the cap', () => {
    const big = GYM_PICK_OPTIONS_SCAN_REFS;
    expect(
      scanFloor([
        { id: 9n, refs: big },
        { id: 8n, refs: 1 },
      ]),
    ).toBe(9n);
    expect(
      scanFloor([
        { id: 9n, refs: big + 1 },
        { id: 8n, refs: big },
        { id: 7n, refs: 1 },
      ]),
    ).toBe(8n);
    expect(scanFloor([{ id: 9n, refs: 3 }])).toBeNull();
    expect(scanFloor([])).toBeNull();
  });

  it('pages 20 fitting lists at a time', async () => {
    const home = await gym();
    const wall = await board(home.id);
    const token = randomUUID().slice(0, 8);
    await bulkLists(21, `Fit ${token}`, await climb());
    const first = await options(home.uuid, wall.uuid, token);
    expect(first.options).toHaveLength(20);
    const second = await options(home.uuid, wall.uuid, token, first.nextCursor);
    expect(second.options).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const seen = new Set([...first.options, ...second.options].map((option) => option.playlist.uuid));
    expect(seen.size).toBe(21);
  });
});
