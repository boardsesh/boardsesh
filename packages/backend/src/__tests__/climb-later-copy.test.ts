import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import {
  clearClimbLaterFixtures,
  clearList,
  entries,
  heart,
  oldStoreSave,
  OWNER,
  preview,
  resetClimbLaterFixtures,
  storedFavorites,
  storedSaves,
  STRANGER,
  tombstones,
  unsave,
} from './climb-later-fixtures';

// Migrations 0411 and 0412 (real DB): the climbs saved before Climb later became
// the climber's favourites are copied into them, and once more after the deploy.

const readMigration = (name: string) =>
  readFileSync(new URL(`../../../db/drizzle/${name}.sql`, import.meta.url), 'utf8');
const FIRST_COPY = readMigration('0411_climb_later_to_favorites');
const COPY_AFTER_DEPLOY = readMigration('0412_climb_later_copy_after_deploy');
const runCopy = () => db.execute(sql.raw(FIRST_COPY));
const runCopyAgain = () => db.execute(sql.raw(COPY_AFTER_DEPLOY));

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.120Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

it('adds only what is missing, with the time and angle of the save, for every climber', async () => {
  await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
  await oldStoreSave({ climbUuid: 'cl-a', angle: 25, savedAt: TUESDAY });
  await oldStoreSave({ climbUuid: 'cl-b', angle: 25, savedAt: TUESDAY });
  await oldStoreSave({ climbUuid: 'cl-c', savedAt: MONDAY });
  await oldStoreSave({ climbUuid: 'cl-a', savedAt: MONDAY, userId: STRANGER });

  await runCopy();
  expect(await storedFavorites()).toEqual(['kilter:cl-a:40', 'kilter:cl-b:25', 'kilter:cl-c:0']);
  expect(await storedFavorites(STRANGER)).toEqual(['kilter:cl-a:0']);
  expect((await entries()).map(({ climbUuid, angle, savedAt }) => ({ climbUuid, angle, savedAt }))).toEqual([
    { climbUuid: 'cl-b', angle: 25, savedAt: TUESDAY },
    { climbUuid: 'cl-a', angle: 40, savedAt: MONDAY },
    { climbUuid: 'cl-c', angle: null, savedAt: MONDAY },
  ]);
  // Nothing is deleted, and the phones are told of the new rows by a time that is now.
  expect(await storedSaves()).toHaveLength(3);
  expect(await tombstones()).toEqual([]);
  const [behind] = (await db.execute(sql`
    SELECT count(*)::int AS rows FROM user_favorites
    WHERE user_id = ${OWNER} AND climb_uuid IN ('cl-b', 'cl-c') AND updated_at < now() - interval '1 minute'
  `)) as unknown as Array<{ rows: number }>;
  expect(behind?.rows).toBe(0);
});

describe('run again', () => {
  beforeEach(async () => {
    for (const climbUuid of ['cl-a', 'cl-b', 'cl-c']) {
      await oldStoreSave({ climbUuid, savedAt: MONDAY });
    }
    await runCopy();
  });

  it('changes nothing', async () => {
    const before = await db.execute(sql`SELECT * FROM user_favorites WHERE user_id = ${OWNER} ORDER BY id`);
    await runCopyAgain();
    expect(await db.execute(sql`SELECT * FROM user_favorites WHERE user_id = ${OWNER} ORDER BY id`)).toEqual(before);
  });

  it('adds what the old server saved after the first copy', async () => {
    await oldStoreSave({ climbUuid: 'cl-d', angle: 30, savedAt: TUESDAY });
    await runCopyAgain();
    expect(await storedFavorites()).toEqual(['kilter:cl-a:0', 'kilter:cl-b:0', 'kilter:cl-c:0', 'kilter:cl-d:30']);
  });

  it('never brings back a climb taken off since, one by one or by a clear', async () => {
    await unsave({ climbUuid: 'cl-a' });
    await runCopyAgain();
    expect(await storedFavorites()).toEqual(['kilter:cl-b:0', 'kilter:cl-c:0']);

    await clearList('ALL', (await preview()).savedBefore!);
    await runCopyAgain();
    expect(await storedFavorites()).toEqual([]);
  });
});
