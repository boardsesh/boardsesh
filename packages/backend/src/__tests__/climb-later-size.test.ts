import { afterAll, beforeEach, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  clearClimbLaterFixtures,
  clearList,
  entries,
  heart,
  OWNER,
  preview,
  resetClimbLaterFixtures,
  setters,
  smartList,
  storedFavorites,
  unsave,
} from './climb-later-fixtures';

vi.mock('@boardsesh/db/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/db/queries')>();
  return { ...actual, withSerialPlan: vi.fn(actual.withSerialPlan) };
});

// Favourites have no limit, so neither has Climb later (#6002): a long list is
// read, paged and cleared whole. What it costs is in docs/product/climb-later.md.

const MONDAY = '2026-03-02T10:00:00.000Z';
const CLIMBS = 5_200;

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

it('holds every one of 5,200 favourites that share a time, sent or not', async () => {
  // So the planner expects a few rows below, as after an import nothing has counted
  // yet. The clear once compared every pair of rows then.
  await db.execute(sql`ANALYZE user_favorites, boardsesh_ticks, board_climb_aliases, user_climb_later`);
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed, is_draft, frames_count)
    SELECT 'cl-fill-' || lpad(n::text, 5, '0'), 'kilter', 1, 'filler', 'Filler', '', 'p1r12', true, false, 1
    FROM generate_series(1, ${CLIMBS}::int) AS n
  `);
  // One statement, as an import writes them: the uuid is all that orders the list.
  await db.execute(sql`
    INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle, created_at)
    SELECT ${OWNER}, 'kilter', 'cl-fill-' || lpad(n::text, 5, '0'), 40, ${MONDAY} FROM generate_series(1, ${CLIMBS}::int) AS n
  `);
  await db.execute(sql`
    INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, climbed_at)
    SELECT 'cl-fill-tick-' || n, ${OWNER}, 'kilter', 'cl-fill-' || lpad(n::text, 5, '0'), 40, 'send'::tick_status, 1, ${MONDAY}
    FROM generate_series(1, ${CLIMBS}::int) AS n WHERE n % 2 = 0
  `);

  const all = await entries();
  expect(all).toHaveLength(CLIMBS);
  expect(all.filter((entry) => entry.isSent)).toHaveLength(CLIMBS / 2);
  const lastPage = await smartList({ page: CLIMBS / 100 - 1, pageSize: 100 });
  expect(lastPage.totalCount).toBe(CLIMBS);
  expect(lastPage.climbs.at(-1)?.uuid).toBe(`cl-fill-0${CLIMBS}`);
  expect(all.slice(-100).map((entry) => entry.climbUuid)).toEqual(lastPage.climbs.map((climb) => climb.uuid));

  await unsave({ climbUuid: 'cl-fill-00001' });
  const counted = await preview();
  expect(counted).toMatchObject({ climbCount: CLIMBS - 1, sentCount: CLIMBS / 2 });
  const clearedAt = performance.now();
  expect(await clearList('SENT', counted.savedBefore!)).toHaveLength(CLIMBS / 2);
  // 30 ms on a laptop, and 6 seconds for all those pairs.
  expect(performance.now() - clearedAt).toBeLessThan(2_000);
  expect(await storedFavorites()).toHaveLength(CLIMBS / 2 - 1);
});

it.each([
  ['the entries', () => entries()],
  ['the smart list', () => smartList()],
  ['its setters', () => setters(OWNER)],
  ['the confirm’s counts', () => preview()],
  ['the climbs to clear', () => clearList('SENT', MONDAY)],
])('reads %s with parallel workers off', async (_label, read) => {
  await heart({ climbUuid: 'cl-a', at: MONDAY });
  const guard = vi.mocked(withSerialPlan);
  guard.mockClear();
  await read();
  expect(guard).toHaveBeenCalled();
});
