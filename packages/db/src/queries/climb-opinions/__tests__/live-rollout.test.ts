import { statsColumns } from '../../climb-stats/__tests__/opinion-stats-fixture';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { v5 as uuidv5 } from 'uuid';
import type { JobDatabase } from '../../../jobs/types';
import { USER_TICK_MUTATION_LOCK_SEED } from '../../ticks/user-tick-mutation-lock';
import { BusyTickBatch } from '../retry-batch';
import { boardClimbRatings } from '../../../schema/boards/unified';
import {
  canPublishLegacyGrades,
  holdGradePublication,
  opinionBaseline,
  protectGradeBaseline,
  sealOpinionHistory,
} from '../../climb-opinion-rollout';
import { rebuildOpinionStats } from '../../climb-stats/opinion-rebuild';
import { backfillClimbOpinions } from '../backfill';
import { upsertClimbOpinion } from '../index';
import { openLiveCheckpoint } from '../live-checkpoint';
import { opinionStage, runOpinionStage } from '../live-rollout';
import { key, withHistory } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };
const silent = () => {};

void test('only named rollout stages are accepted', () => {
  for (const invalid of [undefined, '', 'apply', 'read', 'hold ', 'toString']) {
    assert.throws(() => opinionStage(invalid), /Unknown/);
  }
  for (const stage of ['hold', 'backfill', 'rebuild', 'rollback']) {
    assert.equal(opinionStage(stage), stage);
  }
});

void test('hold requires fresh worker proof and cannot be bypassed with the older CLI', local, async () => {
  await withHistory(async (tx) => {
    await assert.rejects(runOpinionStage(tx, 'backfill', silent), /Hold grade/);
    await tx.execute(sql`UPDATE board_shared_syncs SET last_synchronized_at='2000-01-01'`);
    await assert.rejects(holdGradePublication(tx), /36 hours/);
    assert.equal(await canPublishLegacyGrades(tx), true);
  });

  await withHistory(async (tx) => {
    await runOpinionStage(tx, 'hold', silent);
    await runOpinionStage(tx, 'hold', silent);
    assert.equal(await canPublishLegacyGrades(tx), false);
    assert.equal((await opinionBaseline(tx)).cutoff, null);
    await assert.rejects(protectGradeBaseline(tx), /different preparation/);
    await assert.rejects(backfillClimbOpinions(tx, { apply: true }), /Seal/);
    await assert.rejects(runOpinionStage(tx, 'rollback', silent), /both history passes/);
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=metadata || '{"throughUser":"climber"}'::jsonb
      WHERE table_name='__local_climb_opinion_baseline__'`);
    await assert.rejects(sealOpinionHistory(tx), /partially processed/);
  });
});

void test('a legacy preparation can never move its cutoff into a rolling deployment', local, async () => {
  await withHistory(async (tx) => {
    await protectGradeBaseline(tx);
    const marker = await opinionBaseline(tx);
    await assert.rejects(holdGradePublication(tx), /already has a cutoff/);
    await assert.rejects(sealOpinionHistory(tx), /previous cutoff/);
    assert.deepEqual(await opinionBaseline(tx), marker);
  });
});

void test('include saves during deployment, preserve withdrawals and ignore post-cutoff prefills', local, async () => {
  await withHistory(async (tx) => {
    const messages: string[] = [];
    const log = (message: string) => messages.push(message);
    await runOpinionStage(tx, 'hold', log);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (quality, difficulty, climbed_at, created_at)
      VALUES (4, 22, '2025-02-01', clock_timestamp() AT TIME ZONE 'UTC')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (quality, difficulty, climbed_at, created_at, opinion_managed)
      VALUES (5, 16, '2025-02-03', clock_timestamp() AT TIME ZONE 'UTC', true)`);
    await upsertClimbOpinion(tx, { ...key, rating: null, decidedAt: new Date('2025-02-02') });
    await sealOpinionHistory(tx);
    const { cutoff } = await opinionBaseline(tx);
    assert.ok(cutoff);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (quality, difficulty, climbed_at, created_at)
      VALUES (5, 28, '2025-02-03', clock_timestamp() AT TIME ZONE 'UTC')`);
    await runOpinionStage(tx, 'backfill', log);
    assert.ok(messages.some((line) => line.includes('Replaying')));
    assert.doesNotMatch(messages.join(' '), /climber|problem/);
    const [vote] = await tx.select().from(boardClimbRatings);
    assert.equal(vote.rating, null);
    assert.equal(vote.difficulty, 22);
    assert.equal((await opinionBaseline(tx)).metadata?.historyVerified, true);
    await runOpinionStage(tx, 'backfill', log);
    assert.equal((await opinionBaseline(tx)).cutoff, cutoff);
    assert.equal(await canPublishLegacyGrades(tx), false);
    await assert.rejects(runOpinionStage(tx, 'rebuild', silent), /Stats mode/);
  });
});

void test('a first pass alone cannot unlock public stats, even after a restart', local, async () => {
  await withHistory(async (tx) => {
    await holdGradePublication(tx);
    await sealOpinionHistory(tx);
    await backfillClimbOpinions(tx, { apply: true });
    await assert.rejects(runOpinionStage(tx, 'rebuild', silent), /both history passes/);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    await assert.rejects(rebuildOpinionStats(tx, true), /live replay/);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    const messages: string[] = [];
    await runOpinionStage(tx, 'backfill', (line) => messages.push(line));
    assert.match(messages[0], /Replaying/);
    await tx.execute(sql`CREATE TEMP TABLE board_climb_stats ${statsColumns}`);
    await tx.execute(sql`CREATE TEMP TABLE board_climbs (board_type text,uuid text,user_id text)`);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    await runOpinionStage(tx, 'rebuild', silent);
    await assert.rejects(runOpinionStage(tx, 'rollback', silent), /Stats mode/);
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    await runOpinionStage(tx, 'rollback', silent);
    assert.equal(await canPublishLegacyGrades(tx), false);
  });
});

void test('a busy writer releases the other accounts before retrying the batch', local, async () => {
  const writer = postgres(process.env.MIGRATION_REPLAY_DB_URL!, { max: 1 });
  const seed = USER_TICK_MUTATION_LOCK_SEED;
  try {
    await withHistory(async (tx) => {
      await protectGradeBaseline(tx);
      await tx.execute(sql`INSERT INTO users VALUES ('other')`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks (quality) VALUES (3)`);
      await writer`SELECT pg_advisory_lock(hashtextextended('other', ${seed}::bigint))`;
      let conflicts = 0;
      const wrapped = new Proxy(tx, {
        get(target, property, receiver) {
          if (property !== 'transaction') {
            return Reflect.get(target, property, receiver);
          }
          return async (run: (batch: JobDatabase) => Promise<unknown>) => {
            try {
              return await target.transaction(run);
            } catch (error) {
              if (error instanceof BusyTickBatch) {
                conflicts++;
                const [result] =
                  await writer`SELECT pg_try_advisory_xact_lock(hashtextextended('climber', ${seed}::bigint)) AS available`;
                assert.equal(result.available, true);
                assert.equal((await opinionBaseline(tx)).metadata?.throughUser, undefined);
                await writer`SELECT pg_advisory_unlock(hashtextextended('other', ${seed}::bigint))`;
              }
              throw error;
            }
          };
        },
      });
      const counts = await backfillClimbOpinions(wrapped, { apply: true });
      assert.equal(conflicts, 1);
      assert.equal(counts.accounts, 2);
      assert.equal(counts.changes, 1);
    });
  } finally {
    await writer.end();
  }
});

void test('a managed MoonBoard move cannot receive old attempt stars from its new angle', local, async () => {
  await withHistory(async (tx) => {
    const uuid = uuidv5(JSON.stringify(['moonboard-logbook', 'climber', 'account', '1']), uuidv5.URL);
    await tx.execute(sql`INSERT INTO board_climb_ratings (board_type, climb_uuid, angle, user_id, rating, created_at)
      VALUES ('moonboard', 'problem', 40, 'climber', 4, '2025-01-03 12:00')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (uuid, board_type, origin, climbed_at, opinion_managed)
      VALUES (${uuid}, 'moonboard', 'moonboard_import', '2025-01-03 12:00', true)`);
    await tx.execute(sql`INSERT INTO moonboard_logbook_entries VALUES (${uuid}, 'climber', 'account', '1')`);
    await protectGradeBaseline(tx);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).restoredMoonAttempts, 0);
    const [vote] = await tx.select().from(boardClimbRatings);
    assert.equal(vote.rating, 4);
    assert.equal(vote.ratingOrigin, 'moonboard_import');
    assert.equal(vote.ratingTickUuid, null);
  });
});

void test(
  'stopping after the first paced batch preserves the cutoff and resumes at the next account',
  local,
  async () => {
    await withHistory(async (tx) => {
      await tx.execute(sql`INSERT INTO users VALUES ('friend')`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(user_id, quality, climbed_at)
      VALUES ('climber', 4, '2025-02-01'), ('friend', 2, '2025-02-02')`);
      await holdGradePublication(tx);
      await sealOpinionHistory(tx);
      const { cutoff } = await opinionBaseline(tx);
      assert.ok(cutoff);
      const checkpoints: string[] = [];
      const stop = new Error('Stop after the first commit');
      await assert.rejects(
        backfillClimbOpinions(tx, {
          apply: true,
          batchSize: 1,
          checkpoint: (last) => checkpoints.push(last),
          livePace: {
            check: silent,
            async afterCommit() {
              assert.deepEqual(checkpoints, ['climber']);
              throw stop;
            },
          },
        }),
        (error) => error === stop,
      );
      const votes = () =>
        tx
          .select({ userId: boardClimbRatings.userId, rating: boardClimbRatings.rating })
          .from(boardClimbRatings)
          .orderBy(boardClimbRatings.userId);
      const interrupted = await opinionBaseline(tx);
      assert.equal(interrupted.cutoff, cutoff);
      assert.equal(interrupted.metadata?.throughUser, 'climber');
      assert.equal(interrupted.metadata?.historyLoaded, undefined);
      assert.equal(interrupted.metadata?.historyVerified, undefined);
      assert.deepEqual(await votes(), [{ userId: 'climber', rating: 4 }]);
      await assert.rejects(runOpinionStage(tx, 'rebuild', silent), /both history passes/);

      await runOpinionStage(tx, 'backfill', silent);
      const finished = await opinionBaseline(tx);
      assert.equal(finished.cutoff, cutoff);
      assert.equal(finished.metadata?.throughUser, undefined);
      assert.equal(finished.metadata?.historyLoaded, true);
      assert.equal(finished.metadata?.historyVerified, true);
      assert.deepEqual(await votes(), [
        { userId: 'climber', rating: 4 },
        { userId: 'friend', rating: 2 },
      ]);
    });
  },
);

void test('a history page that consumes the remaining time never starts a write batch', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO boardsesh_ticks (quality, climbed_at) VALUES (4, '2025-02-01')`);
    await holdGradePublication(tx);
    await sealOpinionHistory(tx);
    const before = await opinionBaseline(tx);
    // Expire the budget when the planning transaction returns, without sleeping.
    let pageReady = false;
    const slowPage = new Proxy(tx, {
      get(target, property, receiver) {
        if (property !== 'transaction') {
          return Reflect.get(target, property, receiver);
        }
        return async (run: (batch: JobDatabase) => Promise<unknown>) => {
          assert.equal(pageReady, false, 'Started another transaction after planning exhausted the budget');
          const page = await target.transaction(run);
          pageReady = true;
          return page;
        };
      },
    });
    const expired = new Error('History page exhausted the budget');
    await assert.rejects(
      backfillClimbOpinions(slowPage, {
        apply: true,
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
    assert.deepEqual(await opinionBaseline(tx), before);
    assert.deepEqual(await tx.select().from(boardClimbRatings), []);
  });
});

const replayRevision = 'a'.repeat(40);

async function interruptReplay(tx: JobDatabase) {
  // The fixture's climber plus 50 friends make three batches of 25, 25 and 1.
  await tx.execute(sql`INSERT INTO users SELECT 'friend' || lpad(id::text, 2, '0') FROM generate_series(1, 50) AS id`);
  await tx.execute(sql`INSERT INTO boardsesh_ticks (quality, climbed_at) VALUES (4, '2025-02-01')`);
  await holdGradePublication(tx);
  await sealOpinionHistory(tx);
  await backfillClimbOpinions(tx, { apply: true });
  const { cutoff } = await opinionBaseline(tx);
  assert.ok(cutoff);
  const stop = new Error('Stopped after the first clean replay batch');
  await assert.rejects(
    runOpinionStage(tx, 'backfill', silent, {
      revision: replayRevision,
      pace: {
        check: silent,
        async afterCommit() {
          throw stop;
        },
      },
    }),
    (error) => error === stop,
  );
  const { metadata } = await opinionBaseline(tx);
  assert.equal(metadata?.historyLoaded, true);
  assert.equal(metadata?.historyVerified, undefined);
  assert.deepEqual(metadata?.liveProgress, { stage: 'replay', revision: replayRevision, cutoff, after: 'friend24' });
  return cutoff;
}

async function verifyReplay(tx: JobDatabase, cutoff: string, revision: string, expectedBatches: number) {
  let batches = 0;
  await runOpinionStage(tx, 'backfill', silent, {
    revision,
    pace: {
      check: silent,
      async afterCommit() {
        batches++;
      },
    },
  });
  assert.equal(batches, expectedBatches);
  const finished = await opinionBaseline(tx);
  assert.equal(finished.cutoff, cutoff);
  assert.equal(finished.metadata?.historyVerified, true);
  assert.equal(finished.metadata?.liveProgress, undefined);
}

void test('a fresh run at the same revision skips only the committed clean replay prefix', local, async () => {
  await withHistory(async (tx) => {
    const cutoff = await interruptReplay(tx);
    await assert.rejects(runOpinionStage(tx, 'rebuild', silent), /both history passes/);
    await verifyReplay(tx, cutoff, replayRevision, 2);
  });
});

void test('a different revision must verify even previously clean replay batches', local, async () => {
  await withHistory(async (tx) => {
    const cutoff = await interruptReplay(tx);
    await verifyReplay(tx, cutoff, 'b'.repeat(40), 3);
  });
});

void test('a malformed replay cursor blocks verification before any batch commits', local, async () => {
  await withHistory(async (tx) => {
    await interruptReplay(tx);
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=jsonb_set(metadata, '{liveProgress,after}', '42'::jsonb)
      WHERE table_name='__local_climb_opinion_baseline__'`);
    const before = await opinionBaseline(tx);
    await assert.rejects(
      runOpinionStage(tx, 'backfill', silent, {
        revision: replayRevision,
        pace: {
          check: silent,
          async afterCommit() {
            assert.fail('Unexpected batch commit');
          },
        },
      }),
      /checkpoint|cursor|progress/i,
    );
    assert.deepEqual(await opinionBaseline(tx), before);
  });
});

void test('a replay repair commits, discards the prefix and stops before the next batch', local, async () => {
  await withHistory(async (tx) => {
    const cutoff = await interruptReplay(tx);
    // Simulate missed historical votes in the second and third batches.
    await tx.execute(sql`INSERT INTO boardsesh_ticks (user_id, quality, climbed_at)
      VALUES ('friend25', 3, '2025-02-02'), ('friend50', 2, '2025-02-03')`);
    const repair = async () => {
      await assert.rejects(
        runOpinionStage(tx, 'backfill', silent, {
          revision: replayRevision,
          pace: { check: silent, async afterCommit() {} },
        }),
        /repair/i,
      );
      const { metadata } = await opinionBaseline(tx);
      assert.equal(metadata?.historyLoaded, true);
      assert.equal(metadata?.historyVerified, undefined);
      assert.equal(metadata?.liveProgress, undefined);
      return tx
        .select({ userId: boardClimbRatings.userId, rating: boardClimbRatings.rating })
        .from(boardClimbRatings)
        .orderBy(boardClimbRatings.userId);
    };
    const repaired = [
      { userId: 'climber', rating: 4 },
      { userId: 'friend25', rating: 3 },
    ];
    assert.deepEqual(await repair(), repaired);
    assert.deepEqual(await repair(), [...repaired, { userId: 'friend50', rating: 2 }]);
    await verifyReplay(tx, cutoff, replayRevision, 3);
  });
});

void test('a stale replay cannot commit repairs or publish verification over a newer checkpoint', local, async () => {
  await withHistory(async (tx) => {
    await interruptReplay(tx);
    const stale = await openLiveCheckpoint(tx, 'replay', replayRevision);
    await tx.execute(sql`UPDATE board_shared_syncs SET metadata=jsonb_set(metadata, '{liveProgress,after}', '"friend25"')
      WHERE table_name='__local_climb_opinion_baseline__'`);
    await tx.execute(
      sql`INSERT INTO boardsesh_ticks (user_id, quality, climbed_at) VALUES ('friend26', 3, '2025-02-02')`,
    );
    const before = await opinionBaseline(tx);
    await assert.rejects(backfillClimbOpinions(tx, { apply: true, replay: stale }), /checkpoint changed/i);
    await assert.rejects(stale.finish(tx, stale.after), /checkpoint changed/i);
    await assert.rejects(backfillClimbOpinions(tx, { apply: true }), /protected checkpoint/i);
    assert.deepEqual(await opinionBaseline(tx), before);
    assert.equal(before.metadata?.historyVerified, undefined);
    const votes = await tx.select({ userId: boardClimbRatings.userId }).from(boardClimbRatings);
    assert.deepEqual(votes, [{ userId: 'climber' }]);
  });
});
