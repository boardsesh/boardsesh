import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { boardClimbRatings as opinions } from '../../../schema/boards/unified';
import { protectGradeBaseline } from '../../climb-opinion-rollout';
import { backfillClimbOpinions } from '../backfill';
import { syncImportedTickOpinions } from '../import-ticks';
import { withHistory } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

void test('a Kilter grade copied onto a retired climb cannot redate the supplier vote', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_aliases VALUES ('kilter','old','problem')`);
    await tx.execute(sql`UPDATE board_climb_ratings SET climb_uuid='old'`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (climb_uuid, climbed_at, difficulty, origin, status, kilter_id)
      VALUES ('problem', '2026-01-03', 24, 'native','attempt', NULL),
             ('old', '2026-01-04', 21, 'kilter_pull','send','copy')`);
    await protectGradeBaseline(tx);
    const counts = await backfillClimbOpinions(tx, { apply: true });
    assert.equal(counts.excludedKilterCopies, 1);
    const [vote] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem'));
    assert.equal(vote.difficulty, 24);
    assert.equal(vote.difficultyOrigin, 'native');
    assert.equal(vote.ratingKilterId, 'upstream');
  }, true);
});

void test('replay cannot promote a copied send after Kilter corrects its grade', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO boardsesh_ticks
      (climbed_at, difficulty, origin, status, kilter_id, kilter_synced_at, quality)
      VALUES ('2026-01-04', 21, 'native', 'send', 'linked', '2026-01-04', 5)`);
    await protectGradeBaseline(tx);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).excludedKilterCopies, 1);
    // A same-date correction changes the supplier metadata but leaves
    // the historical grade on the linked native tick intact.
    await tx.execute(sql`UPDATE board_climb_ratings SET difficulty_grade_id=22,
      difficulty=22, kilter_source_checked=true`);
    const preview = await backfillClimbOpinions(tx, { apply: false });
    assert.equal(preview.changes, 0);
    assert.equal(preview.excludedKilterCopies, 1);
    assert.equal(preview.historicalStars, 1);
    assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
    const [vote] = await tx.select().from(opinions);
    assert.equal(vote.difficulty, 22);
    assert.equal(vote.difficultyOrigin, 'kilter_pull');
    assert.equal(vote.difficultyUpdatedAt?.toISOString(), '2026-01-02T00:00:00.000Z');
  }, true);
});

void test('Kilter supplier ties use the lowest provider ID for both fields on aliases', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(
      sql`INSERT INTO board_climb_aliases VALUES ('kilter','old','problem'), ('kilter','older','problem')`,
    );
    await tx.execute(sql`INSERT INTO board_climb_ratings
        (user_id,board_type,climb_uuid,angle,kilter_id,rating,difficulty_grade_id,created_at)
      VALUES ('climber','kilter','old',40,'z',1,14,'2026-01-01'),
             ('climber','kilter','older',40,'a',5,20,'2026-01-01')`);
    await protectGradeBaseline(tx);
    await backfillClimbOpinions(tx, { apply: true });
    const [vote] = await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem'));
    assert.equal(vote.ratingKilterId, 'a');
    assert.equal(vote.difficultyKilterId, 'a');
    assert.equal(vote.rating, 5);
    assert.equal(vote.difficulty, 20);
    assert.equal((await backfillClimbOpinions(tx, { apply: true })).changes, 0);
  });
});

for (const board of ['moonboard', 'tension']) {
  for (const first of ['a', 'z']) {
    void test(`${board} equal-date votes are independent of import pages starting with ${first}`, local, async () => {
      await withHistory(async (tx) => {
        const moon = board === 'moonboard';
        await tx.execute(sql`INSERT INTO board_climb_aliases VALUES (${board},'old','problem')`);
        for (const uuid of [first, first === 'a' ? 'z' : 'a']) {
          const smaller = uuid === 'a';
          const auroraSource = smaller ? 'json_import' : 'aurora_pull';
          const source = moon ? 'moonboard_csv' : auroraSource;
          const origin = moon ? 'moonboard_import' : source;
          await tx.execute(sql`INSERT INTO boardsesh_ticks
            (board_type,uuid,aurora_id,climb_uuid,climbed_at,origin,status,quality,difficulty)
            VALUES (${board},${uuid},${uuid},${smaller ? 'old' : 'problem'},'2025-01-02 12:00',
              ${origin},${smaller ? 'attempt' : 'send'},${smaller ? 2 : 5},${smaller ? 20 : null})`);
          await syncImportedTickOpinions(tx, 'climber', board, source, [uuid]);
        }
        const [vote] = await tx.select().from(opinions);
        assert.equal(vote.rating, 5);
        assert.equal(vote.difficulty, moon ? null : 20);
        assert.equal(vote.ratingOrigin, moon ? 'moonboard_import' : 'aurora_pull');
        assert.equal(
          (await syncImportedTickOpinions(tx, 'climber', board, moon ? 'moonboard_csv' : 'json_import', ['a'])).length,
          0,
        );
      });
    });
  }
}

void test('a verified MoonBoard send beats unmatched legacy stars on the same day after backfill', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_aliases VALUES
      ('moonboard','old-a','problem'),('moonboard','old-z','problem')`);
    await tx.execute(sql`INSERT INTO board_climb_ratings
        (user_id,board_type,climb_uuid,angle,rating,created_at)
      VALUES ('climber','moonboard','old-a',40,3,'2025-01-02 12:00'),
             ('climber','moonboard','old-z',40,5,'2025-01-02 12:00')`);
    await protectGradeBaseline(tx);
    await backfillClimbOpinions(tx, { apply: true });
    const current = async () => (await tx.select().from(opinions).where(eq(opinions.climbUuid, 'problem')))[0];
    assert.equal((await current()).rating, 5);
    assert.equal((await current()).ratingTickUuid, null);
    await tx.execute(sql`INSERT INTO boardsesh_ticks (board_type,uuid,climbed_at,origin,status,quality)
      VALUES ('moonboard','send','2025-01-02 12:00','moonboard_import','send',2)`);
    await syncImportedTickOpinions(tx, 'climber', 'moonboard', 'moonboard_csv', ['send']);
    assert.equal((await current()).rating, 2);
    assert.equal((await current()).ratingTickUuid, 'send');
  });
});
