import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createClimbFilters, buildPersonalGradeSubquery } from '../create-climb-filters';

void test('current personal filters never fall back to withdrawn stars or historical grades', () => {
  const original = process.env.BOARDSESH_CLIMB_OPINIONS;
  process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
  try {
    const dialect = new PgDialect();
    const filters = createClimbFilters(
      { board_name: 'kilter', layout_id: 1, size_id: 10, set_ids: [1, 20], angle: 45 },
      { onlyRatedByMe: true, minUserRating: 3 },
      'climber',
    );
    const [rated, minimum] = filters.personalProgressConditions.map((fragment) => dialect.sqlToQuery(fragment));
    assert.match(rated.sql, /EXISTS.*board_climb_ratings/s);
    assert.match(minimum.sql, /NOT EXISTS.*rating_updated_at.*IS NOT NULL/s);
    for (const query of [rated, minimum]) {
      assert.doesNotMatch(query.sql, /boardsesh_ticks/);
      assert.match(query.sql, /kilter_detached_at/);
      assert.ok(query.params.includes(45));
    }
    const grade = buildPersonalGradeSubquery({ boardType: 'kilter', angle: 45, userId: 'climber' });
    assert.match(dialect.sqlToQuery(grade._.sql).sql, /board_climb_ratings.*difficulty_updated_at/s);
  } finally {
    if (original === undefined) {
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
    } else {
      process.env.BOARDSESH_CLIMB_OPINIONS = original;
    }
  }
});
