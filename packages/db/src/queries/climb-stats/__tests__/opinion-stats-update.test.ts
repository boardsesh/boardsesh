import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { upsertClimbOpinion } from '../../climb-opinions';
import { key } from '../../climb-opinions/__tests__/opinion-fixture';
import { rowsOf } from '../../util/rows';
import { rebuildOpinionStats } from '../opinion-rebuild';
import { restoreCatalogOpinions } from '../opinion-restore-catalog';
import { opinionPage, refreshOpinionStats } from '../opinion-stats-update';
import { withStats } from './opinion-stats-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

void test(
  'live repairs preserve historical sends, first ascents and manufacturer grades without reading ticks',
  local,
  async () => {
    await withStats(async (tx) => {
      await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem',NULL)`);
      await tx.execute(sql`INSERT INTO board_climb_stats
      (board_type,climb_uuid,angle,ascensionist_count,upstream_quality_average,
       display_difficulty,difficulty_average,fa_username,fa_at)
      VALUES ('kilter','problem',40,10968,2,18,18.25,'first','2020-01-01'),
             ('kilter','problem',45,10,3,NULL,17.75,'first','2020-01-01')`);
      await upsertClimbOpinion(tx, { ...key, rating: 4, difficulty: 21, status: 'attempt' });
      await upsertClimbOpinion(tx, { ...key, angle: 45, difficulty: 22, status: 'attempt' });
      const imported = await upsertClimbOpinion(tx, {
        ...key,
        userId: 'second',
        rating: 1,
        difficulty: 17,
        origin: 'aurora_pull',
        decidedAt: new Date('2025-01-01T00:00:00Z'),
      });
      assert.equal(imported, true);
      await rebuildOpinionStats(tx);
      // A full recompute on existing rows would fail here.
      await tx.execute(sql`DROP TABLE pg_temp.boardsesh_ticks`);
      const keys = await opinionPage(tx);
      assert.equal(keys.length, 2);
      await refreshOpinionStats(tx, keys);
      const rows = rowsOf(
        await tx.execute(sql`SELECT angle,ascensionist_count::int AS sends,quality_average,
      display_difficulty,difficulty_average,tick_graded_at,fa_username,fa_at::date::text AS first,
      boardsesh_quality_count::int AS votes,boardsesh_quality_sum AS stars,
      boardsesh_difficulty_count::int AS grades,boardsesh_difficulty_sum AS difficulty
      FROM board_climb_stats ORDER BY angle`),
      );
      assert.deepEqual(Array.from(rows), [
        {
          angle: 40,
          sends: 10968,
          quality_average: 3.4,
          display_difficulty: 18,
          difficulty_average: 18.25,
          tick_graded_at: null,
          fa_username: 'first',
          first: '2020-01-01',
          votes: 1,
          stars: 4,
          grades: 1,
          difficulty: 21,
        },
        {
          angle: 45,
          sends: 10,
          quality_average: 3,
          display_difficulty: null,
          difficulty_average: 17.75,
          tick_graded_at: null,
          fa_username: 'first',
          first: '2020-01-01',
          votes: null,
          stars: null,
          grades: 1,
          difficulty: 22,
        },
      ]);
      // Refuse even a physical no-op UPDATE, including a marker-only restamp.
      await tx.execute(sql`CREATE FUNCTION pg_temp.reject_update() RETURNS trigger LANGUAGE plpgsql
      AS $$BEGIN RAISE EXCEPTION 'Unexpected update'; END$$`);
      await tx.execute(sql`CREATE TRIGGER no_rewrite BEFORE UPDATE ON board_climb_stats
      FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_update()`);
      await refreshOpinionStats(tx, keys);
    });
  },
);

void test('missing rows seed a project or a real first send, never an orphan', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem','setter')`);
    await tx.execute(sql`INSERT INTO users VALUES ('climber','First')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(status,angle) VALUES ('send',45)`);
    await upsertClimbOpinion(tx, { ...key, rating: 4, difficulty: 20, status: 'attempt' });
    await upsertClimbOpinion(tx, { ...key, angle: 45, rating: 5, status: 'send' });
    await upsertClimbOpinion(tx, { ...key, climbUuid: 'orphan', rating: 5 });
    await refreshOpinionStats(tx, await opinionPage(tx));
    const read = async () =>
      Array.from(
        rowsOf(
          await tx.execute(sql`SELECT angle,ascensionist_count::int AS sends,
      fa_username,quality_average,display_difficulty FROM board_climb_stats ORDER BY angle`),
        ),
      );
    assert.deepEqual(await read(), [
      { angle: 40, sends: 0, fa_username: null, quality_average: 4, display_difficulty: 20 },
      { angle: 45, sends: 1, fa_username: 'First', quality_average: 5, display_difficulty: null },
    ]);
    await upsertClimbOpinion(tx, { ...key, rating: null });
    await refreshOpinionStats(tx, await opinionPage(tx));
    assert.deepEqual((await read())[0], {
      angle: 40,
      sends: 0,
      fa_username: null,
      quality_average: null,
      display_difficulty: 20,
    });
    await tx.execute(sql`DELETE FROM board_climb_ratings WHERE angle=40`);
    await refreshOpinionStats(tx, await opinionPage(tx));
    assert.deepEqual((await read())[0], {
      angle: 40,
      sends: 0,
      fa_username: null,
      quality_average: null,
      display_difficulty: null,
    });
  });
});

void test('a sparse page stops at the scan boundary before later stats and rating-only keys', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,boardsesh_difficulty_count)
      SELECT 'kilter',lpad(n::text,5,'0'),40,CASE WHEN n=2501 THEN 1 END FROM generate_series(1,5100) n`);
    await upsertClimbOpinion(tx, { ...key, climbUuid: '00003', rating: 5 });
    await upsertClimbOpinion(tx, { ...key, rating: 2 });
    const first = await opinionPage(tx);
    assert.deepEqual(
      Array.from(first, (row) => row.climbUuid),
      ['00003', '02500'],
    );
    const second = await opinionPage(tx, first.at(-1));
    assert.deepEqual(
      Array.from(second, (row) => row.climbUuid),
      ['02501', '05000'],
    );
    const third = await opinionPage(tx, second.at(-1));
    assert.deepEqual(
      Array.from(third, (row) => row.climbUuid),
      ['problem'],
    );
    assert.equal((await opinionPage(tx, third.at(-1))).length, 0);
  });
});

void test('catalogue replacement restores native attempt opinions only in read mode', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('decoy','problem',NULL)`);
    await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,upstream_quality_average)
      VALUES ('decoy','problem',40,2)`);
    await upsertClimbOpinion(tx, { ...key, boardType: 'decoy', rating: 4, difficulty: 20, status: 'attempt' });
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    assert.equal(await restoreCatalogOpinions(tx, 'decoy'), 0);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    assert.equal(await restoreCatalogOpinions(tx, 'decoy'), 1);
    assert.deepEqual(
      rowsOf(
        await tx.execute(sql`SELECT quality_average,display_difficulty,ascensionist_count::int AS sends
      FROM board_climb_stats`),
      )[0],
      { quality_average: 3.4, display_difficulty: 20, sends: 0 },
    );
  });
});
