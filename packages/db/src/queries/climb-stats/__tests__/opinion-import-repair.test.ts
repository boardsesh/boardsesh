import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { upsertClimbOpinion } from '../../climb-opinions';
import { key } from '../../climb-opinions/__tests__/opinion-fixture';
import { rowsOf } from '../../util/rows';
import { repairImportedStats } from '../imported-opinion-repair';
import { refreshOpinionStats } from '../opinion-stats-update';
import { withStats } from './opinion-stats-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };
const moon = { ...key, boardType: 'moonboard' };

void test('restores lost MoonBoard totals, stale blends and withdrawals without reading ticks', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('moonboard', 'problem', NULL)`);
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, upstream_quality_average, quality_average,
       boardsesh_quality_sum, boardsesh_quality_count, boardsesh_difficulty_sum, boardsesh_difficulty_count,
       ascensionist_count, display_difficulty, difficulty_average, fa_username, fa_at)
      VALUES ('moonboard', 'problem', 40, 2, 2, NULL, NULL, NULL, NULL, 0, 19, 19.5, 'first', '2020-01-01'),
             ('moonboard', 'problem', 45, 2, 2.01, 4, 1, NULL, NULL, 10968, NULL, NULL, NULL, NULL),
             ('moonboard', 'problem', 50, 0, 3, 3, 1, 24, 1, 0, NULL, NULL, NULL, NULL),
             ('moonboard', 'problem', 55, 4, 4, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL)`);
    await upsertClimbOpinion(tx, { ...moon, rating: 4, difficulty: 21, status: 'attempt' });
    await upsertClimbOpinion(tx, {
      ...moon,
      userId: 'imported',
      origin: 'moonboard_import',
      decidedAt: new Date('2025-01-01T00:00:00Z'),
      rating: 1,
      difficulty: 17,
    });
    await upsertClimbOpinion(tx, { ...moon, angle: 45, rating: 4 });
    await upsertClimbOpinion(tx, { ...moon, angle: 50, rating: null, difficulty: null });
    await upsertClimbOpinion(tx, { ...moon, angle: 55, difficulty: 18, status: 'attempt' });
    await tx.execute(sql`DROP TABLE pg_temp.boardsesh_ticks`);

    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    assert.equal(await repairImportedStats(tx), 0);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    assert.equal(await repairImportedStats(tx), 4);
    assert.equal(await repairImportedStats(tx), 0);
    const result = await tx.execute(sql`SELECT angle, quality_average AS public,
        boardsesh_quality_sum AS stars, boardsesh_quality_count::int AS votes,
        boardsesh_difficulty_sum AS grade, boardsesh_difficulty_count::int AS grades,
        display_difficulty AS display, ascensionist_count::int AS sends
      FROM board_climb_stats ORDER BY angle`);
    assert.deepEqual(Array.from(rowsOf(result)), [
      { angle: 40, public: 3.4, stars: 4, votes: 1, grade: 21, grades: 1, display: 19, sends: 0 },
      { angle: 45, public: 3.4, stars: 4, votes: 1, grade: null, grades: null, display: null, sends: 10968 },
      { angle: 50, public: null, stars: null, votes: null, grade: null, grades: null, display: null, sends: 0 },
      { angle: 55, public: 4, stars: null, votes: null, grade: 18, grades: 1, display: null, sends: 0 },
    ]);
    const original = await tx.execute(sql`SELECT upstream_quality_average, difficulty_average, fa_username,
      fa_at::date::text AS first FROM board_climb_stats WHERE angle = 40`);
    assert.deepEqual(rowsOf(original)[0], {
      upstream_quality_average: 2,
      difficulty_average: 19.5,
      fa_username: 'first',
      first: '2020-01-01',
    });
  });
});

void test('limits Kilter to owned collisions and preserves their manufacturer grade', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES
      ('kilter','problem','setter'), ('kilter','catalog',NULL), ('tension','problem','setter')`);
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, upstream_quality_average, quality_average, display_difficulty, difficulty_average)
      VALUES ('kilter','problem',40,2,3.4,19,19.5), ('kilter','problem',45,4,4,NULL,NULL),
             ('kilter','problem',50,NULL,5,NULL,NULL), ('kilter','catalog',40,2,5,NULL,NULL),
             ('tension','problem',40,2,5,NULL,NULL)`);
    await upsertClimbOpinion(tx, { ...key, rating: 4, difficulty: 21, status: 'attempt' });
    await upsertClimbOpinion(tx, { ...key, angle: 45, difficulty: 22, status: 'attempt' });
    assert.equal(await repairImportedStats(tx), 2);
    assert.equal(await repairImportedStats(tx), 0);
    const result = await tx.execute(sql`SELECT angle, quality_average AS stars, upstream_quality_average AS upstream,
      display_difficulty AS display, difficulty_average AS average, boardsesh_difficulty_sum AS grade
      FROM board_climb_stats WHERE board_type = 'kilter' AND climb_uuid = 'problem' ORDER BY angle`);
    assert.deepEqual(Array.from(rowsOf(result)), [
      { angle: 40, stars: 4, upstream: 2, display: 19, average: 19.5, grade: 21 },
      { angle: 45, stars: null, upstream: 4, display: 22, average: 22, grade: 22 },
      { angle: 50, stars: 5, upstream: null, display: null, average: null, grade: null },
    ]);
    const outside = await tx.execute(sql`SELECT quality_average FROM board_climb_stats
      WHERE board_type = 'tension' OR climb_uuid = 'catalog'`);
    assert.deepEqual(Array.from(rowsOf(outside)), [{ quality_average: 5 }, { quality_average: 5 }]);
  });
});

void test('leaves owned MoonBoard normalization alone unless restoring native stars', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('moonboard','problem','setter')`);
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, quality_normalized, upstream_quality_average, quality_average)
      VALUES ('moonboard','problem',40,FALSE,NULL,NULL), ('moonboard','problem',45,FALSE,4,4),
             ('moonboard','problem',50,FALSE,NULL,NULL), ('moonboard','problem',55,FALSE,1,1)`);
    await upsertClimbOpinion(tx, { ...moon, angle: 50, difficulty: 20 });
    await upsertClimbOpinion(tx, { ...moon, angle: 55, rating: 5 });
    assert.equal(await repairImportedStats(tx), 3);
    assert.equal(await repairImportedStats(tx), 0);
    const result = await tx.execute(sql`SELECT quality_average, quality_normalized
      FROM board_climb_stats ORDER BY angle`);
    assert.deepEqual(Array.from(rowsOf(result)), [
      { quality_average: null, quality_normalized: false },
      { quality_average: null, quality_normalized: false },
      { quality_average: null, quality_normalized: false },
      { quality_average: 5, quality_normalized: true },
    ]);
  });
});

void test('rolls back the whole batch if the update changes a protected grade', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem','setter')`);
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type,climb_uuid,angle,upstream_quality_average,quality_average,display_difficulty)
      VALUES ('kilter','problem',40,4,4,21), ('moonboard','problem',45,3,2,18)`);
    await tx.execute(sql`CREATE FUNCTION pg_temp.corrupt_grade() RETURNS trigger LANGUAGE plpgsql
      AS $$BEGIN NEW.display_difficulty = 19; RETURN NEW; END$$`);
    await tx.execute(sql`CREATE TRIGGER corrupt_grade BEFORE UPDATE ON board_climb_stats
      FOR EACH ROW WHEN (OLD.board_type = 'kilter') EXECUTE FUNCTION pg_temp.corrupt_grade()`);
    await assert.rejects(repairImportedStats(tx), /manufacturer grade change/);
    const result = await tx.execute(
      sql`SELECT quality_average, display_difficulty FROM board_climb_stats ORDER BY angle`,
    );
    assert.deepEqual(Array.from(rowsOf(result)), [
      { quality_average: 4, display_difficulty: 21 },
      { quality_average: 2, display_difficulty: 18 },
    ]);
  });
});

void test('rechecks scope in the write snapshot and counts only actual changes', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('moonboard','problem',NULL), ('kilter','problem',NULL)`);
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, upstream_quality_average, quality_average)
      VALUES ('moonboard','problem',40,3,3), ('moonboard','problem',45,3,2), ('kilter','problem',40,3,1)`);
    await upsertClimbOpinion(tx, { ...moon, angle: 50, rating: 5 });
    const stale = [moon, { ...moon, angle: 45 }, { ...moon, angle: 50 }, key];
    assert.equal(await refreshOpinionStats(tx, stale, 'imported'), 1);
    assert.equal(await refreshOpinionStats(tx, stale, 'imported'), 0);
    const count = await tx.execute(sql`SELECT count(*)::int AS total FROM board_climb_stats`);
    assert.deepEqual(rowsOf(count)[0], { total: 3 });
  });
});

void test('limits a sweep to 1000 dirty keys and each update to 200', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type,climb_uuid,angle,upstream_quality_average,quality_average)
      SELECT 'moonboard',n::text,40,4,2 FROM generate_series(1,1003) n`);
    await tx.execute(sql`CREATE FUNCTION pg_temp.check_repair_size() RETURNS trigger LANGUAGE plpgsql
      AS $$BEGIN
        IF (SELECT count(*) FROM updates) > 200 THEN RAISE EXCEPTION 'Oversized update'; END IF;
        RETURN NULL;
      END$$`);
    await tx.execute(sql`CREATE TRIGGER check_repair_size AFTER UPDATE ON board_climb_stats
      REFERENCING NEW TABLE AS updates FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.check_repair_size()`);
    assert.equal(await repairImportedStats(tx), 1000);
    assert.equal(await repairImportedStats(tx), 3);
    assert.equal(await repairImportedStats(tx), 0);
  });
});
