import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { deleteClimbReferenceRows } from '../graphql/resolvers/climbs/climb-cleanup';
import { climbLaterMutations } from '../graphql/resolvers/climb-later/mutations';
import { favoriteMutations } from '../graphql/resolvers/favorites/mutations';
import {
  clearClimbLaterFixtures,
  ctxFor,
  heart,
  listed,
  oldRemove,
  oldSave,
  oldStoreSave,
  OWNER,
  resetClimbLaterFixtures,
  save,
  seedClimb,
  storedFavorites,
  storedSaves,
  STRANGER,
  tombstones,
  unsave,
  WALL_CLIMB,
} from './climb-later-fixtures';

// Integration tests (real DB) for the writes behind Climb later (#6002): the
// favourite's own, and the ones test builds sent before the two became one. A
// phone queues them offline, so they arrive late, twice and out of order.

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

describe('taking a climb off', () => {
  const takeOff = {
    removeFavorite: (climbUuid: string) => unsave({ climbUuid }),
    removeClimbLater: (climbUuid: string) => oldRemove({ climbUuid }),
    // The heart of a store app from before removeFavorite.
    toggleFavorite: (climbUuid: string) =>
      favoriteMutations.toggleFavorite(undefined, { input: { climbUuid } }, ctxFor(OWNER)),
  };

  it.each(Object.keys(takeOff) as Array<keyof typeof takeOff>)(
    '%s takes every angle and duplicate, each with its own tombstone',
    async (operation) => {
      await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
      await heart({ climbUuid: 'cl-a', angle: 25, at: TUESDAY });
      await heart({ climbUuid: 'cl-a-old', angle: 0, at: MONDAY });
      await heart({ climbUuid: 'cl-b', at: MONDAY });

      await takeOff[operation]('cl-a');
      expect(await listed()).toEqual(['cl-b']);
      expect(await storedFavorites()).toEqual(['kilter:cl-b:0']);
      expect(await tombstones()).toEqual(['kilter:cl-a-old:0', 'kilter:cl-a:25', 'kilter:cl-a:40']);
    },
  );

  it('works by a duplicate’s uuid, twice, and without a board', async () => {
    await heart({ climbUuid: 'cl-a', at: MONDAY });
    await unsave({ climbUuid: 'cl-a-old' });
    await unsave({ climbUuid: 'cl-a-old' });
    expect(await storedFavorites()).toEqual([]);
    expect(await tombstones()).toEqual(['kilter:cl-a:0']);

    await heart({ climbUuid: 'cl-a-old', at: MONDAY });
    await favoriteMutations.removeFavorite(undefined, { input: { climbUuid: 'cl-a' } }, ctxFor(OWNER));
    expect(await storedFavorites()).toEqual([]);
  });

  it('follows a MoonBoard chain of duplicates, and takes off one whose chain never ends', async () => {
    await seedClimb('cl-loop-1', 'moonboard', 2, 'moony');
    await seedClimb('cl-loop-2', 'moonboard', 2, 'moony');
    await db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', 'cl-loop-1', 'cl-loop-2', 'test'), ('moonboard', 'cl-loop-2', 'cl-loop-1', 'test')
    `);
    await heart({ climbUuid: 'cl-m-oldest', boardType: 'moonboard', at: MONDAY });
    await heart({ climbUuid: 'cl-loop-1', boardType: 'moonboard', at: MONDAY });

    await unsave({ climbUuid: 'cl-m', boardType: 'moonboard' });
    await unsave({ climbUuid: 'cl-loop-1', boardType: 'moonboard' });
    expect(await storedFavorites()).toEqual([]);
  });

  it('leaves another climber’s alone', async () => {
    await heart({ climbUuid: 'cl-a', at: MONDAY });
    await heart({ climbUuid: 'cl-a', at: MONDAY, userId: STRANGER });
    await unsave({ climbUuid: 'cl-a' });
    expect(await listed(STRANGER)).toEqual(['cl-a']);
  });

  it('takes its row in the old store too, so copying that again cannot bring it back', async () => {
    await heart({ climbUuid: 'cl-a', at: MONDAY });
    await oldStoreSave({ climbUuid: 'cl-a-old', savedAt: MONDAY });
    await oldStoreSave({ climbUuid: 'cl-b', savedAt: MONDAY });
    await unsave({ climbUuid: 'cl-a' });
    expect((await storedSaves()).map((row) => row.climb_uuid)).toEqual(['cl-b']);
    // Which also tells the test builds that still hold it.
    expect(await tombstones('user_climb_later')).toEqual(['kilter:cl-a-old']);
  });
});

describe('saving a climb that is on the list', () => {
  it.each(['addFavorite', 'addClimbLater'])('keeps its first time, angle and place, by %s', async (mutation) => {
    await heart({ climbUuid: 'cl-a', angle: 25, at: MONDAY });
    await heart({ climbUuid: 'cl-b', angle: 25, at: TUESDAY });
    for (const angle of [25, 40]) {
      await (mutation === 'addFavorite' ? save({ climbUuid: 'cl-a', angle }) : oldSave({ climbUuid: 'cl-a', angle }));
    }
    const rows = await db.execute(sql`
      SELECT angle, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS saved_at
      FROM user_favorites WHERE user_id = ${OWNER} AND climb_uuid = 'cl-a'
    `);
    expect([...rows]).toEqual([{ angle: 25, saved_at: MONDAY }]);
    expect(await listed()).toEqual(['cl-b', 'cl-a']);
  });
});

describe('two phones', () => {
  it('leaves one favourite when both save the climb, whichever way each says it', async () => {
    await Promise.all([
      save({ climbUuid: 'cl-a', angle: 40 }),
      save({ climbUuid: 'cl-a', angle: 25 }),
      oldSave({ climbUuid: 'cl-a', angle: 30 }),
    ]);
    expect(await storedFavorites()).toHaveLength(1);
    expect(await listed()).toEqual(['cl-a']);
  });

  it('ends on the last write to arrive, and a save delivered twice adds nothing', async () => {
    await save({ climbUuid: 'cl-a', angle: 40 });
    await unsave({ climbUuid: 'cl-a' });
    await save({ climbUuid: 'cl-a', angle: 40 });
    await save({ climbUuid: 'cl-a', angle: 40 });
    expect(await storedFavorites()).toEqual(['kilter:cl-a:40']);
  });
});

describe('the writes a test build queued', () => {
  it('land in favourites, without the mirror or the time', async () => {
    const before = Date.now();
    await expect(oldSave({ climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: MONDAY })).resolves.toBe(true);
    await expect(oldSave({ climbUuid: 'cl-b' })).resolves.toBe(true);
    expect(await storedFavorites()).toEqual(['kilter:cl-a:25', 'kilter:cl-b:0']);
    expect(await storedSaves()).toEqual([]);
    const [row] = (await db.execute(sql`
      SELECT min(extract(epoch FROM created_at) * 1000) AS saved FROM user_favorites WHERE user_id = ${OWNER}
    `)) as unknown as Array<{ saved: string }>;
    // A minute, because the database has a clock of its own.
    expect(Number(row?.saved)).toBeGreaterThan(before - 60_000);
  });

  it('take a climb off whenever it was saved', async () => {
    await save({ climbUuid: 'cl-a' });
    await expect(oldRemove({ climbUuid: 'cl-a', savedAt: MONDAY })).resolves.toBe(true);
    expect(await storedFavorites()).toEqual([]);
  });

  it('refuse a spray climb that is gone with CLIMB_NOT_FOUND', async () => {
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${WALL_CLIMB}`);
    const gone = { extensions: { code: 'CLIMB_NOT_FOUND' } };
    await expect(oldSave({ climbUuid: WALL_CLIMB, boardType: 'spray' })).rejects.toMatchObject(gone);
    expect(await storedFavorites()).toEqual([]);
  });

  it('refuse an anonymous caller, and bad input with the code that drops a queued write', async () => {
    const input = { boardType: 'kilter', climbUuid: 'cl-a' };
    const badInput = { extensions: { code: 'BAD_USER_INPUT' } };
    await expect(climbLaterMutations.addClimbLater(undefined, { input }, ctxFor(null))).rejects.toThrow(
      /Authentication required/,
    );
    await expect(oldSave({ climbUuid: 'cl-a', boardType: 'nope' })).rejects.toMatchObject(badInput);
    await expect(oldSave({ climbUuid: 'cl-a', savedAt: '2015-12-31T23:59:59.999Z' })).rejects.toMatchObject(badInput);
    await expect(oldRemove({ climbUuid: 'cl-a', savedAt: 'yesterday' })).rejects.toMatchObject(badInput);
    expect(await storedFavorites()).toEqual([]);
  });

  it('allow 120 saves a minute', async () => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await oldSave({ climbUuid: 'cl-a' });
    }
    await expect(oldSave({ climbUuid: 'cl-a' })).rejects.toThrow(/rate limit/i);
  });
});

it('drops the favourites of a climb that is deleted, with a tombstone for each climber', async () => {
  await save({ climbUuid: WALL_CLIMB, boardType: 'spray' });
  await save({ climbUuid: WALL_CLIMB, boardType: 'spray' }, STRANGER);
  await save({ climbUuid: 'cl-a' });

  await db.transaction((tx) => deleteClimbReferenceRows(tx, 'spray', WALL_CLIMB));

  expect(await storedFavorites()).toEqual(['kilter:cl-a:0']);
  expect(await tombstones('user_favorites', OWNER)).toEqual([`spray:${WALL_CLIMB}:0`]);
  expect(await tombstones('user_favorites', STRANGER)).toEqual([`spray:${WALL_CLIMB}:0`]);
});
