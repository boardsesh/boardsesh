import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { boardClimbRatings } from '../../../schema/boards/unified';
import { buildClimbOpinionValues, upsertClimbOpinion, withdrawClimbOpinionIfNoTicks } from '../index';
import { syncImportedTickOpinions } from '../import-ticks';
import { inOpinionFixture, key, withHistory } from './opinion-fixture';

const first = new Date('2026-01-01T00:00:00Z');
const second = new Date('2026-01-02T00:00:00Z');
const third = new Date('2026-01-03T00:00:00Z');

void test('an untouched field has no decision stamp, an explicit clear does', () => {
  const vote = buildClimbOpinionValues({ ...key, difficulty: 20, decidedAt: first, status: 'attempt', boardId: 7 });
  assert.deepEqual(vote, {
    ...key,
    difficulty: 20,
    difficultyStatus: 'attempt',
    difficultyBoardId: 7,
    difficultyOrigin: 'native',
    difficultyUpdatedAt: first,
  });
  assert.deepEqual(buildClimbOpinionValues({ ...key, rating: null, decidedAt: third }), {
    ...key,
    rating: null,
    ratingOrigin: 'native',
    ratingUpdatedAt: third,
  });
});

void test('an unknown source date, unmapped ID or invalid star count cannot change a vote', () => {
  assert.deepEqual(buildClimbOpinionValues({ ...key, origin: 'kilter_pull', rating: 3 }), key);
  assert.deepEqual(buildClimbOpinionValues({ ...key, decidedAt: new Date(NaN), difficulty: 20 }), key);
  assert.deepEqual(buildClimbOpinionValues({ ...key, rating: 0, difficulty: 1 }), key);
  assert.deepEqual(buildClimbOpinionValues({ ...key, rating: 6, difficulty: 1234 }), key);
});

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

void test('a future JSON decision cannot block a native withdrawal', local, async () => {
  await inOpinionFixture(async (tx) => {
    await upsertClimbOpinion(tx, { ...key, rating: 3, difficulty: 19, decidedAt: first });
    const future = {
      ...key,
      origin: 'json_import' as const,
      rating: 5,
      difficulty: 27,
      decidedAt: new Date('2099-01-01'),
    };
    assert.equal(await upsertClimbOpinion(tx, future), false);
    assert.equal(await upsertClimbOpinion(tx, { ...key, rating: null, difficulty: null, decidedAt: second }), true);
    assert.equal(await upsertClimbOpinion(tx, future), false);
    const [withdrawn] = await tx.select().from(boardClimbRatings);
    assert.equal(withdrawn.rating, null);
    assert.equal(withdrawn.difficulty, null);
    assert.deepEqual(withdrawn.ratingUpdatedAt, second);
    assert.deepEqual(withdrawn.difficultyUpdatedAt, second);
  });
});

void test('only newer fields win, with native decisions preferred on ties', local, async () => {
  await inOpinionFixture(async (tx) => {
    assert.equal(await upsertClimbOpinion(tx, { ...key }), false);
    await upsertClimbOpinion(tx, { ...key, difficulty: 18, rating: 5, boardId: 7, status: 'send', decidedAt: first });
    await upsertClimbOpinion(tx, { ...key, rating: null, decidedAt: third });
    const imported = {
      ...key,
      difficulty: 23,
      rating: 2,
      origin: 'aurora_pull' as const,
      decidedAt: second,
      boardId: 9,
      status: 'attempt' as const,
    };
    assert.equal(await upsertClimbOpinion(tx, imported), true);
    assert.equal(await upsertClimbOpinion(tx, imported), false);
    const [vote] = await tx.select().from(boardClimbRatings);
    assert.equal(vote.rating, null);
    assert.equal(vote.ratingOrigin, 'native');
    assert.deepEqual(vote.ratingUpdatedAt, third);
    assert.equal(vote.difficulty, 23);
    assert.equal(vote.difficultyStatus, 'attempt');
    assert.equal(vote.difficultyBoardId, 9);
    assert.equal(vote.difficultyOrigin, 'aurora_pull');
    assert.equal(await upsertClimbOpinion(tx, { ...key, difficulty: null, decidedAt: second }), true);
    assert.equal(await upsertClimbOpinion(tx, imported), false);
    const [cleared] = await tx.select().from(boardClimbRatings);
    assert.equal(cleared.difficultyStatus, null);
    assert.equal(cleared.difficultyBoardId, null);
    assert.equal(cleared.difficulty, null);
  });
});

void test('a last-tick delete rejects an exact replay while admitting the next dated vote', local, async () => {
  await inOpinionFixture(async (tx) => {
    const provider = { ...key, rating: 5, origin: 'aurora_pull' as const, decidedAt: first };
    await upsertClimbOpinion(tx, provider);
    await upsertClimbOpinion(tx, { ...key, difficulty: 17, decidedAt: third });
    await withdrawClimbOpinionIfNoTicks(tx, key);
    assert.equal(await upsertClimbOpinion(tx, provider), false);
    assert.equal(await upsertClimbOpinion(tx, { ...provider, rating: 2, difficulty: 21, decidedAt: second }), true);
    const [vote] = await tx.select().from(boardClimbRatings);
    assert.equal(vote.rating, 2);
    assert.equal(vote.difficulty, null);
    assert.deepEqual(vote.difficultyUpdatedAt, third);
  });
});
void test('legacy provider metadata survives edits and the final withdrawal', local, async () => {
  await inOpinionFixture(async (tx) => {
    assert.equal(await upsertClimbOpinion(tx, { ...key, rating: 1, decidedAt: first }), false);
    await upsertClimbOpinion(tx, { ...key, rating: 4, difficulty: 20, decidedAt: third });
    await tx.execute(sql`INSERT INTO boardsesh_ticks(angle) VALUES (40), (50)`);
    assert.equal(await withdrawClimbOpinionIfNoTicks(tx, key), false);
    await tx.execute(sql`DELETE FROM boardsesh_ticks WHERE angle = 40`);
    assert.equal(await withdrawClimbOpinionIfNoTicks(tx, key, second), true);
    assert.equal(await upsertClimbOpinion(tx, { ...key, rating: 3, origin: 'kilter_pull', decidedAt: second }), false);
    const [remaining] = await tx.select().from(boardClimbRatings);
    assert.equal(remaining.rating, null);
    assert.equal(remaining.difficulty, null);
    assert.deepEqual(remaining.ratingUpdatedAt, third);
    assert.equal(remaining.kilterId, 'upstream');
    assert.equal(remaining.difficultyGradeId, 21);
    assert.equal(remaining.comment, 'memo');
  }, true);
});

void test('a withdrawal preserves each applicable legacy clock against out-of-order imports', local, async () => {
  await inOpinionFixture(async (tx) => {
    await tx.execute(sql`UPDATE board_climb_ratings SET updated_at = '2026-01-03'`);
    await withdrawClimbOpinionIfNoTicks(tx, key, first);
    const [withdrawn] = await tx.select().from(boardClimbRatings);
    assert.deepEqual(withdrawn.ratingUpdatedAt, second);
    assert.deepEqual(withdrawn.difficultyUpdatedAt, second);
    const replay = { ...key, rating: 4, difficulty: 20, origin: 'kilter_pull' as const };
    assert.equal(await upsertClimbOpinion(tx, { ...replay, decidedAt: new Date('2026-01-01T12:00:00Z') }), false);
    assert.equal(await upsertClimbOpinion(tx, { ...replay, decidedAt: second }), false);
    const [stillWithdrawn] = await tx.select().from(boardClimbRatings);
    assert.equal(stillWithdrawn.rating, null);
    assert.equal(stillWithdrawn.difficulty, null);
    assert.equal(await upsertClimbOpinion(tx, { ...replay, decidedAt: third }), true);
  }, true);
});

void test('legacy stars never move the withdrawal clock of an absent grade', local, async () => {
  await inOpinionFixture(async (tx) => {
    await tx.execute(sql`UPDATE board_climb_ratings SET difficulty_grade_id = NULL, updated_at = '2026-01-03'`);
    await withdrawClimbOpinionIfNoTicks(tx, key, first);
    const [withdrawn] = await tx.select().from(boardClimbRatings);
    assert.deepEqual(withdrawn.ratingUpdatedAt, second);
    assert.deepEqual(withdrawn.difficultyUpdatedAt, first);
  }, true);
});

void test('MoonBoard imports and moves share the terminal vote and skip alias loops', local, async () => {
  await withHistory(async (tx) => {
    await tx.execute(sql`INSERT INTO board_climb_aliases VALUES
      ('moonboard','oldest','old'),('moonboard','old','problem'),('moonboard','problem','problem'),
      ('moonboard','a','b'),('moonboard','b','a')`);
    await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,origin,quality,difficulty,climbed_at)
      VALUES ('rated','moonboard','oldest','moonboard_import',4,17,'2025-01-03'),
             ('loop','moonboard','a','moonboard_import',2,20,'2025-01-04')`);
    const root = { boardType: 'moonboard', climbUuid: 'problem', angle: 40 };
    const apply = (previous: { climbUuid: string; angle: number }[]) =>
      syncImportedTickOpinions(tx, key.userId, 'moonboard', 'moonboard_import', ['rated', 'loop'], previous);
    assert.deepEqual(await apply([]), [root]);
    const [vote] = await tx.select().from(boardClimbRatings);
    assert.deepEqual([vote.rating, vote.difficulty], [4, 17]);
    await tx.execute(sql`UPDATE boardsesh_ticks SET angle = 25 WHERE uuid='rated'`);
    assert.deepEqual(await apply([{ climbUuid: 'oldest', angle: 40 }]), [{ ...root, angle: 25 }, root]);
    const [moved, withdrawn] = await tx.select().from(boardClimbRatings).orderBy(boardClimbRatings.angle);
    assert.deepEqual([moved.rating, moved.difficulty, withdrawn.rating, withdrawn.difficulty], [4, 17, null, null]);
  });
});
