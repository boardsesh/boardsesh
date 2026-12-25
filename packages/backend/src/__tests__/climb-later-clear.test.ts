import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { climbLaterMutations } from '../graphql/resolvers/climb-later/mutations';
import {
  clearClimbLaterFixtures,
  clearList,
  ctxFor,
  entries,
  heart,
  listed,
  oldStoreSave,
  OWNER,
  preview,
  resetClimbLaterFixtures,
  save,
  storedFavorites,
  storedSaves,
  STRANGER,
  tick,
  tombstones,
  WALL_CLIMB,
} from './climb-later-fixtures';

// Integration tests (real DB) for "Clear list" and "Remove sent climbs" (#6002).
// They delete favourites a climber may have kept for years, so what goes is
// exactly what the confirm counted.

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';

beforeEach(async () => {
  await resetClimbLaterFixtures();
  await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
  await heart({ climbUuid: 'cl-a-old', angle: 25, at: MONDAY });
  await heart({ climbUuid: 'cl-b', at: MONDAY });
  await heart({ climbUuid: 'cl-t', boardType: 'tension', at: TUESDAY });
  await heart({ climbUuid: 'cl-a', at: MONDAY, userId: STRANGER });
  // Sent years before it was saved, under a duplicate's uuid.
  await tick({ uuid: 'cl-sent', climbUuid: 'cl-a-old', climbedAt: '2020-01-01T00:00:00.000Z' });
  await tick({ uuid: 'cl-tried', climbUuid: 'cl-b', climbedAt: TUESDAY, status: 'attempt' });
});
afterAll(clearClimbLaterFixtures);

describe('what the confirm counts', () => {
  it('is climbs, not rows, and the time of the newest to the microsecond', async () => {
    expect(await preview()).toEqual({ climbCount: 3, sentCount: 1, savedBefore: '2026-03-03T10:00:00.000000Z' });
    expect(await preview(STRANGER)).toMatchObject({ climbCount: 1, sentCount: 0 });
    await expect(preview(null)).rejects.toThrow(/Authentication required/);
  });

  it('is nothing for an empty list', async () => {
    await db.execute(sql`DELETE FROM user_favorites WHERE user_id = ${OWNER}`);
    expect(await preview()).toEqual({ climbCount: 0, sentCount: 0, savedBefore: null });
  });
});

describe('Remove sent climbs', () => {
  it('takes off the sent ones only, in every row, and says which', async () => {
    const { savedBefore } = await preview();
    expect(await clearList('SENT', savedBefore!)).toEqual(['cl-a']);
    expect(await storedFavorites()).toEqual(['kilter:cl-b:0', 'tension:cl-t:0']);
    expect(await tombstones()).toEqual(['kilter:cl-a-old:25', 'kilter:cl-a:40']);
    expect(await storedFavorites(STRANGER)).toEqual(['kilter:cl-a:0']);
  });

  it('goes by the logbook at that moment: a send taken back is not one', async () => {
    const { savedBefore } = await preview();
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE uuid = 'cl-sent'`);
    expect(await clearList('SENT', savedBefore!)).toEqual([]);
    expect(await listed()).toHaveLength(3);
  });
});

describe('Clear list', () => {
  it('takes off every climb counted, on every board, and nothing the second time', async () => {
    const { savedBefore } = await preview();
    expect(await clearList('ALL', savedBefore!)).toEqual(['cl-a', 'cl-b', 'cl-t']);
    expect(await storedFavorites()).toEqual([]);
    expect(await clearList('ALL', savedBefore!)).toEqual([]);
    expect(await listed(STRANGER)).toEqual(['cl-a']);
  });

  it('keeps a climb saved after the confirm opened, however soon', async () => {
    // Saved by the server's clock, which counts microseconds; a client's Date does not.
    await save({ climbUuid: 'cl-c' });
    const { climbCount, savedBefore } = await preview();
    expect(climbCount).toBe(4);
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle, created_at)
      SELECT user_id, 'moonboard', 'cl-m', 40, created_at + interval '1 microsecond'
      FROM user_favorites WHERE user_id = ${OWNER} AND climb_uuid = 'cl-c'
    `);
    expect(await clearList('ALL', savedBefore!)).toEqual(['cl-a', 'cl-b', 'cl-c', 'cl-t']);
    expect(await listed()).toEqual(['cl-m']);
  });

  it('keeps the whole climb when one of its hearts is newer', async () => {
    const { savedBefore } = await preview();
    await heart({ climbUuid: 'cl-a', angle: 50, at: '2026-03-04T10:00:00.000Z' });
    await clearList('ALL', savedBefore!);
    expect(await storedFavorites()).toEqual(['kilter:cl-a-old:25', 'kilter:cl-a:40', 'kilter:cl-a:50']);
  });

  it('leaves a climb the list hides, which no confirm counted', async () => {
    await heart({ climbUuid: WALL_CLIMB, boardType: 'spray', at: MONDAY });
    const { climbCount, savedBefore } = await preview();
    expect(climbCount).toBe(3);
    await clearList('ALL', savedBefore!);
    expect(await storedFavorites()).toEqual([`spray:${WALL_CLIMB}:0`]);
  });

  it('takes the climbs’ rows in the old store too', async () => {
    await oldStoreSave({ climbUuid: 'cl-a-old', savedAt: MONDAY });
    await oldStoreSave({ climbUuid: 'cl-c', savedAt: MONDAY });
    await clearList('ALL', (await preview()).savedBefore!);
    expect((await storedSaves()).map((row) => row.climb_uuid)).toEqual(['cl-c']);
  });
});

it('refuses an anonymous caller, a scope it does not know and a time without a zone', async () => {
  const badInput = { extensions: { code: 'BAD_USER_INPUT' } };
  await expect(clearList('ALL', TUESDAY, null)).rejects.toThrow(/Authentication required/);
  await expect(clearList('EVERYTHING' as 'ALL', TUESDAY)).rejects.toMatchObject(badInput);
  await expect(clearList('ALL', '2026-03-03T10:00:00')).rejects.toMatchObject(badInput);
  // Postgres would read the clock time and drop the offset.
  await expect(clearList('ALL', '2026-03-03T10:00:00+10:00')).rejects.toMatchObject(badInput);
  expect(await listed()).toHaveLength(3);
});

it('refuses the clear of a test build, whose confirm counted only its own few climbs', async () => {
  const before = await entries();
  await expect(
    climbLaterMutations.clearClimbLater(undefined, { savedBefore: '2030-01-01T00:00:00.000Z' }, ctxFor(OWNER)),
  ).rejects.toMatchObject({ extensions: { code: 'CLIENT_UPDATE_REQUIRED' } });
  expect(await entries()).toEqual(before);
});
