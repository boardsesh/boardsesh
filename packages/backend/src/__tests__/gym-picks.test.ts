import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { rowsFromResult } from '@boardsesh/db/client';
import { db } from '../db/client';
import { gymPicksMutations, gymPicksQueries } from '../graphql/resolvers/social/gym-picks';
import { moveGymPicksToMergedBoard } from '../graphql/resolvers/social/gym-picks-board-merge';
import { resetGymPicksFlagForTests } from '../services/gym-picks-flag';
import {
  AUTHOR,
  board,
  climb,
  code,
  ctx,
  EDITOR,
  gym,
  OWNER,
  options,
  type PickAnswer,
  playlist,
  read,
  save,
  STRANGER,
  world,
} from './helpers/gym-picks-world';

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
      // Climbers never pay for the fit check: the save already made it.
      expect(picks[1]).toMatchObject({
        board: { uuid: wall.uuid },
        playlist: { name: 'Intro list', climbCount: 2 },
        fitCount: null,
        angle: null,
        isVisibleToClimbers: true,
      });
    }
    expect((await read(home.uuid, OWNER))[1]).toMatchObject({ fitCount: 2, angle: 40 });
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

  it('serializes concurrent saves: one whole list wins, never a mix of both', async () => {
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

  it('keeps showing climbers a pick that stopped fitting, and shows staff its fit of 0', async () => {
    const { home, wall, list } = await world();
    await save(home.uuid, [{ boardUuid: wall.uuid, playlistUuid: list.uuid }]);
    await db.execute(sql`UPDATE user_boards SET angle = 45 WHERE id = ${wall.id}`);
    expect(await read(home.uuid)).toMatchObject([{ fitCount: null, angle: null }]);
    expect(await read(home.uuid, OWNER)).toMatchObject([{ fitCount: 0, angle: null }]);
  });

  it('takes any number of picks up to 50 per gym, and refuses the same list twice on one board', async () => {
    const home = await gym();
    const walls = await Promise.all([0, 1].map(() => board(home.id)));
    const lists = await Promise.all(Array.from({ length: 26 }, async () => playlist([{ uuid: await climb() }])));
    const onBoth = walls.flatMap((wall) => lists.map((list) => ({ boardUuid: wall.uuid, playlistUuid: list.uuid })));
    // Seven on one board was over the old caps (2 per board, 6 per gym); there are none now.
    expect(await save(home.uuid, onBoth.slice(0, 7))).toHaveLength(7);
    expect(await save(home.uuid, onBoth.slice(0, 50))).toHaveLength(50);
    expect(await read(home.uuid)).toHaveLength(50);
    await expect(save(home.uuid, onBoth.slice(0, 51))).rejects.toEqual(code('GYM_PICKS_LIMIT'));
    await expect(save(home.uuid, [onBoth[0], onBoth[0]])).rejects.toEqual(code('BAD_USER_INPUT'));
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

  describe('when a staff member and the author of a picked list block each other', () => {
    const block = (blockerId: string, blockedId: string) =>
      db.execute(sql`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (${blockerId}, ${blockedId})`);
    const uuids = (picks: PickAnswer[]) => picks.map(({ playlist }) => playlist.uuid);
    afterEach(() => db.execute(sql`DELETE FROM user_blocks`));

    /** The author's list picked between two of the owner's. */
    async function pickedBetween() {
      const { home, wall, list } = await world();
      const own = async (name: string) => playlist([{ uuid: await climb() }], { owner: OWNER, name });
      const [first, last] = [await own('First'), await own('Last')];
      const pick = (chosen: { uuid: string }) => ({ boardUuid: wall.uuid, playlistUuid: chosen.uuid });
      await save(home.uuid, [first, list, last].map(pick));
      return { home, wall, list, first, last, own, pick };
    }

    it.each([
      ['the staff member blocked', OWNER, AUTHOR],
      ['the author blocked', AUTHOR, OWNER],
    ])(
      'keeps it for climbers, in its place, through a save that cannot show it (%s)',
      async (_who, blocker, blocked) => {
        const { home, list, first, last, own, pick } = await pickedBetween();
        await block(blocker, blocked);
        expect(uuids(await read(home.uuid, OWNER))).toEqual([first.uuid, last.uuid]);
        const added = await own('Added');
        const saved = await save(home.uuid, [last, first, added].map(pick));
        expect(uuids(saved)).toEqual([last.uuid, first.uuid, added.uuid]);
        for (const viewer of [STRANGER, null]) {
          expect(uuids(await read(home.uuid, viewer))).toEqual([last.uuid, list.uuid, first.uuid, added.uuid]);
        }
        // Taking every pick they can see away takes only those.
        expect(await save(home.uuid, [])).toEqual([]);
        expect(uuids(await read(home.uuid))).toEqual([list.uuid]);
      },
    );

    it('takes an editor opened before the block as it is, without doubling the list', async () => {
      const { home, list, first, pick } = await pickedBetween();
      await block(OWNER, AUTHOR);
      await save(home.uuid, [list, first].map(pick));
      expect(uuids(await read(home.uuid))).toEqual([list.uuid, first.uuid]);
    });

    it('still lets another staff member remove it', async () => {
      const { home, first, last, pick } = await pickedBetween();
      await db.execute(sql`INSERT INTO gym_members (gym_id, user_id, role) VALUES (${home.id}, ${EDITOR}, 'editor')`);
      await block(OWNER, AUTHOR);
      await save(home.uuid, [first, last].map(pick), EDITOR);
      expect(uuids(await read(home.uuid))).toEqual([first.uuid, last.uuid]);
    });

    it('does not keep it past its board', async () => {
      const { home, wall } = await pickedBetween();
      await block(OWNER, AUTHOR);
      await db.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${wall.id}`);
      await save(home.uuid, []);
      const left = await db.execute(sql`SELECT 1 FROM gym_featured_playlists WHERE gym_id = ${home.id}`);
      expect(rowsFromResult(left)).toEqual([]);
    });

    it('does not keep a list its author has hidden from everyone', async () => {
      const { home, list, first, pick } = await pickedBetween();
      await block(OWNER, AUTHOR);
      await db.execute(sql`UPDATE playlists SET is_public = false WHERE id = ${list.id}`);
      await save(home.uuid, [first].map(pick));
      await db.execute(sql`UPDATE playlists SET is_public = true WHERE id = ${list.id}`);
      expect(uuids(await read(home.uuid))).toEqual([first.uuid]);
    });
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
