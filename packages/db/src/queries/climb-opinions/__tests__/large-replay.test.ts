import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../../jobs/types';
import { holdGradePublication, opinionBaseline, sealOpinionHistory } from '../../climb-opinion-rollout';
import { rowsOf } from '../../util/rows';
import { backfillClimbOpinions } from '../backfill';
import { runOpinionStage } from '../live-rollout';
import { withHistory } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };
const silent = () => {};

async function insertAttempts(tx: JobDatabase) {
  // Even an INSERT that loses its ON CONFLICT guard consumes a sequence value.
  const result = await tx.execute(sql`
    SELECT currval(pg_get_serial_sequence('board_climb_ratings', 'id'))::int AS attempts
  `);
  return rowsOf<{ attempts: number }>(result)[0].attempts;
}

void test(
  'a large clean replay uses a fresh snapshot after locking and attempts no opinion writes',
  local,
  async () => {
    const queries: string[] = [];
    await withHistory(
      async (tx) => {
        // Collect statistics before the large import. A new account looks
        // like a single row until autovacuum catches up.
        await tx.execute(sql`
          INSERT INTO boardsesh_ticks (user_id, quality)
          SELECT 'other-' || n, 4 FROM generate_series(1, 5000) AS n
        `);
        await tx.execute(sql`
          INSERT INTO board_climb_ratings (user_id, board_type, climb_uuid, angle, rating)
          SELECT 'other-' || n, 'kilter', 'problem', 40, 3 FROM generate_series(1, 5000) AS n
        `);
        await tx.execute(sql`ANALYZE boardsesh_ticks`);
        await tx.execute(sql`ANALYZE board_climb_ratings`);
        await tx.execute(sql`
          INSERT INTO boardsesh_ticks (climb_uuid, quality, difficulty, climbed_at)
          SELECT 'climb-' || (n % 2973), 1 + n % 5, 18 + n % 3, timestamp '2025-01-01' + n * interval '1 minute'
          FROM generate_series(1, 10968) AS n
        `);
        await holdGradePublication(tx);
        await sealOpinionHistory(tx);
        assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 2973);
        const before = await insertAttempts(tx);
        let batches = 0;
        await runOpinionStage(tx, 'backfill', silent, {
          revision: 'a'.repeat(40),
          pace: {
            check() {
              queries.length = 0;
            },
            async afterCommit() {
              batches++;
              assert.equal(queries.length, 3);
              assert.match(queries[0], /pg_try_advisory_xact_lock/);
              assert.match(queries[1], /tick_history/);
              assert.match(queries[2], /liveProgress/);
            },
          },
        });
        assert.equal(batches, 1);
        assert.equal(await insertAttempts(tx), before);
        assert.equal((await opinionBaseline(tx)).metadata?.historyVerified, true);
      },
      false,
      (query) => queries.push(query),
    );
  },
);

void test('replay repairs one older field and preserves a newer withdrawal', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (climb_uuid, quality, difficulty, climbed_at)
      VALUES ('missed', 4, 20, '2025-02-01'), ('current', 5, 21, '2025-02-03')
    `);
    await holdGradePublication(tx);
    await sealOpinionHistory(tx);
    await backfillClimbOpinions(tx, { apply: true });
    // This current vote has no historical candidate on the other side of the full join.
    await tx.execute(sql`
      INSERT INTO board_climb_ratings (user_id, board_type, climb_uuid, angle, rating, rating_origin, rating_updated_at)
      VALUES ('climber', 'kilter', 'stored-only', 40, 3, 'native', '2025-03-04T00:00Z')
    `);
    assert.equal((await backfillClimbOpinions(tx, { apply: false })).keys, 2);
    await tx.execute(sql`
      UPDATE board_climb_ratings SET rating = 2, rating_updated_at = '2025-01-01T00:00Z',
        difficulty = NULL, difficulty_updated_at = '2025-03-01T00:00Z', difficulty_status = NULL
      WHERE climb_uuid = 'missed'
    `);
    const before = await insertAttempts(tx);
    const replay = () =>
      runOpinionStage(tx, 'backfill', silent, {
        revision: 'b'.repeat(40),
        pace: { check: silent, async afterCommit() {} },
      });
    await assert.rejects(replay(), /additional repairs/);
    assert.equal((await opinionBaseline(tx)).metadata?.historyVerified, undefined);
    assert.equal(await insertAttempts(tx), before + 1);
    const result = await tx.execute(sql`
      SELECT rating, difficulty, difficulty_updated_at = '2025-03-01T00:00Z' AS preserved
      FROM board_climb_ratings WHERE climb_uuid = 'missed'
    `);
    assert.deepEqual(rowsOf(result)[0], { rating: 4, difficulty: null, preserved: true });
    await replay();
    const untouched = await tx.execute(sql`SELECT rating FROM board_climb_ratings WHERE climb_uuid = 'stored-only'`);
    assert.deepEqual(rowsOf(untouched)[0], { rating: 3 });
    assert.equal((await opinionBaseline(tx)).metadata?.historyVerified, true);
    assert.equal(await insertAttempts(tx), before + 1);
  });
});
