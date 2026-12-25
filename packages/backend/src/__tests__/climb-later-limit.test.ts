import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { CLIMB_LATER_LIMIT } from '../graphql/resolvers/climb-later/limit';
import {
  clearClimbLaterFixtures,
  entries,
  listed,
  OWNER,
  remove,
  resetClimbLaterFixtures,
  save,
  setters,
  smartList,
  storedSaves,
  STRANGER,
} from './climb-later-fixtures';

vi.mock('@boardsesh/db/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/db/queries')>();
  return { ...actual, withSerialPlan: vi.fn(actual.withSerialPlan) };
});

// How much one climber can save (#6002), and what the reads cost the database.

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

/** `count` readable Kilter climbs, all saved by OWNER. */
async function fill(count: number) {
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed, is_draft, frames_count)
    SELECT 'cl-fill-' || n, 'kilter', 1, 'filler', 'Filler', '', 'p1r12', true, false, 1 FROM generate_series(1, ${count}::int) AS n
  `);
  await db.execute(sql`
    INSERT INTO user_climb_later (user_id, board_type, climb_uuid, saved_at)
    SELECT ${OWNER}, 'kilter', 'cl-fill-' || n, ${MONDAY} FROM generate_series(1, ${count}::int) AS n
  `);
}

describe('a full list', () => {
  const full = {
    message: expect.stringContaining('5,000'),
    extensions: { code: 'CLIMB_LATER_FULL', maxClimbs: 5_000 },
  };

  it('refuses one more climb, on any board, and returns every save it holds', async () => {
    await fill(CLIMB_LATER_LIMIT - 2);
    await save({ climbUuid: 'cl-t', boardType: 'tension' });
    await expect(save({ climbUuid: 'cl-a-old' })).resolves.toBe(true);

    await expect(save({ climbUuid: 'cl-b' })).rejects.toMatchObject(full);
    await expect(save({ climbUuid: 'cl-m', boardType: 'moonboard' })).rejects.toMatchObject(full);
    expect(await storedSaves()).toHaveLength(CLIMB_LATER_LIMIT);
    expect(await entries()).toHaveLength(CLIMB_LATER_LIMIT);

    // Saving again a climb that is there still works, under a duplicate's uuid too.
    await expect(save({ climbUuid: 'cl-fill-1', angle: 25, savedAt: TUESDAY })).resolves.toBe(true);
    expect((await entries()).find((entry) => entry.climbUuid === 'cl-fill-1')).toMatchObject({ angle: 25 });
    await expect(save({ climbUuid: 'cl-a' })).resolves.toBe(true);

    // Another climber's list is their own, and taking climbs off makes room.
    await expect(save({ climbUuid: 'cl-b' }, STRANGER)).resolves.toBe(true);
    await remove({ climbUuid: 'cl-a' });
    await expect(save({ climbUuid: 'cl-b' })).resolves.toBe(true);
    expect(await listed()).toContain('cl-b');
  });
});

it.each([
  ['the entries', () => entries()],
  ['the smart list', () => smartList()],
  ['its setters', () => setters(OWNER)],
])('reads %s with parallel workers off', async (_label, read) => {
  await save({ climbUuid: 'cl-a', savedAt: MONDAY });
  const guard = vi.mocked(withSerialPlan);
  guard.mockClear();
  await read();
  expect(guard).toHaveBeenCalled();
});
