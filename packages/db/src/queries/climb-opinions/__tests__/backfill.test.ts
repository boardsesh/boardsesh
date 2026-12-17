import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { boardseshTicks } from '../../../schema/app/ascents';
import { boardClimbRatings as opinions } from '../../../schema/boards/unified';
import { gradeBaselineProtected, protectGradeBaseline, recordGradeGuardSeen } from '../../climb-opinion-rollout';
import { backfillClimbOpinions } from '../backfill';
import { upsertClimbOpinion, withdrawClimbOpinionIfNoTicks } from '../index';
import { key, withHistory } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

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
      excludedUpdates: 0,
      excludedKilterCopies: 0,
      restoredMoonAttempts: 0,
      excludedCatalogueGrades: 0,
      historicalStars: 2,
      historicalGrades: 1,
      projectedStars: 2,
      projectedGrades: 1,
    });
    assert.deepEqual(await tx.select().from(opinions), []);
    assert.equal(await gradeBaselineProtected(tx), false);
    await protectGradeBaseline(tx);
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
    await protectGradeBaseline(tx);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).excludedKilterCopies, 1);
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

void test('a session touch cannot promote a copied Kilter grade on a linked native send', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO boardsesh_ticks(climbed_at, difficulty, status, kilter_id, kilter_synced_at)
      VALUES ('2026-01-03', 22, 'attempt', NULL, NULL),
             ('2026-01-04', 21, 'send', 'linked', '2026-01-04')`);
    await protectGradeBaseline(tx);
    await tx.execute(sql`UPDATE boardsesh_ticks SET updated_at='2099-01-01' WHERE kilter_id = 'linked'`);
    const preview = await backfillClimbOpinions(tx, { apply: false });
    assert.equal(preview.excludedKilterCopies, 1);
    assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
    const [vote] = await tx.select().from(opinions);
    assert.equal(vote.difficulty, 22);
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-03T00:00:00.000Z');
  }, true);
});

void test('unverified live metadata cannot borrow a legacy source date on a repeat migration', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`UPDATE board_climb_ratings SET difficulty_grade_id=NULL`);
    await protectGradeBaseline(tx);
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
    await protectGradeBaseline(tx);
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
    await protectGradeBaseline(tx);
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
    await protectGradeBaseline(tx);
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
      await protectGradeBaseline(tx);
      await assert.rejects(backfillClimbOpinions(tx, { apply: true, afterUserId: 'friend' }), /Checkpoint ahead/);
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
    await protectGradeBaseline(tx);
    await backfillClimbOpinions(tx, { apply: true });
    await tx.execute(sql`UPDATE boardsesh_ticks SET angle=45,updated_at='2100-01-01'`);
    await withdrawClimbOpinionIfNoTicks(tx, key);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
    assert.equal((await tx.select().from(opinions).where(eq(opinions.angle, 45))).length, 0);
  });
});

void test('apply requires preparation and preparation requires a recent guarded worker run', local, async () => {
  await withHistory(async (tx) => {
    await assert.rejects(backfillClimbOpinions(tx, { apply: true }), /--prepare/);
    await tx.execute(sql`UPDATE board_shared_syncs SET last_synchronized_at='2001-01-01'`);
    await assert.rejects(protectGradeBaseline(tx), /36 hours/);
    assert.equal(await gradeBaselineProtected(tx), false);
    await recordGradeGuardSeen(tx);
    await protectGradeBaseline(tx);
    await protectGradeBaseline(tx);
    assert.equal(await gradeBaselineProtected(tx), true);
  });
});

void test(
  'replaying a partial batch includes untouched opinions despite session changes only on pending accounts',
  local,
  async () => {
    await withHistory(async (tx) => {
      await tx.execute(sql`INSERT INTO users VALUES ('friend'), ('last')`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(user_id, quality, climbed_at)
      SELECT 'friend', 4, '2025-01-01' FROM generate_series(1,201)`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(user_id, quality, climbed_at)
      VALUES ('climber', 5, '2025-01-01'), ('last', 1, '2025-01-01')`);
      await protectGradeBaseline(tx);
      await assert.rejects(
        backfillClimbOpinions(tx, {
          apply: true,
          checkpoint() {
            throw new Error('lost cursor');
          },
        }),
        /lost cursor/,
      );
      await tx.execute(
        sql`UPDATE boardsesh_ticks SET updated_at='2099-01-01', angle=CASE WHEN user_id='climber' THEN 45 ELSE 40 END`,
      );
      const batches: string[] = [];
      const result = await backfillClimbOpinions(tx, {
        apply: true,
        checkpoint(id) {
          batches.push(id);
        },
      });
      assert.deepEqual(batches, ['climber', 'friend', 'last']);
      assert.equal(result.excludedUpdates, 1);
      assert.equal(result.changes, 2);
      assert.equal((await tx.select().from(opinions).where(eq(opinions.angle, 45))).length, 0);
      assert.equal((await backfillClimbOpinions(tx, { apply: false })).excludedUpdates, 203);
    });
  },
);

void test('standalone MoonBoard stars compete at UTC midnight, ignoring unverified timestamps', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
      VALUES ('moonboard','problem',40,'climber',5,'2025-01-03 12:00'),
      ('moonboard','future',40,'climber',1,'2025-01-04 12:00'),
      ('moonboard','unknown',40,'climber',1,'2025-01-03 12:01')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(board_type, quality, difficulty, climbed_at)
      VALUES ('moonboard', 2, 20, '2025-01-02 20:00')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(board_type, climb_uuid, origin, quality, climbed_at, created_at)
      VALUES ('moonboard', 'morning', 'moonboard_import', 4, '2025-01-03 12:00', '2025-01-03 07:00'),
             ('moonboard', 'later', 'moonboard_import', 3, '2025-01-03 12:00', '2025-01-03 09:00')`);
    await protectGradeBaseline(tx);
    await tx.execute(sql`UPDATE board_shared_syncs SET last_synchronized_at='2025-01-03T08:00:00Z'
      WHERE table_name='__local_climb_opinion_baseline__'`);
    const result = await backfillClimbOpinions(tx, { apply: true });
    assert.equal(result.keys, 2);
    const [morning] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'morning'));
    assert.equal(morning.ratingUpdatedAt?.toISOString(), '2025-01-03T00:00:00.000Z');
    const [vote] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem'));
    assert.equal(vote.rating, 5);
    assert.equal(vote.ratingOrigin, 'moonboard_import');
    assert.equal(vote.ratingUpdatedAt?.toISOString(), '2025-01-03T00:00:00.000Z');
    assert.equal(vote.difficulty, 20);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
  });
});

void test('restores only an identifiable legacy MoonBoard attempt before replacing its vote', local, async () => {
  await withHistory(async (tx) => {
    const attempts = [
      'one',
      'unrated',
      'ambiguous',
      'ambiguous',
      'has-stars',
      'missing',
      'late',
      'claimed',
      'partial',
      'partial',
    ];
    await tx.execute(
      sql`INSERT INTO board_climb_aliases VALUES ('moonboard','old','retired'),('moonboard','retired','one')`,
    );
    await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
      SELECT 'moonboard', name, 40, 'climber', 4, timestamp '2025-01-03 12:00'
      FROM unnest(ARRAY['one','ambiguous','has-stars','missing','late','claimed','partial']) AS name`);
    for (const [index, name] of attempts.entries()) {
      const entry = String(index);
      const uuid =
        name === 'claimed'
          ? 'cc209781-65a1-47ad-b682-d7ead4ee381c'
          : uuidv5(JSON.stringify(['moonboard-logbook', 'climber', 'account', entry]), uuidv5.URL);
      await tx.execute(sql`INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, quality, origin, climbed_at, created_at)
        VALUES (${uuid},'moonboard',${name === 'one' ? 'old' : name},${name === 'has-stars' ? 2 : null},
          'moonboard_import','2025-01-03 12:00',${name === 'late' ? '2025-02-01' : '2025-01-04'})`);
      if (name !== 'missing' && (name !== 'partial' || index === attempts.indexOf('partial'))) {
        await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES (${uuid},'climber','account',${entry})`);
      }
    }
    await tx.execute(sql`INSERT INTO boardsesh_ticks (uuid,board_type,climb_uuid,quality,status,origin,climbed_at)
      VALUES ('same-day','moonboard','unrated',5,'send','moonboard_import','2025-01-03 12:00'),
             ('newer','moonboard','one',3,'send','native','2025-01-05')`);
    await protectGradeBaseline(tx);
    await tx.execute(sql`UPDATE board_shared_syncs SET last_synchronized_at='2025-01-10T00:00:00Z'
      WHERE table_name='__local_climb_opinion_baseline__'`);
    const history = async () => {
      const attempts = await tx
        .select({ quality: boardseshTicks.quality })
        .from(boardseshTicks)
        .where(eq(boardseshTicks.status, 'attempt'))
        .orderBy(boardseshTicks.id);
      return attempts.map((tick) => tick.quality);
    };
    const preview = await backfillClimbOpinions(tx, { apply: false });
    assert.deepEqual(await history(), [null, null, null, null, 2, null, null, null, null, null]);
    const applied = await backfillClimbOpinions(tx, { apply: true });
    assert.deepEqual(await history(), [4, null, null, null, 2, null, null, null, null, null]);
    assert.equal(preview.restoredMoonAttempts, 1);
    assert.equal(applied.restoredMoonAttempts, 1);
    const [vote] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'one'));
    assert.equal(vote.rating, 3);
    assert.equal(vote.ratingOrigin, 'native');
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).restoredMoonAttempts, 0);
    assert.deepEqual(await history(), [4, null, null, null, 2, null, null, null, null, null]);
  });
});

void test(
  'a legacy rating on chained IDs uses the matched attempt for ties and cannot undo a clear',
  local,
  async () => {
    await withHistory(async (tx) => {
      const attempt = uuidv5(JSON.stringify(['moonboard-logbook', 'climber', 'account', '1']), uuidv5.URL);
      const send = '00000000-0000-5000-a000-000000000001';
      const retired = '00000000-0000-5000-a000-000000000000';
      await tx.execute(sql`INSERT INTO board_climb_aliases VALUES
        ('moonboard', ${retired}, 'intermediate'), ('moonboard','intermediate','problem'), ('moonboard','problem','problem')`);
      await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
      VALUES ('moonboard',${retired},40,'climber',4,'2025-01-03 12:00')`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks (uuid, board_type, status, quality, origin, climbed_at)
      VALUES (${attempt},'moonboard','attempt',NULL,'moonboard_import','2025-01-03 12:00'),
             (${send},'moonboard','send',2,'moonboard_import','2025-01-03 12:00')`);
      await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES
        (${attempt},'climber','account','1'), (${send},'climber','account','2')`);
      await tx.execute(sql`INSERT INTO logbook_changes VALUES ('climber',${send},'2025-01-04')`);
      await protectGradeBaseline(tx);
      const readAttempt = async () =>
        (
          await tx
            .select({ quality: boardseshTicks.quality })
            .from(boardseshTicks)
            .where(eq(boardseshTicks.uuid, attempt))
        )[0].quality;
      assert.equal((await backfillClimbOpinions(tx, { apply: true })).restoredMoonAttempts, 1);
      assert.equal(await readAttempt(), 4);
      const [vote] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem'));
      assert.equal(vote.rating, 4);
      await tx.execute(sql`UPDATE boardsesh_ticks SET quality=NULL,updated_at=clock_timestamp() WHERE uuid=${attempt}`);
      await upsertClimbOpinion(tx, { ...key, boardType: 'moonboard', rating: null });
      assert.equal((await backfillClimbOpinions(tx, { apply: true })).restoredMoonAttempts, 0);
      assert.equal(await readAttempt(), null);
      const [cleared] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem'));
      assert.equal(cleared.rating, null);
    });
  },
);

void test('MoonBoard votes follow retired IDs to their terminal climb and skip looping aliases', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_aliases VALUES
      ('moonboard','older','old'),('moonboard','old','problem'),('moonboard','a','b'),('moonboard','b','a')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(board_type,climb_uuid,quality,difficulty,climbed_at)
      VALUES ('moonboard','older',4,17,'2025-01-03'), ('moonboard','a',1,20,'2025-01-04')`);
    await protectGradeBaseline(tx);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 1);
    const [vote] = await tx.select().from(opinions);
    assert.deepEqual([vote.climbUuid, vote.rating, vote.difficulty], ['problem', 4, 17]);
  });
});

for (const change of ['deleted', 'converted to a send', 'missing change history']) {
  void test(`a project ${change} before migration cannot give another attempt its stars`, local, async () => {
    await withHistory(async (tx) => {
      const ids = ['1', '2'].map((entry) =>
        uuidv5(JSON.stringify(['moonboard-logbook', 'climber', 'account', entry]), uuidv5.URL),
      );
      const [rated, blank] = ids;
      await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
        VALUES ('moonboard','problem',40,'climber',5,'2025-01-03 12:00')`);
      await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES
        (${rated},'climber','account','1'), (${blank},'climber','account','2')`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,origin,climbed_at)
        VALUES (${blank},'moonboard','moonboard_import','2025-01-03 12:00')`);
      await tx.execute(sql`INSERT INTO logbook_changes VALUES ('climber',${blank},'2025-01-04')`);
      if (change !== 'deleted') {
        await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,status,origin,climbed_at)
          VALUES (${rated},'moonboard','send','moonboard_import','2025-01-03 12:00')`);
      }
      if (change !== 'missing change history') {
        await tx.execute(sql`INSERT INTO logbook_changes VALUES
          ('climber',${rated},'2025-01-04'), ('climber',${rated},'2025-01-05')`);
      }
      await protectGradeBaseline(tx);
      assert.equal((await backfillClimbOpinions(tx, { apply: false })).restoredMoonAttempts, 0);
      assert.equal((await backfillClimbOpinions(tx, { apply: true })).restoredMoonAttempts, 0);
      const [attempt] = await tx
        .select({ quality: boardseshTicks.quality })
        .from(boardseshTicks)
        .where(eq(boardseshTicks.uuid, blank));
      assert.equal(attempt.quality, null);
      assert.equal((await tx.select().from(opinions))[0].rating, 5);
    });
  });
}

void test('a full MoonBoard logbook fits one bounded batch with edited and untouched sends', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`CREATE TEMP TABLE entries AS
      SELECT i::text AS entry, ((i+1)/2)::text AS climb, i%2=1 AS project,
        uuid_generate_v5(uuid_ns_url(), array_to_json(
          ARRAY['moonboard-logbook','climber','account',i::text])::text)::text AS uuid
      FROM generate_series(1,10000) i`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,status,origin,climbed_at)
      SELECT uuid,'moonboard',climb,CASE WHEN project THEN 'attempt' ELSE 'send' END,'moonboard_import',
        timestamp '2025-01-03 12:00' FROM entries`);
    await tx.execute(sql`INSERT INTO moonboard_logbook_entries
      SELECT uuid,'climber','account',entry FROM entries`);
    await tx.execute(sql`INSERT INTO logbook_changes
      SELECT 'climber',uuid,timestamp '2025-01-04' FROM entries
      UNION ALL SELECT 'climber',uuid,timestamp '2025-02-01' FROM entries WHERE NOT project AND climb::int%2=0`);
    await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
      SELECT 'moonboard',climb,40,'climber',4,timestamp '2025-01-03 12:00' FROM entries WHERE project`);
    await protectGradeBaseline(tx);
    // Preview before statistics reflect the new import, then apply after refresh.
    const preview = await backfillClimbOpinions(tx, { apply: false });
    await tx.execute(sql`ANALYZE boardsesh_ticks, moonboard_logbook_entries, logbook_changes, board_climb_ratings`);
    assert.equal(preview.restoredMoonAttempts, 2500);
    assert.equal(preview.historicalStars, 5000);
    assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
  });
});
