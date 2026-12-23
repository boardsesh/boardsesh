import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { recomputeClimbStatsBulk, type ClimbStatsKey } from '../recompute';
import { sqlText } from '../../../test-utils/sql-text';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// Capture every db.execute(...) call so we can assert the chunking + dedup
// behaviour of recomputeClimbStatsBulk without a real Postgres. The SQL's
// counting correctness is covered end-to-end by the backend provenance-matrix
// integration test (recompute-climb-stats.test.ts).
function makeDb() {
  const queries: unknown[] = [];
  const handle = {
    execute: (query: unknown) => {
      queries.push(query);
      return Promise.resolve([]);
    },
  };
  return { queries, handle: handle as unknown as DrizzleDb };
}

void describe('recomputeClimbStatsBulk', () => {
  void it('is a no-op (no queries) when given no keys', async () => {
    const db = makeDb();
    await recomputeClimbStatsBulk(db.handle, []);
    assert.equal(db.queries.length, 0);
  });

  void it('emits one seed INSERT + one aggregate UPDATE for a single chunk', async () => {
    const db = makeDb();
    // The assertions below cover both catalogue and spray-specific SQL.
    await recomputeClimbStatsBulk(db.handle, [
      { boardType: 'kilter', climbUuid: 'A', angle: 40 },
      { boardType: 'spray', climbUuid: 'B', angle: 40 },
    ]);

    assert.equal(db.queries.length, 2);
    const seedSql = sqlText(db.queries[0]);
    assert.match(seedSql, /INSERT INTO board_climb_stats/);
    // Smoke test only — the guards' BEHAVIOUR (phantom/no-send keys seed
    // nothing; a real climb ticked at a new angle still seeds) is asserted
    // against real Postgres in
    // packages/backend/src/__tests__/recompute-climb-stats.test.ts, because
    // this package has no vitest project and CI never runs its tsx --test suite.
    assert.match(seedSql, /WHERE EXISTS \(\s*SELECT 1\s*FROM board_climbs bc/);
    assert.match(seedSql, /bc\.uuid = k\.climb_uuid/);
    assert.match(seedSql, /bc\.board_type = k\.board_type/);
    assert.match(seedSql, /FROM boardsesh_ticks seed_tick/);
    assert.match(seedSql, /seed_tick\.status IN \('flash','send'\)/);
    assert.match(seedSql, /seed_tick\.kilter_detached_at IS NULL/);
    // Seeded rows are on the 1-5 scale from birth (#3529, seed half).
    assert.match(seedSql, /quality_normalized/);
    // A catalog climb can be ticked at any supported angle, including MoonBoard.
    assert.doesNotMatch(seedSql, /bc\.angle|moonboard/);
    const updateSql = sqlText(db.queries[1]);
    assert.match(updateSql, /UPDATE board_climb_stats/);
    assert.doesNotMatch(updateSql, /seed_tick/);
    // The counting rule + provenance guard must be present in the UPDATE. The
    // upstream-represented flag is scoped to imported FLASH/SEND ticks (an
    // imported bid must not disqualify a native send — upstream ascent counts
    // have no bids), and the native side is the absorption-aware flag (a
    // pushed-back tick the upstream snapshot has plausibly re-counted stops
    // contributing).
    assert.match(updateSql, /bool_or\(bt\.origin NOT IN \('native','comp'\) AND bt\.status IN \('flash','send'\)\)/);
    assert.match(updateSql, /has_unabsorbed_native_send AND NOT has_upstream/);
    // Owned-climb averages reject invalid difficulty/quality values.
    assert.match(updateSql, /AVG\(bt\.quality\) FILTER \(WHERE bt\.quality BETWEEN 1 AND 5\)/);
    // The retired holds-epoch rule (#6023) is not read anywhere: no tick is
    // left out for its revision.
    assert.doesNotMatch(`${seedSql}\n${updateSql}`, /climb_revision|holds_revision_number/);
    assert.match(updateSql, /AVG\(bt\.difficulty\) FILTER \(WHERE bt\.difficulty > 1\)/);
    // Kilter-detached (upstream-deleted) rows must be excluded from the count.
    assert.match(updateSql, /kilter_detached_at IS NULL/);
    // Quality blend — the Boardsesh side (one vote per climber = LATEST rated
    // native flash/send tick) and the blended non-owned quality_average. Owned
    // climbs NULL the blend-input columns (they never blend), matching the
    // backfill migration so the columns mean the same thing everywhere.
    assert.match(
      updateSql,
      /boardsesh_quality_sum\s*=\s*CASE WHEN owned\.boardsesh_owned THEN NULL ELSE bq\.bs_quality_sum END/,
    );
    assert.match(
      updateSql,
      /boardsesh_quality_count\s*=\s*CASE WHEN owned\.boardsesh_owned THEN NULL ELSE NULLIF\(bq\.bs_quality_count, 0\) END/,
    );
    // The vote query: native-only, rated, one row per user (latest wins).
    assert.match(updateSql, /DISTINCT ON \(bt\.board_type, bt\.climb_uuid, bt\.angle, bt\.user_id\)/);
    assert.match(updateSql, /bt\.origin IN \('native','comp'\)/);
    assert.match(updateSql, /bt\.quality >= 1/);
    assert.match(updateSql, /bt\.quality <= 5/);
    assert.match(updateSql, /bs_quality AS \([\s\S]*?bt\.quality <= 5\s+AND bt\.kilter_detached_at IS NULL\s+ORDER BY/);
    assert.match(updateSql, /ORDER BY[\s\S]*bt\.climbed_at DESC, bt\.id DESC/);
    // Grade columns: the climbers'-vote boards (#5971, spray) take their own
    // branch first. Everyone else (#4798): CASE-guarded on `owned OR deriveGradeFromTicks`,
    // so an ungraded row (the Woods new-angle case) and a row carrying our
    // marker both take the tick average, while an upstream grade stands. The
    // guard is marker PRESENCE — never a timestamp comparison against
    // upstream_synced_at, which kilter-sync bumps on every pass.
    assert.match(
      updateSql,
      /difficulty_average = CASE WHEN \(k\.board_type IN \([\s\S]*?\)\) THEN COALESCE\([\s\S]+?WHEN owned\.boardsesh_graded OR[\s\S]+?sd\.avg_difficulty ELSE s\.difficulty_average END/,
    );
    assert.match(
      updateSql,
      /display_difficulty = CASE WHEN \(k\.board_type IN \([\s\S]*?\)\) THEN COALESCE\([\s\S]+?WHEN owned\.boardsesh_graded OR[\s\S]+?sd\.avg_difficulty ELSE s\.display_difficulty END/,
    );
    assert.match(
      updateSql,
      /tick_graded_at\s+= CASE WHEN \(k\.board_type IN \([\s\S]*?\)\) THEN CASE[\s\S]+?WHEN owned\.boardsesh_graded OR[\s\S]+?sd\.avg_difficulty IS NULL THEN NULL ELSE \(now\(\) AT TIME ZONE 'UTC'\)[\s\S]+?ELSE s\.tick_graded_at END/,
    );
    assert.match(updateSql, /s\.display_difficulty IS NULL/);
    assert.match(updateSql, /s\.tick_graded_at IS NOT NULL/);
    assert.doesNotMatch(updateSql, /tick_graded_at\s*>\s*\S*upstream_synced_at/);
    // MoonBoard catalog rows are fenced out of both non-owned legs (the
    // Moon-catalog repair scripts own their missing grades).
    assert.match(updateSql, /s\.board_type <> 'moonboard'/);
    // UTC wall time, not bare now() — compared against upstream_synced_at,
    // which upstream writers store as a JS ISO string in a zoneless column.
    assert.match(updateSql, /now\(\) AT TIME ZONE 'UTC'/);
    // Reverting to tick history must clear current grade votes. The quality
    // blend on catalogue climbs uses fixed weights independent of send counts.
    assert.match(updateSql, /boardsesh_difficulty_sum = NULL/);
    assert.match(updateSql, /boardsesh_difficulty_count = NULL/);
    const quality = updateSql.match(/quality_average\s*=\s*CASE[\s\S]+?quality_normalized\s*=/)?.[0] ?? '';
    assert.match(quality, /s\.upstream_quality_average/);
    assert.match(quality, /bq\.bs_quality_sum/);
    assert.doesNotMatch(quality, /upstream_ascensionist_count/);
  });

  void it('seeds and stores independent native star and difficulty votes when reads are enabled', async () => {
    const db = makeDb();
    await recomputeClimbStatsBulk(db.handle, [{ boardType: 'kilter', climbUuid: 'A', angle: 40 }], true);
    const [seed, update] = db.queries.map(sqlText);
    for (const query of [seed, update]) {
      assert.match(query, /r\.rating_origin = 'native'/);
      assert.match(query, /r\.difficulty_origin = 'native'/);
    }
    for (const field of ['quality', 'difficulty']) {
      assert.ok(update.includes(`boardsesh_${field}_sum = bq.bs_${field}_sum`));
      assert.ok(update.includes(`boardsesh_${field}_count = NULLIF(bq.bs_${field}_count, 0)`));
    }
    assert.match(update, /bq\.avg_difficulty ELSE s\.display_difficulty END/);
  });

  void it('dedupes identical keys into a single chunk', async () => {
    const db = makeDb();
    // 600 copies of ONE key: without dedup that would be 2 chunks (4 queries);
    // deduped to 1 distinct key it must be a single chunk (2 queries).
    const dupes: ClimbStatsKey[] = Array.from({ length: 600 }, () => ({
      boardType: 'kilter',
      climbUuid: 'A',
      angle: 40,
    }));
    await recomputeClimbStatsBulk(db.handle, dupes);
    assert.equal(db.queries.length, 2);
  });

  void it('treats same climb at different angles as distinct keys', async () => {
    const db = makeDb();
    await recomputeClimbStatsBulk(db.handle, [
      { boardType: 'kilter', climbUuid: 'A', angle: 40 },
      { boardType: 'kilter', climbUuid: 'A', angle: 50 },
    ]);
    // 2 distinct keys still fit one chunk → seed + update.
    assert.equal(db.queries.length, 2);
  });

  void it('chunks distinct keys into batches of 500', async () => {
    const db = makeDb();
    const keys: ClimbStatsKey[] = Array.from({ length: 501 }, (_, i) => ({
      boardType: 'kilter',
      climbUuid: `C${i}`,
      angle: 40,
    }));
    await recomputeClimbStatsBulk(db.handle, keys);

    // 501 distinct keys → 2 chunks (500 + 1) → 2 queries each = 4 total.
    assert.equal(db.queries.length, 4);
  });
});
