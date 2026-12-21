import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import type { JobDatabase } from '../../../jobs/types';
import { boardClimbRatings as opinions } from '../../../schema/boards/unified';
import { gradeBaselineProtected } from '../../climb-opinion-rollout';
import { backfillClimbOpinions } from '../backfill';
import { upsertClimbOpinion, withdrawClimbOpinionIfNoTicks } from '../index';
import { inOpinionFixture, key } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

async function withHistory(check: (tx: JobDatabase) => Promise<void>, seedLegacy = false) {
  const previous = process.env.BOARDSESH_CLIMB_OPINIONS;
  try {
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    await inOpinionFixture(async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE users (id text PRIMARY KEY)`);
      await tx.execute(sql`INSERT INTO users VALUES ('climber')`);
      await tx.execute(sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
      await tx.execute(
        sql`CREATE TEMP TABLE moonboard_logbook_entries (tick_uuid text, user_id text, account_id text, entry_id text)`,
      );
      await tx.execute(sql`CREATE TEMP TABLE board_shared_syncs (
        board_type text, table_name text, last_synchronized_at text, metadata jsonb,
        PRIMARY KEY (board_type, table_name)
      )`);
      await check(tx);
    }, seedLegacy);
  } finally {
    if (previous === undefined) {
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
    } else {
      process.env.BOARDSESH_CLIMB_OPINIONS = previous;
    }
  }
}

void test('preview matches independent winners, including attempts, aliases, backdates and ties', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_aliases VALUES ('kilter', 'old', 'problem')`);
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, climb_uuid, angle, quality, difficulty, status, board_id, climbed_at, created_at)
      VALUES ('a', 'problem', 40, 1, 11, 'send', 1, '2026-01-01', '2026-01-07'),
             ('b', 'problem', 40, 3, NULL, 'flash', 1, '2026-01-02', '2026-01-02'),
             ('c', 'problem', 40, 4, NULL, 'send', 2, '2026-01-02', '2026-01-02'),
             ('d', 'old', 40, NULL, 22, 'attempt', 9, '2026-01-03', '2026-01-03'),
             ('e', 'problem', 40, NULL, NULL, 'send', 1, '2026-01-04', '2026-01-04'),
             ('f', 'other', 30, 1, NULL, 'attempt', 1, '2026-01-04', '2026-01-04')
    `);
    const preview = await backfillClimbOpinions(tx, { apply: false });
    assert.deepEqual(preview, {
      accounts: 1,
      keys: 2,
      changes: 2,
      historicalStars: 2,
      historicalGrades: 1,
      projectedStars: 2,
      projectedGrades: 1,
    });
    assert.deepEqual(await tx.select().from(opinions), []);
    assert.equal(await gradeBaselineProtected(tx), false);
    assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
    assert.equal(await gradeBaselineProtected(tx), true);
    const [vote] = await tx.select().from(opinions).where(eq(opinions.angle, 40));
    assert.equal(vote.climbUuid, key.climbUuid);
    assert.equal(vote.rating, 4);
    assert.equal(vote.difficulty, 22);
    assert.equal(vote.difficultyStatus, 'attempt');
    assert.equal(vote.difficultyBoardId, 9);
    assert.equal(vote.ratingUpdatedAt?.toISOString(), '2026-01-02T00:00:00.000Z');
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-03T00:00:00.000Z');
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
    await tx.execute(sql`DELETE FROM boardsesh_ticks WHERE climb_uuid = 'problem'`);
    assert.equal(await withdrawClimbOpinionIfNoTicks(tx, key), false);
  });
});

void test('Kilter uses only verifiable times and never re-dates a grade copied onto a log', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`
      INSERT INTO board_climb_ratings (board_type, climb_uuid, angle, user_id, kilter_id, rating, difficulty_grade_id)
      VALUES ('kilter', 'unknown', 40, 'climber', 'other', 1, 19)
    `);
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (climb_uuid, climbed_at, quality, difficulty, origin, kilter_id)
      VALUES ('problem', '2026-01-01', 1, 18, 'native', NULL),
             ('problem', '2026-01-04', NULL, 21, 'kilter_pull', 'linked'),
             ('problem', '2026-01-03', 4, NULL, 'native', NULL),
             ('unknown', '2026-01-01', 5, 23, 'native', NULL)
    `);
    await tx.execute(sql`UPDATE boardsesh_ticks SET status = 'send' WHERE kilter_id = 'linked'`);
    await backfillClimbOpinions(tx, { apply: true });
    const [vote, unknown] = await tx.select().from(opinions).orderBy(opinions.climbUuid);
    assert.equal(vote.rating, 4);
    assert.equal(vote.ratingOrigin, 'native');
    assert.equal(vote.difficulty, 21);
    assert.equal(vote.difficultyOrigin, 'kilter_pull');
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-02T00:00:00.000Z');
    assert.equal(vote.kilterId, 'upstream');
    assert.equal(vote.ratingKilterId, null);
    assert.equal(vote.difficultyKilterId, 'upstream');
    assert.equal(vote.comment, 'memo');
    assert.equal(unknown.rating, 5);
    assert.equal(unknown.difficulty, 23);
    assert.equal(unknown.difficultyGradeId, 19);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
  }, true);
});

void test('unverified live metadata cannot borrow a legacy source date on a repeat migration', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`UPDATE board_climb_ratings SET difficulty_grade_id=NULL`);
    await backfillClimbOpinions(tx, { apply: true });
    await tx.execute(sql`UPDATE board_climb_ratings SET difficulty_grade_id=22,kilter_source_checked=true`);
    const repeated = await backfillClimbOpinions(tx, { apply: true });
    assert.equal(repeated.historicalGrades, 0);
    assert.equal(repeated.changes, 0);
    assert.equal((await tx.select().from(opinions))[0].difficulty, null);
  }, true);
});

void test('future source times never block a verified opinion or change on retry', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (climbed_at, origin, quality, difficulty)
      VALUES ('2025-06-01', 'native', 3, 19), ('2099-01-01','json_import',5,27)
    `);
    await tx.execute(sql`UPDATE board_climb_ratings SET created_at='2099-01-02', updated_at='2099-01-03'`);
    const preview = await backfillClimbOpinions(tx, { apply: false });
    assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
    const [vote] = await tx.select().from(opinions);
    assert.equal(vote.rating, 3);
    assert.equal(vote.difficulty, 19);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
  }, true);
});

void test('a claimed native MoonBoard tick retains its personal grade and exact time', local, async () => {
  await withHistory(async (tx) => {
    const native = 'c428774b-28e0-4927-841b-2276d9bd1746';
    const csv = uuidv5('moonboard-import', uuidv5.URL);
    await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES
      (${native}, 'climber','account','existing'),(${csv},'climber','account','other')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (board_type,uuid,origin,quality,difficulty,climbed_at)
      VALUES ('moonboard',${native},'moonboard_import',5,22,'2026-01-02 18:00'),
             ('moonboard',${csv},'moonboard_import',NULL,28,'2026-01-03 12:00'),
             ('moonboard','earlier','native',1,16,'2026-01-02 15:00')`);
    await backfillClimbOpinions(tx, { apply: true });
    const [vote] = await tx.select().from(opinions);
    assert.equal(vote.rating, 5);
    assert.equal(vote.difficulty, 22);
    assert.equal(vote.difficultyOrigin, 'native');
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-02T18:00:00.000Z');
  });
});

void test('MoonBoard day precision and personal grades exclude CSV catalogue grades', local, async () => {
  await withHistory(async (tx) => {
    const connected = uuidv5(JSON.stringify(['moonboard-logbook', 'climber', 'account', 'entry']), uuidv5.URL);
    await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES
      (${connected}, 'climber', 'account', 'entry'), ('csv', 'climber', 'account', 'claimed')`);
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (board_type, uuid, quality, difficulty, origin, climbed_at)
      VALUES ('moonboard', ${connected}, NULL, 20, 'moonboard_import', '2026-01-01 12:00'),
             ('moonboard', 'csv', 5, 28, 'moonboard_import', '2026-01-02 12:00'),
             ('moonboard', 'morning', 4, NULL, 'native', '2026-01-02 08:00')
    `);
    await backfillClimbOpinions(tx, { apply: true });
    const [vote] = await tx.select().from(opinions);
    assert.equal(vote.rating, 4);
    assert.equal(vote.difficulty, 20);
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-01T00:00:00.000Z');
  });
});

void test(
  'resume after interruption preserves concurrent edits, withdrawals and later untouched repeats',
  local,
  async () => {
    await withHistory(async (tx) => {
      await tx.execute(sql`INSERT INTO users VALUES ('friend')`);
      await tx.execute(sql`
      INSERT INTO boardsesh_ticks (user_id, quality, difficulty, climbed_at)
      VALUES ('climber', 1, 10, '2026-01-01'), ('friend', 2, 20, '2026-01-01')
    `);
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
      await assert.rejects(backfillClimbOpinions(tx, { apply: true }), /enable all opinion writers/);
      assert.equal(await gradeBaselineProtected(tx), false);
      process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
      let cursor: string | undefined;
      await assert.rejects(
        backfillClimbOpinions(tx, {
          apply: true,
          batchSize: 1,
          checkpoint(lastUserId) {
            cursor = lastUserId;
            throw new Error('interrupted');
          },
        }),
        /interrupted/,
      );
      assert.equal(cursor, 'climber');
      assert.equal(await gradeBaselineProtected(tx), true);
      await upsertClimbOpinion(tx, {
        ...key,
        userId: 'friend',
        rating: null,
        difficulty: 24,
        decidedAt: new Date('2026-01-03'),
      });
      await tx.execute(sql`
      INSERT INTO boardsesh_ticks (user_id, quality, difficulty, climbed_at, created_at)
      VALUES ('friend', 5, 30, '2026-01-04', '2100-01-01')
    `);
      const resumed = await backfillClimbOpinions(tx, { apply: true, afterUserId: cursor });
      assert.equal(resumed.accounts, 1);
      assert.equal(resumed.changes, 0);
      assert.equal(resumed.projectedStars, 0);
      assert.equal(resumed.projectedGrades, 1);
      assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
      const [vote] = await tx.select().from(opinions).where(eq(opinions.userId, 'friend'));
      assert.equal(vote.rating, null);
      assert.equal(vote.difficulty, 24);
    });
  },
);

void test('moving a historical tick cannot create a new vote on a later backfill', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO boardsesh_ticks (quality,difficulty,climbed_at) VALUES (4,20,'2025-04-03')`);
    await backfillClimbOpinions(tx, { apply: true });
    await tx.execute(sql`UPDATE boardsesh_ticks SET angle=45,updated_at='2100-01-01'`);
    await withdrawClimbOpinionIfNoTicks(tx, key);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
    assert.equal((await tx.select().from(opinions).where(eq(opinions.angle, 45))).length, 0);
  });
});
