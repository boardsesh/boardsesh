import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../../jobs/types';
import { rowsOf } from '../../util/rows';
import { opinionBaseline, protectGradeBaseline, recordGradeGuardSeen, RolloutError } from '../../climb-opinion-rollout';
import { inOpinionFixture, key } from '../../climb-opinions/__tests__/opinion-fixture';
import { upsertClimbOpinion } from '../../climb-opinions';
import { backfillClimbOpinions } from '../../climb-opinions/backfill';
import { runOpinionStage } from '../../climb-opinions/live-rollout';
import { buildPersonalGradeSubquery, createClimbFilters } from '../../climbs/create-climb-filters';
import { rebuildOpinionStats } from '../opinion-rebuild';
import { recomputeClimbStats, type ClimbStatsKey } from '../recompute';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };
const statsColumns = sql`(
        board_type text, climb_uuid text, angle int, ascensionist_count bigint DEFAULT 0,
        upstream_ascensionist_count bigint DEFAULT 0, boardsesh_ascensionist_count bigint DEFAULT 0,
        upstream_synced_at timestamp, quality_normalized boolean, quality_average float8, upstream_quality_average float8,
        boardsesh_quality_count bigint, boardsesh_quality_sum float8, difficulty_average float8, display_difficulty float8,
        tick_graded_at timestamp, fa_username text, fa_at timestamp, PRIMARY KEY(board_type,climb_uuid,angle))`;

async function withStats(check: (tx: JobDatabase) => Promise<void>, sharedSchema?: string) {
  const oldMode = process.env.BOARDSESH_CLIMB_OPINIONS;
  try {
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    await inOpinionFixture(async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE board_shared_syncs (
        board_type text, table_name text, last_synchronized_at text, metadata jsonb, PRIMARY KEY(board_type,table_name))`);
      await recordGradeGuardSeen(tx);
      await protectGradeBaseline(tx);
      await tx.execute(
        sql`CREATE TEMP TABLE board_climbs (board_type text,uuid text,user_id text,PRIMARY KEY(board_type,uuid))`,
      );
      await tx.execute(sql`CREATE TEMP TABLE users(id text,name text)`);
      // An empty history pass still records the real completion marker.
      await backfillClimbOpinions(tx, { apply: true });
      await tx.execute(sql`CREATE TEMP TABLE user_profiles(user_id text,display_name text)`);
      await tx.execute(
        sql`CREATE TEMP TABLE climb_community_status(board_type text,climb_uuid text,angle int,community_grade text)`,
      );
      await tx.execute(
        sql`CREATE TEMP TABLE board_difficulty_grades(board_type text,difficulty int,boulder_name text)`,
      );
      if (sharedSchema) {
        await tx.execute(sql`SET LOCAL search_path TO ${sql.identifier(sharedSchema)}`);
      } else {
        await tx.execute(sql`CREATE TEMP TABLE board_climb_stats ${statsColumns}`);
      }
      await check(tx);
    });
  } finally {
    if (oldMode === undefined) {
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
    } else {
      process.env.BOARDSESH_CLIMB_OPINIONS = oldMode;
    }
  }
}

void test('an interrupted backfill blocks read-mode repairs but permits previews and rollback', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata='{"throughUser":"a"}'
      WHERE table_name='__local_climb_opinion_baseline__'`);
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem',NULL)`);
    await upsertClimbOpinion(tx, { ...key, rating: 5 });
    const [preview] = await rebuildOpinionStats(tx);
    assert.equal(preview.changedStars, 1);
    let advanced = false;
    await assert.rejects(
      rebuildOpinionStats(tx, true, {
        checkpoint() {
          advanced = true;
        },
      }),
      /finish the climb opinion backfill/i,
    );
    assert.equal(advanced, false);
    assert.equal(rowsOf(await tx.execute(sql`SELECT 1 FROM board_climb_stats`)).length, 0);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    const [rollback] = await rebuildOpinionStats(tx, true);
    assert.equal(rollback.keys, 1);
  });
});

void test('an attempt waiting for an upstream grade keeps the manufacturer’s grade and provenance', local, async () => {
  // Only the stats row needs to be visible to the second connection.
  const schema = `opinion_race_${randomUUID().replaceAll('-', '')}`;
  const client = postgres(process.env.MIGRATION_REPLAY_DB_URL!, { max: 1, onnotice: () => {} });
  const upstream = drizzle(client);
  try {
    await upstream.execute(sql`CREATE SCHEMA ${sql.identifier(schema)}`);
    await upstream.execute(sql`SET search_path TO ${sql.identifier(schema)}`);
    await upstream.execute(sql`CREATE TABLE board_climb_stats ${statsColumns}`);
    await upstream.execute(
      sql`INSERT INTO board_climb_stats (board_type,climb_uuid,angle) VALUES ('kilter','problem',40)`,
    );
    await withStats(async (tx) => {
      await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem',NULL)`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(status,difficulty) VALUES ('attempt',25)`);
      await upsertClimbOpinion(tx, { ...key, difficulty: 25, status: 'attempt' });
      const [{ pid }] = rowsOf<{ pid: number }>(await tx.execute(sql`SELECT pg_backend_pid() AS pid`));
      let refresh: ReturnType<typeof recomputeClimbStats> | undefined;
      try {
        await upstream.transaction(async (catalog) => {
          // Let the defensive INSERT see the existing key. Hold the row until the
          // subsequent UPDATE has read the original, ungraded version.
          await catalog.execute(sql`SELECT 1 FROM board_climb_stats FOR UPDATE`);
          refresh = recomputeClimbStats(tx, key.boardType, key.climbUuid, key.angle);
          // Commit only once the inline refresh is waiting for this writer.
          for (let poll = 0; poll < 200; poll++) {
            const [{ waiting }] = rowsOf<{ waiting: boolean }>(
              await catalog.execute(sql`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::int)) AS waiting`),
            );
            if (waiting) {
              await catalog.execute(sql`UPDATE board_climb_stats SET display_difficulty=18, difficulty_average=18.25`);
              return;
            }
            await Promise.race([delay(20), refresh.then(() => assert.fail('Refresh did not wait on the catalog'))]);
          }
          assert.fail('Refresh never waited for the catalog write');
        });
      } finally {
        await refresh;
      }
      const [stats] = rowsOf(
        await tx.execute(sql`SELECT display_difficulty, difficulty_average, tick_graded_at FROM board_climb_stats`),
      );
      assert.deepEqual(stats, { display_difficulty: 18, difficulty_average: 18.25, tick_graded_at: null });
    }, schema);
  } finally {
    await upstream.execute(sql`DROP SCHEMA IF EXISTS ${sql.identifier(schema)} CASCADE`);
    await client.end();
  }
});

void test(
  'distinguishes stale Kilter absorption from a change to sends and compares fresh grades on rollback',
  local,
  async () => {
    await withStats(async (tx) => {
      await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','problem',NULL)`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(status,quality,kilter_id,kilter_synced_at)
      VALUES ('send',2,'old-log','2025-01-01')`);
      await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,ascensionist_count,
      boardsesh_ascensionist_count,upstream_ascensionist_count,upstream_synced_at,display_difficulty)
      VALUES ('kilter','problem',40,11,1,10,'2025-01-05',18)`);
      await upsertClimbOpinion(tx, { ...key, rating: 5, difficulty: 25 });
      const read = async () =>
        rowsOf(
          await tx.execute(
            sql`SELECT ascensionist_count::int AS sends, display_difficulty AS grade,quality_average AS stars FROM board_climb_stats`,
          ),
        )[0];
      const preview = await rebuildOpinionStats(tx);
      assert.equal(preview[0].changedSends, 0);
      assert.equal(preview[0].staleSends, 1);
      assert.equal(preview[0].changedStars, 1);
      assert.deepEqual(await read(), { sends: 11, grade: 18, stars: null });
      assert.deepEqual(await rebuildOpinionStats(tx, true), preview);
      assert.deepEqual(await read(), { sends: 10, grade: 18, stars: 5 });
      process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
      const [rollback] = await rebuildOpinionStats(tx, true);
      assert.equal(rollback.staleSends, 0);
      assert.equal(rollback.changedStars, 1);
      assert.deepEqual(await read(), { sends: 10, grade: 18, stars: 2 });
    });
  },
);

void test('the reference calculation cannot overwrite a setter seed', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('spray','problem','setter')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(board_type,status,difficulty) VALUES ('spray','send',24)`);
    await tx.execute(
      sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty) VALUES ('spray','problem',40,16)`,
    );
    const [result] = await rebuildOpinionStats(tx, true);
    assert.equal(result.changedGrades, 1);
    assert.equal(result.largestGradeShift, 8);
    assert.deepEqual(
      rowsOf(await tx.execute(sql`SELECT display_difficulty AS grade,tick_graded_at FROM board_climb_stats`))[0],
      { grade: 16, tick_graded_at: null },
    );
  });
});

void test('retries rolled-back batches once per failure and resumes only after committed keys', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,boardsesh_ascensionist_count,ascensionist_count)
      SELECT 'kilter','a'||lpad(n::text,3,'0'),40,1,1 FROM generate_series(1,500) n`);
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','z','setter')`);
    await upsertClimbOpinion(tx, { ...key, climbUuid: 'z', rating: 5 });
    const failures = ['40P01', '40001', '55P03'];
    const wrapped = new Proxy(tx, {
      get(target, property, receiver) {
        if (property !== 'transaction') {
          return Reflect.get(target, property, receiver);
        }
        return (run: (batch: JobDatabase) => Promise<unknown>) =>
          target.transaction(async (batch) => {
            const result = await run(batch);
            const code = failures.shift();
            if (code) {
              throw new Error('retry', { cause: { code } });
            }
            return result;
          });
      },
    });
    let cursor: ClimbStatsKey | undefined;
    await assert.rejects(
      rebuildOpinionStats(wrapped, true, {
        checkpoint(last) {
          cursor = last;
          throw new Error('interrupted');
        },
      }),
      /interrupted/,
    );
    assert.deepEqual(cursor, { boardType: 'kilter', climbUuid: 'a500', angle: 40 });
    const resumed = await rebuildOpinionStats(tx, true, { after: cursor });
    assert.equal(resumed[0].keys, 1);
    assert.equal(resumed[0].changedStars, 1);
    assert.equal((await rebuildOpinionStats(tx))[0].keys, 501);
  });
});

void test('grade and star filters can seek the viewer, board and angle on the personal index', local, async () => {
  await withStats(async (tx) => {
    const directory = new URL('../../../../drizzle/', import.meta.url);
    const filename = readdirSync(directory).find((name) => name.endsWith('_personal_opinion_filters.sql'));
    assert.ok(filename);
    await tx.execute(sql.raw(readFileSync(new URL(filename, directory), 'utf8')));
    await tx.execute(sql`INSERT INTO board_climb_ratings (user_id,board_type,angle,climb_uuid,difficulty,difficulty_updated_at,rating,rating_updated_at)
      SELECT 'climber','kilter',n%50,'problem-'||n,19,now(),4,now() FROM generate_series(1,10000) n`);
    await tx.execute(sql`ANALYZE board_climb_ratings`);
    const grade = buildPersonalGradeSubquery({ boardType: 'kilter', angle: 40, userId: 'climber' });
    const filters = createClimbFilters(
      { board_name: 'kilter', layout_id: 1, size_id: 10, set_ids: [1, 20], angle: 40 },
      { useMyGrades: true, onlyRatedByMe: true, minUserRating: 3 },
      'climber',
    );
    const queries = [
      grade._.sql,
      ...filters.personalProgressConditions.map((condition) => sql`SELECT uuid FROM board_climbs WHERE ${condition}`),
    ];
    assert.equal(queries.length, 3);
    for (const query of queries) {
      const plan = JSON.stringify(rowsOf(await tx.execute(sql`EXPLAIN (FORMAT JSON) ${query}`)));
      assert.match(plan, /board_climb_ratings_personal_idx/);
    }
  });
});

void test('live stats pause after each 250-key checkpoint and the final partial batch', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,ascensionist_count)
      SELECT 'kilter','a'||lpad(n::text,3,'0'),40,1 FROM generate_series(1,500) n`);
    // The final key comes only from the ratings stream.
    await tx.execute(sql`INSERT INTO board_climbs VALUES ('kilter','a501','setter')`);
    await upsertClimbOpinion(tx, { ...key, climbUuid: 'a501', rating: 5 });
    const events: string[] = [];
    const [report] = await rebuildOpinionStats(tx, true, {
      checkpoint: (last) => events.push(last.climbUuid),
      livePace: {
        check() {},
        async afterCommit() {
          const [progress] = rowsOf<{ repaired: number }>(
            await tx.execute(sql`SELECT count(*)::int AS repaired FROM board_climb_stats WHERE ascensionist_count=0`),
          );
          events.push(`pause after ${progress.repaired}`);
        },
      },
    });
    assert.deepEqual(events, ['a250', 'pause after 250', 'a500', 'pause after 500', 'a501', 'pause after 501']);
    assert.equal(report.keys, 501);
    assert.equal(report.staleSends, 500);
    assert.equal(report.changedStars, 1);
  });
});

void test('a stats page that exhausts the budget cannot repair or checkpoint its keys', local, async () => {
  await withStats(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,ascensionist_count)
      VALUES ('kilter','problem',40,1)`);
    let pageReady = false;
    const slowPage = new Proxy(tx, {
      get(target, property, receiver) {
        if (property !== 'execute') {
          return Reflect.get(target, property, receiver);
        }
        return async (...args: Parameters<JobDatabase['execute']>) => {
          const page = await target.execute(...args);
          pageReady = true;
          return page;
        };
      },
    });
    const expired = new Error('Stats page exhausted the budget');
    await assert.rejects(
      rebuildOpinionStats(slowPage, true, {
        checkpoint: () => assert.fail('A slow page must not checkpoint'),
        livePace: {
          check() {
            if (pageReady) {
              throw expired;
            }
          },
          async afterCommit() {
            assert.fail('A slow page must not commit');
          },
        },
      }),
      (error) => error === expired,
    );
    const [stats] = rowsOf<{ sends: number }>(
      await tx.execute(sql`SELECT ascensionist_count::int AS sends FROM board_climb_stats`),
    );
    assert.equal(stats.sends, 1);
  });
});

type StatsStage = 'rebuild' | 'rollback';
const liveRevision = 'a'.repeat(40);

async function runLiveStats(tx: JobDatabase, stage: StatsStage, revision: string, afterCommit: () => Promise<void>) {
  process.env.BOARDSESH_CLIMB_OPINIONS = stage === 'rebuild' ? 'read' : 'write';
  await runOpinionStage(tx, stage, () => {}, { revision, pace: { check() {}, afterCommit } });
}

async function seedLiveStats(tx: JobDatabase) {
  await tx.execute(sql`UPDATE board_shared_syncs SET metadata=metadata || '{"liveCutover":true,"historyVerified":true}'
    WHERE table_name='__local_climb_opinion_baseline__'`);
  // The same climb straddles the page boundary. Resuming by UUID alone loses its second angle.
  await tx.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,ascensionist_count)
    SELECT 'kilter','a'||lpad(least(n,250)::text,3,'0'),CASE WHEN n=251 THEN 45 ELSE 40 END,1
    FROM generate_series(1,251) n`);
  return opinionBaseline(tx);
}

async function staleKeys(tx: JobDatabase) {
  const rows = rowsOf(
    await tx.execute(sql`SELECT climb_uuid AS climb, angle FROM board_climb_stats
      WHERE ascensionist_count<>0 ORDER BY climb_uuid, angle`),
  );
  return Array.from(rows);
}

async function interruptLiveStats(tx: JobDatabase, stage: StatsStage) {
  const baseline = await seedLiveStats(tx);
  const stop = new Error('Stop after first live stats commit');
  await assert.rejects(
    runLiveStats(tx, stage, liveRevision, async () => {
      throw stop;
    }),
    (error) => error === stop,
  );
  assert.deepEqual(await staleKeys(tx), [{ climb: 'a250', angle: 45 }]);
  assert.deepEqual((await opinionBaseline(tx)).metadata?.liveProgress, {
    stage,
    revision: liveRevision,
    cutoff: baseline.cutoff,
    after: { boardType: 'kilter', climbUuid: 'a250', angle: 40 },
  });
  // A fresh repair would clear both sentinels. A resume must leave the entire committed page alone.
  await tx.execute(sql`UPDATE board_climb_stats SET ascensionist_count=1
    WHERE climb_uuid IN ('a001','a250') AND angle=40`);
  return baseline;
}

for (const stage of ['rebuild', 'rollback'] as const) {
  void test(`live ${stage} resumes strictly after the committed angle and clears its cursor`, local, async () => {
    await withStats(async (tx) => {
      const baseline = await interruptLiveStats(tx, stage);
      let commits = 0;
      await runLiveStats(tx, stage, liveRevision, async () => {
        commits++;
      });
      assert.equal(commits, 1);
      assert.deepEqual(await staleKeys(tx), [
        { climb: 'a001', angle: 40 },
        { climb: 'a250', angle: 40 },
      ]);
      assert.deepEqual(await opinionBaseline(tx), baseline);
    });
  });
}

for (const [first, next, revision] of [
  ['rebuild', 'rollback', liveRevision],
  ['rollback', 'rebuild', liveRevision],
  ['rebuild', 'rebuild', 'b'.repeat(40)],
] as const) {
  const change = first === next ? 'a new revision' : `switching from ${first} to ${next}`;
  void test(`${change} restarts live stats from the first key`, local, async () => {
    await withStats(async (tx) => {
      const baseline = await interruptLiveStats(tx, first);
      let commits = 0;
      await runLiveStats(tx, next, revision, async () => {
        commits++;
      });
      assert.equal(commits, 2);
      assert.deepEqual(await staleKeys(tx), []);
      assert.deepEqual(await opinionBaseline(tx), baseline);
    });
  });
}

void test('a malformed live stats cursor blocks writes and remains available for investigation', local, async () => {
  await withStats(async (tx) => {
    await interruptLiveStats(tx, 'rebuild');
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=jsonb_set(metadata,'{liveProgress,after,angle}','"40"')
      WHERE table_name='__local_climb_opinion_baseline__'`);
    const before = await opinionBaseline(tx);
    const stale = await staleKeys(tx);
    await assert.rejects(
      runLiveStats(tx, 'rebuild', liveRevision, async () => {
        assert.fail('A malformed cursor must not commit');
      }),
      RolloutError,
    );
    assert.deepEqual(await staleKeys(tx), stale);
    assert.deepEqual(await opinionBaseline(tx), before);
  });
});

void test('a failed live cursor write rolls back the stats repairs in its batch', local, async () => {
  await withStats(async (tx) => {
    const baseline = await seedLiveStats(tx);
    const stale = await staleKeys(tx);
    await tx.execute(sql`ALTER TABLE board_shared_syncs ADD CONSTRAINT reject_stats_checkpoint
      CHECK (metadata #> '{liveProgress,after}' IS NULL)`);
    await assert.rejects(
      runLiveStats(tx, 'rebuild', liveRevision, async () => {
        assert.fail('A rejected checkpoint must not commit');
      }),
      (error: unknown) => {
        const cause = error instanceof Error ? (error.cause ?? error) : error;
        return cause instanceof Error && cause.message.includes('reject_stats_checkpoint');
      },
    );
    assert.deepEqual(await staleKeys(tx), stale);
    assert.deepEqual(await opinionBaseline(tx), baseline);
  });
});

void test('the rehearsal CLI cannot overwrite an interrupted live stats pass', local, async () => {
  await withStats(async (tx) => {
    await interruptLiveStats(tx, 'rebuild');
    const before = await opinionBaseline(tx);
    const stale = await staleKeys(tx);
    await assert.rejects(rebuildOpinionStats(tx, true), /protected checkpoint/i);
    assert.deepEqual(await opinionBaseline(tx), before);
    assert.deepEqual(await staleKeys(tx), stale);
  });
});
