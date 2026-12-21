import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { rowsFromResult } from '@boardsesh/db/client';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { gymPicksMutations, gymPicksQueries } from '../graphql/resolvers/social/gym-picks';
import { moveGymPicksToMergedBoard } from '../graphql/resolvers/social/gym-picks-board-merge';
import { resetGymPicksFlagForTests } from '../services/gym-picks-flag';

const OWNER = 'gym-picks-owner';
const AUTHOR = 'gym-picks-author';
const STRANGER = 'gym-picks-stranger';
const EDITOR = 'gym-picks-editor';
const ctx = (userId: string | null = OWNER): ConnectionContext =>
  (userId
    ? { isAuthenticated: true, userId, connectionId: randomUUID() }
    : { isAuthenticated: false, connectionId: randomUUID() }) as ConnectionContext;

type Picked = { position: number; fitCount: number; angle: number | null; isVisibleToClimbers: boolean };
type PickAnswer = Picked & { board: { uuid: string }; playlist: { uuid: string; name: string; climbCount: number } };

async function gym() {
  for (const user of [OWNER, AUTHOR, STRANGER, EDITOR]) {
    await db.execute(sql`INSERT INTO users (id, email, name) VALUES (${user}, ${user + '@test.invalid'}, ${user})
      ON CONFLICT (id) DO NOTHING`);
  }
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO gyms (uuid, name, slug, owner_id) VALUES (${uuid}, 'Picks gym', ${uuid}, ${OWNER}) RETURNING id`),
  );
  return { id: Number(created.id), uuid };
}

async function board(gymId: number, { type = 'kilter', layout = 1, angle = 40, adjustable = false } = {}) {
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, gym_id,
      is_public, angle, is_angle_adjustable)
    VALUES (${uuid}, ${uuid}, ${OWNER}, ${type}, ${layout}, ${type === 'spray' ? layout : 8},
      '1,2', 'Picks board', ${gymId}, true, ${angle}, ${adjustable}) RETURNING id`),
  );
  return { id: Number(created.id), uuid };
}

async function climb(layout = 1, sizes = [8]) {
  const uuid = randomUUID();
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, frames, is_listed, is_draft, compatible_size_ids, required_set_ids)
    VALUES (${uuid}, 'kilter', ${layout}, 'p1r1', true, false, ${sql.raw(`ARRAY[${sizes.join(',')}]::int[]`)}, ARRAY[1])
  `);
  return uuid;
}

async function playlist(
  climbs: { uuid: string; angle?: number }[],
  { owner = AUTHOR, isPublic = true, layout = 1 as number | null, name = 'Intro list' } = {},
) {
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO playlists (uuid, name, board_type, layout_id, is_public)
    VALUES (${uuid}, ${name}, 'kilter', ${layout}, ${isPublic}) RETURNING id
  `),
  );
  await db.execute(sql`INSERT INTO playlist_ownership (playlist_id, user_id) VALUES (${created.id}, ${owner})`);
  for (const entry of climbs) {
    await db.execute(sql`INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle)
      VALUES (${created.id}, ${entry.uuid}, ${entry.angle ?? 40})`);
  }
  return { id: created.id, uuid };
}

/** A gym with one 40° Kilter board and a public list of two climbs that light on it. */
async function world() {
  const home = await gym();
  const wall = await board(home.id);
  const list = await playlist([{ uuid: await climb() }, { uuid: await climb() }]);
  return { home, wall, list };
}

const save = (gymUuid: string, picks: { boardUuid: string; playlistUuid: string }[], userId: string = OWNER) =>
  gymPicksMutations.setGymPicks(null, { input: { gymUuid, picks } }, ctx(userId)) as Promise<PickAnswer[]>;
const read = (gymUuid: string, userId: string | null = STRANGER) =>
  gymPicksQueries.gymPicks(null, { gymUuid }, ctx(userId)) as Promise<PickAnswer[]>;
const options = (gymUuid: string, boardUuid: string, search?: string) =>
  gymPicksQueries.gymPickOptions(null, { input: { gymUuid, boardUuid, search } }, ctx());
const code = (code: string) => expect.objectContaining({ extensions: expect.objectContaining({ code }) });

beforeEach(() => {
  resetGymPicksFlagForTests();
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks');
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymPicksFlagForTests();
});

describe('gym picks', () => {
  it('saves picks in the order sent and shows them to climbers, signed out included', async () => {
    const { home, wall, list } = await world();
    const second = await playlist([{ uuid: await climb() }], { name: 'Warm-up' });
    const saved = await save(home.uuid, [
      { boardUuid: wall.uuid, playlistUuid: second.uuid },
      { boardUuid: wall.uuid, playlistUuid: list.uuid },
    ]);
    expect(saved.map(({ playlist, position }) => [playlist.uuid, position])).toEqual([
      [second.uuid, 0],
      [list.uuid, 1],
    ]);
    for (const viewer of [STRANGER, null]) {
      const picks = await read(home.uuid, viewer);
      expect(picks.map(({ playlist }) => playlist.uuid)).toEqual([second.uuid, list.uuid]);
      expect(picks[1]).toMatchObject({
        board: { uuid: wall.uuid },
        playlist: { name: 'Intro list', climbCount: 2 },
        fitCount: 2,
        angle: 40,
        isVisibleToClimbers: true,
      });
    }
    const reordered = await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }]);
    expect(reordered.map(({ playlist }) => playlist.uuid)).toEqual([list.uuid]);
    expect(await save(home.uuid, [])).toEqual([]);
    expect(await read(home.uuid)).toEqual([]);
  });

  it('lets only gym staff with the gym-picks flag pick lists', async () => {
    const { home, wall, list } = await world();
    const pick = [{ boardUuid: wall.uuid, playlistUuid: list.uuid }];
    await expect(save(home.uuid, pick, STRANGER)).rejects.toEqual(code('FORBIDDEN'));
    await expect(
      gymPicksQueries.gymPickOptions(null, { input: { gymUuid: home.uuid, boardUuid: wall.uuid } }, ctx(STRANGER)),
    ).rejects.toEqual(code('FORBIDDEN'));
    await expect(
      gymPicksMutations.setGymPicks(null, { input: { gymUuid: home.uuid, picks: pick } }, ctx(null)),
    ).rejects.toEqual(code('UNAUTHENTICATED'));

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks=false');
    resetGymPicksFlagForTests();
    await expect(save(home.uuid, pick)).rejects.toEqual(code('GYM_PICKS_CLOSED'));
    await expect(options(home.uuid, wall.uuid)).rejects.toEqual(code('GYM_PICKS_CLOSED'));

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks');
    resetGymPicksFlagForTests();
    await save(home.uuid, pick);
    // The read stays open with the flag off, so a gym keeps its picks.
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'gym-picks=false');
    resetGymPicksFlagForTests();
    expect(await read(home.uuid)).toHaveLength(1);
  });

  it('lets a gym editor pick lists, and stops them once their access is removed', async () => {
    const { home, wall, list } = await world();
    const pick = [{ boardUuid: wall.uuid, playlistUuid: list.uuid }];
    await db.execute(sql`INSERT INTO gym_members (gym_id, user_id, role) VALUES (${home.id}, ${EDITOR}, 'editor')`);
    expect(await save(home.uuid, pick, EDITOR)).toHaveLength(1);
    await db.execute(sql`DELETE FROM gym_members WHERE gym_id = ${home.id} AND user_id = ${EDITOR}`);
    await expect(save(home.uuid, [], EDITOR)).rejects.toEqual(code('FORBIDDEN'));
    expect(await read(home.uuid)).toHaveLength(1);
  });

  it('serializes concurrent saves: one whole list wins, never a mix over the caps', async () => {
    const home = await gym();
    const walls = await Promise.all([0, 1, 2, 3, 4, 5].map(() => board(home.id)));
    const lists = await Promise.all([0, 1, 2, 3, 4, 5].map(async () => playlist([{ uuid: await climb() }])));
    const first = lists.map((list, index) => ({ boardUuid: walls[index].uuid, playlistUuid: list.uuid }));
    const second = [...first].reverse();
    await db.execute(sql`INSERT INTO gym_members (gym_id, user_id, role) VALUES (${home.id}, ${EDITOR}, 'editor')`);
    const results = await Promise.allSettled([save(home.uuid, first), save(home.uuid, second, EDITOR)]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toEqual(code('TEMPORARILY_UNAVAILABLE'));
      }
    }
    const stored = (await read(home.uuid)).map(({ board, playlist }) => ({
      boardUuid: board.uuid,
      playlistUuid: playlist.uuid,
    }));
    expect([first, second]).toContainEqual(stored);
  });

  it('adds only lists public to a signed-out climber, and never reveals one the staffer cannot see', async () => {
    const { home, wall } = await world();
    const own = await playlist([{ uuid: await climb() }], { owner: OWNER, isPublic: false });
    const hidden = await playlist([{ uuid: await climb() }], { isPublic: false });
    await expect(save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: own.uuid }])).rejects.toEqual(
      code('PLAYLIST_NOT_PUBLIC'),
    );
    await expect(save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: hidden.uuid }])).rejects.toEqual(
      code('PLAYLIST_NOT_FOUND'),
    );
    await expect(save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: randomUUID() }])).rejects.toEqual(
      code('PLAYLIST_NOT_FOUND'),
    );
  });

  it('refuses a list with no climb that lights on the board, and counts a partial fit', async () => {
    const { home, wall } = await world();
    const otherLayout = await playlist([{ uuid: await climb(2) }], { layout: 2 });
    const wrongSize = await playlist([{ uuid: await climb(1, [9]) }]);
    const wrongAngle = await playlist([{ uuid: await climb(), angle: 45 }]);
    for (const list of [otherLayout, wrongSize, wrongAngle]) {
      await expect(save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }])).rejects.toEqual(
        code('PLAYLIST_DOES_NOT_FIT'),
      );
    }
    const partial = await playlist([{ uuid: await climb() }, { uuid: await climb(1, [9]) }, { uuid: await climb() }], {
      layout: null,
    });
    const [pick] = await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: partial.uuid }]);
    expect(pick).toMatchObject({ fitCount: 2, angle: 40, playlist: { climbCount: 3 } });
  });

  it('names the one shared angle on an adjustable board, and none when the fitting climbs are mixed', async () => {
    const home = await gym();
    const adjustable = await board(home.id, { adjustable: true });
    const single = await playlist([
      { uuid: await climb(), angle: 25 },
      { uuid: await climb(), angle: 25 },
    ]);
    const mixed = await playlist([
      { uuid: await climb(), angle: 25 },
      { uuid: await climb(), angle: 45 },
    ]);
    const picks = await save(home.uuid, [
      { boardUuid: adjustable.uuid, playlistUuid: single.uuid },
      { boardUuid: adjustable.uuid, playlistUuid: mixed.uuid },
    ]);
    expect(picks.map(({ fitCount, angle }) => ({ fitCount, angle }))).toEqual([
      { fitCount: 2, angle: 25 },
      { fitCount: 2, angle: null },
    ]);
  });

  it('caps picks at 2 per board and 6 per gym, and refuses the same list twice on one board', async () => {
    const home = await gym();
    const walls = await Promise.all([0, 1, 2, 3].map(() => board(home.id)));
    const lists = await Promise.all([0, 1, 2, 3, 4, 5, 6].map(async () => playlist([{ uuid: await climb() }])));
    const crowded = lists.slice(0, 3).map((list) => ({ boardUuid: walls[0].uuid, playlistUuid: list.uuid }));
    await expect(save(home.uuid, crowded)).rejects.toEqual(code('GYM_PICKS_LIMIT'));
    const seven = lists.map((list, index) => ({ boardUuid: walls[index % 4].uuid, playlistUuid: list.uuid }));
    await expect(save(home.uuid, seven)).rejects.toEqual(code('GYM_PICKS_LIMIT'));
    const twice = [crowded[0], crowded[0]];
    await expect(save(home.uuid, twice)).rejects.toEqual(code('BAD_USER_INPUT'));
    expect(await save(home.uuid, seven.slice(0, 6))).toHaveLength(6);
  });

  it('refuses a spray wall and a board at another gym', async () => {
    const { home, list } = await world();
    const elsewhere = await gym();
    const foreign = await board(elsewhere.id);
    const spray = await board(home.id, { type: 'spray', layout: 900_001 });
    for (const target of [foreign, spray]) {
      await expect(save(home.uuid, [{ boardUuid: target.uuid, playlistUuid: list.uuid }])).rejects.toEqual(
        code('NOT_FOUND'),
      );
    }
  });

  it('keeps a list made private later: staff see it as hidden, climbers do not get it', async () => {
    const { home, wall, list } = await world();
    const other = await playlist([{ uuid: await climb() }], { owner: OWNER, name: 'Staff list' });
    await save(home.uuid, [
      { boardUuid: wall.uuid, playlistUuid: list.uuid },
      { boardUuid: wall.uuid, playlistUuid: other.uuid },
    ]);
    await db.execute(sql`UPDATE playlists SET is_public = false WHERE id = ${other.id}`);
    expect((await read(home.uuid)).map(({ playlist }) => playlist.uuid)).toEqual([list.uuid]);
    const staff = await read(home.uuid, OWNER);
    expect(staff.map(({ playlist, isVisibleToClimbers }) => [playlist.uuid, isVisibleToClimbers])).toEqual([
      [list.uuid, true],
      [other.uuid, false],
    ]);
    // Saving again (reordered) keeps the now-private list; adding it fresh elsewhere would not.
    const resaved = await save(home.uuid, [
      { boardUuid: wall.uuid, playlistUuid: other.uuid },
      { boardUuid: wall.uuid, playlistUuid: list.uuid },
    ]);
    expect(resaved.map(({ playlist }) => playlist.uuid)).toEqual([other.uuid, list.uuid]);
    const second = await board(home.id);
    await expect(save(home.uuid, [{ boardUuid: second.uuid, playlistUuid: other.uuid }])).rejects.toEqual(
      code('PLAYLIST_NOT_PUBLIC'),
    );
  });

  it('drops a pick whose board was deleted or left the gym, and the next save clears the row', async () => {
    const { home, wall, list } = await world();
    const moved = await board(home.id);
    const other = await playlist([{ uuid: await climb() }]);
    await save(home.uuid, [
      { boardUuid: wall.uuid, playlistUuid: list.uuid },
      { boardUuid: moved.uuid, playlistUuid: other.uuid },
    ]);
    await db.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${wall.id}`);
    await db.execute(sql`UPDATE user_boards SET gym_id = NULL WHERE id = ${moved.id}`);
    for (const viewer of [STRANGER, OWNER]) {
      expect(await read(home.uuid, viewer)).toEqual([]);
    }
    await save(home.uuid, []);
    const [{ count }] = rowsFromResult<{ count: number }>(
      await db.execute(sql`SELECT count(*)::int AS count FROM gym_featured_playlists WHERE gym_id = ${home.id}`),
    );
    expect(count).toBe(0);
  });

  it('hides picks of a private gym from climbers and of a now-unlisted board from strangers', async () => {
    const { home, wall, list } = await world();
    await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }]);
    await db.execute(sql`UPDATE user_boards SET is_unlisted = true WHERE id = ${wall.id}`);
    expect(await read(home.uuid)).toEqual([]);
    expect(await read(home.uuid, OWNER)).toMatchObject([{ isVisibleToClimbers: false }]);
    await db.execute(sql`UPDATE user_boards SET is_unlisted = false WHERE id = ${wall.id}`);
    await db.execute(sql`UPDATE gyms SET is_public = false WHERE id = ${home.id}`);
    expect(await read(home.uuid)).toEqual([]);
    expect(await read(randomUUID())).toEqual([]);
  });

  it('offers public lists that match the board, newest first, with their fit', async () => {
    const { home, wall } = await world();
    const token = randomUUID().slice(0, 8);
    const fits = await playlist([{ uuid: await climb() }, { uuid: await climb() }], { name: `Fits ${token}` });
    const noFit = await playlist([{ uuid: await climb(), angle: 45 }], { name: `Steep ${token}` });
    await playlist([{ uuid: await climb() }], { isPublic: false, name: `Private ${token}` });
    await playlist([{ uuid: await climb(2) }], { layout: 2, name: `Other layout ${token}` });
    const page = await options(home.uuid, wall.uuid, token);
    expect(page.options.map(({ playlist, fitCount }) => [playlist.uuid, fitCount])).toEqual([
      [noFit.uuid, 0],
      [fits.uuid, 2],
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it('moves picks to the surviving board when duplicate boards merge', async () => {
    const { home, wall, list } = await world();
    const duplicate = await board(home.id);
    const extra = await playlist([{ uuid: await climb() }]);
    await save(home.uuid, [
      { boardUuid: duplicate.uuid, playlistUuid: extra.uuid },
      { boardUuid: wall.uuid, playlistUuid: list.uuid },
      { boardUuid: duplicate.uuid, playlistUuid: list.uuid },
    ]);
    await db.transaction((tx) => moveGymPicksToMergedBoard(tx, home.id, [duplicate.id], wall.id));
    const rows = rowsFromResult<{ boardId: number; playlistId: string; position: number }>(
      await db.execute(sql`SELECT board_id::int AS "boardId", playlist_id::text AS "playlistId", position
        FROM gym_featured_playlists WHERE gym_id = ${home.id} ORDER BY position`),
    );
    expect(rows).toEqual([
      { boardId: wall.id, playlistId: String(extra.id), position: 0 },
      { boardId: wall.id, playlistId: String(list.id), position: 1 },
    ]);
  });
});
