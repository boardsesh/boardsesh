import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../../jobs/types';
import { withStats } from '../../climb-stats/__tests__/opinion-stats-fixture';
import { rowsOf } from '../../util/rows';
import { upsertClimbOpinion } from '..';
import { repairMoonBoardOpinions } from '../moonboard-repair';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };
const key = { userId: 'member', boardType: 'moonboard', climbUuid: 'problem', angle: 40 };

async function setup(tx: JobDatabase) {
  await tx.execute(sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  await tx.execute(sql`CREATE TEMP TABLE moonboard_logbook_entries (
    user_id text,account_id text,entry_id text,tick_uuid text,created_at timestamptz DEFAULT '2025-03-05T00:00Z')`);
  await tx.execute(sql`ALTER TABLE boardsesh_ticks ADD COLUMN edited_at timestamp`);
  await tx.execute(sql`UPDATE board_shared_syncs SET last_synchronized_at='2025-02-01T00:00Z',
    metadata='{"historyVerified":true}' WHERE table_name='__local_climb_opinion_baseline__'`);
  await tx.execute(sql`INSERT INTO board_climbs VALUES ('moonboard','problem',NULL)`);
  await tx.execute(sql`INSERT INTO board_climb_stats
    (board_type,climb_uuid,angle,upstream_quality_average,quality_average,display_difficulty,ascensionist_count)
    VALUES ('moonboard','problem',40,3,3,18,28)`);
}

async function receipt(tx: JobDatabase, id: string, day: string, rating: number | null, grade: number | null) {
  await tx.execute(sql`INSERT INTO moonboard_logbook_entries (user_id,account_id,entry_id,tick_uuid)
    SELECT 'member','external',${id},uuid_generate_v5(uuid_ns_url(), array_to_json(
      ARRAY['moonboard-logbook','member','external',${id}::text])::text)::text`);
  await tx.execute(sql`INSERT INTO boardsesh_ticks
    (user_id,uuid,board_type,origin,quality,difficulty,climbed_at,created_at)
    SELECT user_id,tick_uuid,'moonboard','moonboard_import',${rating},${grade},${day}::date + time '12:00','2025-03-05'
    FROM moonboard_logbook_entries WHERE entry_id=${id}`);
}

void test(
  'receipt recovery selects independent fields, respects native withdrawals and leaves public grades alone',
  local,
  async () => {
    await withStats(async (tx) => {
      await setup(tx);
      await receipt(tx, 'first', '2025-01-02', 5, 14);
      await receipt(tx, 'second', '2025-01-04', null, 16);
      await receipt(tx, 'third', '2025-01-03', 2, null);
      await upsertClimbOpinion(tx, { ...key, rating: 4, difficulty: 20, decidedAt: new Date('2025-01-01T01:00Z') });
      await tx.execute(sql`UPDATE board_climb_stats SET boardsesh_quality_sum=4,boardsesh_quality_count=1,
      boardsesh_difficulty_sum=20,boardsesh_difficulty_count=1,quality_average=3.7`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
      const [row] = rowsOf(
        await tx.execute(sql`SELECT rating,difficulty,rating_origin,difficulty_origin,
      rating_updated_at='2025-01-03T00:00Z' AS stars,difficulty_updated_at='2025-01-04T00:00Z' AS grade,
      rating_tick_uuid<>difficulty_tick_uuid AS independent FROM board_climb_ratings`),
      );
      assert.deepEqual(row, {
        rating: 2,
        difficulty: 16,
        rating_origin: 'moonboard_import',
        difficulty_origin: 'moonboard_import',
        stars: true,
        grade: true,
        independent: true,
      });
      assert.deepEqual(
        rowsOf(
          await tx.execute(sql`SELECT boardsesh_quality_sum,boardsesh_difficulty_count,
      quality_average,display_difficulty,ascensionist_count::int FROM board_climb_stats`),
        )[0],
        {
          boardsesh_quality_sum: null,
          boardsesh_difficulty_count: null,
          quality_average: 3,
          display_difficulty: 18,
          ascensionist_count: 28,
        },
      );
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
      await upsertClimbOpinion(tx, { ...key, rating: null, decidedAt: new Date('2025-01-05T00:00Z') });
      await receipt(tx, 'later', '2025-01-05', 5, 19);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
      assert.deepEqual(
        rowsOf(await tx.execute(sql`SELECT rating,rating_origin,difficulty FROM board_climb_ratings`))[0],
        { rating: null, rating_origin: 'native', difficulty: 19 },
      );
    });
  },
);

void test(
  'a standalone legacy attempt can gain a clock without claiming a supplier or changing its grade',
  local,
  async () => {
    await withStats(async (tx) => {
      await setup(tx);
      await receipt(tx, 'attempt', '2025-01-02', null, 17);
      await tx.execute(sql`INSERT INTO board_climb_ratings
      (board_type,climb_uuid,angle,user_id,rating,created_at,difficulty,difficulty_origin,difficulty_updated_at)
      VALUES ('moonboard','problem',40,'member',4,'2025-01-02 12:00',18,'native','2025-01-03')`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
      assert.deepEqual(
        rowsOf(
          await tx.execute(sql`SELECT rating,rating_tick_uuid,rating_origin,difficulty_origin,difficulty,
      rating_updated_at='2025-01-02T00:00Z' AS day FROM board_climb_ratings`),
        )[0],
        {
          rating: 4,
          rating_tick_uuid: null,
          rating_origin: 'moonboard_import',
          difficulty_origin: 'native',
          difficulty: 18,
          day: true,
        },
      );
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    });
  },
);

void test(
  'skip CSV, unverifiable or removed receipts, moves, content edits, future dates and pre-cutoff history',
  local,
  async () => {
    await withStats(async (tx) => {
      await setup(tx);
      for (const id of ['csv', 'claim', 'deleted', 'managed', 'edit', 'old', 'future']) {
        await receipt(tx, id, id === 'future' ? '2099-01-01' : '2025-01-02', 3, 15);
      }
      await tx.execute(sql`DELETE FROM moonboard_logbook_entries WHERE entry_id='csv'`);
      await tx.execute(sql`UPDATE moonboard_logbook_entries SET account_id='different' WHERE entry_id='claim'`);
      await tx.execute(
        sql`DELETE FROM boardsesh_ticks WHERE uuid IN (SELECT tick_uuid FROM moonboard_logbook_entries WHERE entry_id='deleted')`,
      );
      await tx.execute(sql`UPDATE boardsesh_ticks t SET opinion_managed=m.entry_id='managed',
      edited_at=CASE WHEN m.entry_id='edit' THEN timestamp '2025-04-01' END,
      created_at=CASE WHEN m.entry_id='old' THEN timestamp '2025-01-01' ELSE t.created_at END
      FROM moonboard_logbook_entries m WHERE t.uuid=m.tick_uuid`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
      assert.equal(rowsOf(await tx.execute(sql`SELECT 1 FROM board_climb_ratings`)).length, 0);
    });
  },
);
void test(
  'a later page can supply the winning UUID but stale evidence cannot undo a provider correction',
  local,
  async () => {
    await withStats(async (tx) => {
      await setup(tx);
      await receipt(tx, 'left', '2025-01-02', 2, 15);
      await receipt(tx, 'right', '2025-01-02', 4, 17);
      await tx.execute(sql`UPDATE boardsesh_ticks SET opinion_managed=true
      WHERE uuid=(SELECT max(tick_uuid) FROM moonboard_logbook_entries)`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
      await tx.execute(sql`UPDATE boardsesh_ticks SET opinion_managed=false`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
      assert.deepEqual(
        rowsOf(
          await tx.execute(sql`SELECT rating_tick_uuid=max(tick_uuid) AS stars,
       difficulty_tick_uuid=max(tick_uuid) AS grade FROM moonboard_logbook_entries CROSS JOIN board_climb_ratings
       GROUP BY rating_tick_uuid,difficulty_tick_uuid`),
        )[0],
        { stars: true, grade: true },
      );
      await tx.execute(sql`UPDATE board_climb_ratings SET rating=1,difficulty=18`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
      await tx.execute(sql`UPDATE boardsesh_ticks SET opinion_managed=true
      WHERE uuid=(SELECT max(tick_uuid) FROM moonboard_logbook_entries)`);
      assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    });
  },
);

void test('a future date stays ineligible after time passes and a deleted vote is never recreated', local, async () => {
  await withStats(async (tx) => {
    await setup(tx);
    await receipt(tx, 'too-late', '2025-04-02', 3, 15);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    await receipt(tx, 'on-time', '2025-02-03', 1, 12);
    await upsertClimbOpinion(tx, { ...key, rating: null, difficulty: null, decidedAt: new Date('2025-02-10T00:00Z') });
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
  });
});

void test('receipt pages wrap and revisit earlier commits, and defer to the protected rollout', local, async () => {
  await withStats(async (tx) => {
    await setup(tx);
    await receipt(tx, 'page', '2025-01-03', 3, 15);
    await tx.execute(sql`INSERT INTO moonboard_logbook_entries
      SELECT 'member','external',n::text,'!'||lpad(n::text,5,'0'),'2025-03-05' FROM generate_series(1,2000) n`);
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=metadata||'{"liveProgress":{"stage":"rebuild"}}'::jsonb
      WHERE table_name='__local_climb_opinion_baseline__'`);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=metadata-'liveProgress'
      WHERE table_name='__local_climb_opinion_baseline__'`);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
  });
});

void test('legacy stars on retired aliases follow the same canonical chain as their receipts', local, async () => {
  await withStats(async (tx) => {
    await setup(tx);
    await receipt(tx, 'retired', '2025-01-02', null, null);
    await tx.execute(sql`UPDATE boardsesh_ticks SET climb_uuid='old'`);
    await tx.execute(
      sql`INSERT INTO board_climb_aliases VALUES ('moonboard','old','new'),('moonboard','new','problem')`,
    );
    await tx.execute(sql`INSERT INTO board_climb_ratings
      (board_type,climb_uuid,angle,user_id,rating,created_at)
      VALUES ('moonboard','old',40,'member',4,'2025-01-02 12:00')`);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
    assert.deepEqual(
      rowsOf(await tx.execute(sql`SELECT rating,rating_origin FROM board_climb_ratings WHERE climb_uuid='problem'`))[0],
      { rating: 4, rating_origin: 'moonboard_import' },
    );
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 0);
  });
});

void test('an eastern time zone can record the next local day before midnight UTC', local, async () => {
  await withStats(async (tx) => {
    await setup(tx);
    await receipt(tx, 'sydney', '2025-03-06', 4, 16);
    await tx.execute(sql`UPDATE moonboard_logbook_entries SET created_at='2025-03-05T22:00Z'`);
    assert.equal((await repairMoonBoardOpinions(tx)).changedOpinions, 1);
    assert.deepEqual(
      rowsOf(await tx.execute(sql`SELECT rating_updated_at='2025-03-06T00:00Z' AS day FROM board_climb_ratings`))[0],
      { day: true },
    );
  });
});
