import { describe, it, expect, beforeAll, afterAll } from 'vite-plus/test';
import { searchClimbs, type ParsedBoardRouteParameters } from '../db/queries/climbs/index';
import { db } from '../db/client';
import { sql } from 'drizzle-orm';

// A MoonBoard problem set at 40° has no Moon grade at 25°, and its row shows the
// transposed estimate instead. The upstream difficulty sort has to place it by
// that estimate, or an ≈V8 sorts as ungraded beside a real V4.
describe('MoonBoard difficulty sort fills a missing grade with the estimate', () => {
  const PREFIX = 'MOON-ESTIMATE-SORT-';
  const id = (suffix: string) => PREFIX + suffix;
  const SETTER = 'moon-estimate-sort-setter';
  const moonParams: ParsedBoardRouteParameters = {
    board_name: 'moonboard',
    layout_id: 3,
    size_id: 1,
    set_ids: [5],
    angle: 25,
  };
  const sortedUuids = async (sortOrder: 'asc' | 'desc', params = moonParams) =>
    (
      await searchClimbs(params, { page: 0, pageSize: 50, sortBy: 'difficulty', sortOrder, settername: [SETTER] })
    ).climbs.map((climb) => climb.uuid);

  beforeAll(async () => {
    const moonClimbs = ['real-v4', 'real-v3-with-grade-row', 'estimate-v8', 'setter-only', 'no-grade'];
    for (const suffix of moonClimbs) {
      await db.execute(sql`
        INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at, required_set_ids, angle)
        VALUES (${id(suffix)}, 'moonboard', 3, ${SETTER}, ${suffix}, 'p1r42', 1, false, true, 0, 11, 0, 18, '2024-01-01', ARRAY[]::integer[], 40)
        ON CONFLICT DO NOTHING
      `);
    }
    for (const suffix of ['kilter-real', 'kilter-estimate']) {
      await db.execute(sql`
        INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at, required_set_ids, compatible_size_ids)
        VALUES (${id(suffix)}, 'kilter', 1, ${SETTER}, ${suffix}, 'p700r12', 1, false, true, 10, 100, 10, 150, '2024-01-01', ARRAY[1], ARRAY[7])
        ON CONFLICT DO NOTHING
      `);
    }
    await db.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count, difficulty_average, quality_average)
      VALUES
        ('moonboard', ${id('real-v4')}, 25, 18.0, 10, 18.0, 3.0),
        ('moonboard', ${id('real-v3-with-grade-row')}, 25, 17.0, 10, 17.0, 3.0),
        ('kilter', ${id('kilter-real')}, 25, 18.0, 10, 18.0, 3.0)
      ON CONFLICT DO NOTHING
    `);
    await db.execute(sql`
      INSERT INTO board_climb_grades (board_type, climb_uuid, angle, local_grade, universal_grade, confidence, model_version, coeff_version)
      VALUES
        ('moonboard', ${id('real-v3-with-grade-row')}, 25, 30.0, NULL, 'confirmed', 'test', 'test'),
        ('moonboard', ${id('estimate-v8')}, 25, 24.2, NULL, 'moonboard_angle_estimate', 'test', 'test'),
        ('moonboard', ${id('setter-only')}, 25, 30.0, NULL, 'setter_only', 'test', 'test'),
        ('kilter', ${id('kilter-estimate')}, 25, 24.0, 24.0, 'cross_angle_estimate', 'test', 'test')
      ON CONFLICT DO NOTHING
    `);
  });

  afterAll(async () => {
    await db.execute(sql`DELETE FROM board_climb_grades WHERE climb_uuid LIKE ${PREFIX + '%'}`);
    await db.execute(sql`DELETE FROM board_climb_stats WHERE climb_uuid LIKE ${PREFIX + '%'}`);
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid LIKE ${PREFIX + '%'}`);
  });

  it('sorts the estimate among the real grades, easiest first', async () => {
    const order = await sortedUuids('asc');
    // A real Moon grade wins over any grade row the climb also carries.
    expect(order.slice(-3)).toEqual([id('real-v3-with-grade-row'), id('real-v4'), id('estimate-v8')]);
    expect(order.slice(0, 2).sort()).toEqual([id('no-grade'), id('setter-only')]);
  });

  it('sorts the estimate among the real grades, hardest first', async () => {
    const order = await sortedUuids('desc');
    expect(order.slice(0, 3)).toEqual([id('estimate-v8'), id('real-v4'), id('real-v3-with-grade-row')]);
    expect(order.slice(3).sort()).toEqual([id('no-grade'), id('setter-only')]);
  });

  it('leaves a stats-less Kilter climb unsorted, estimate or not', async () => {
    const kilterParams: ParsedBoardRouteParameters = {
      board_name: 'kilter',
      layout_id: 1,
      size_id: 7,
      set_ids: [1],
      angle: 25,
    };
    expect(await sortedUuids('desc', kilterParams)).toEqual([id('kilter-real'), id('kilter-estimate')]);
  });
});
