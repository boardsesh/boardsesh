import assert from 'node:assert/strict';
import type postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { keepAttemptRatings, RATINGS_PER_INSERT } from '../logbook-attempt-ratings.js';
import { canonical, notesWith, sourceRow, useLogbookDatabase } from './logbook-database.js';

// A rated attempt's stars become the climber's rating of that climb and angle
// in board_climb_ratings; the attempt tick itself carries none.

const { sql, dbTest, importRecording, tickRows, ratings, native } = useLogbookDatabase();
const project = (apiId: number, userRating: number, day = '02') =>
  sourceRow(apiId, { tries: 'Project', userRating, dateClimbed: `2026-01-${day}T00:00:00` });
const ratingOf = (rating: number, day = '02') => ({
  board_type: 'moonboard',
  climb_uuid: canonical,
  angle: 40,
  user_id: 'user',
  rating,
  kilter_id: null,
  aurora_id: null,
  created_at: `2026-01-${day} 12:00:00`,
});

dbTest('a rated attempt writes the climber’s rating, dated by the entry, and a starless tick', async () => {
  const { result } = await importRecording([project(1, 4)]);
  assert.deepEqual(result.notes, notesWith({ attempt_rating_kept_separately: 1 }));
  assert.deepEqual(await ratings(), [ratingOf(4)]);
  assert.deepEqual(
    (await tickRows()).map(({ status, quality }) => [status, quality]),
    [['attempt', null]],
  );
});

dbTest('a rating the climber already has on that climb and angle is left alone', async () => {
  // Older than the entry, but it came from somewhere else, so it is the climber's own.
  await sql!`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,kilter_id,created_at,updated_at)
    VALUES ('moonboard',${canonical},40,'user',2,'elsewhere','2025-06-01 09:00:00','2025-06-01 09:00:00')`;
  const before = await ratings();
  const { result } = await importRecording([project(1, 4)]);
  assert.deepEqual(result.notes, notesWith({ attempt_rating_already_rated: 1 }));
  assert.deepEqual(await ratings(), before);
});

for (const [kind, row] of [
  ['an Aurora row', ['aurora', '2025-06-01 09:00:00']],
  ['a newer row with no ids', [null, '2026-03-01 12:00:00']],
] as const) {
  dbTest(`${kind} on that climb and angle is left alone too`, async () => {
    const [auroraId, createdAt] = row;
    await sql!`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,aurora_id,created_at,updated_at)
      VALUES ('moonboard',${canonical},40,'user',2,${auroraId},${createdAt},${createdAt})`;
    const before = await ratings();
    const { result } = await importRecording([project(1, 4)]);
    assert.deepEqual(result.notes, notesWith({ attempt_rating_already_rated: 1 }));
    assert.deepEqual(await ratings(), before);
  });
}

for (const order of ['in order', 'reversed']) {
  dbTest(`in one run the newest date wins, then the higher source id (${order})`, async () => {
    const rows = [project(1, 2, '03'), project(2, 5, '05'), project(3, 1, '05')];
    await importRecording(order === 'in order' ? rows : rows.reverse());
    assert.deepEqual(await ratings(), [ratingOf(1, '05')]);
  });
}

dbTest('among the import’s own rows the newest climbed date wins, in a run and across runs', async () => {
  const first = await importRecording([project(2, 5, '05'), project(1, 2, '03')]);
  assert.deepEqual(
    first.result.notes,
    notesWith({ attempt_rating_kept_separately: 1, attempt_rating_already_rated: 1 }),
  );
  assert.deepEqual(await ratings(), [ratingOf(5, '05')]);
  // A later run: an older entry does not replace it, a newer one does.
  const older = await importRecording([project(2, 5, '05'), project(1, 2, '03'), project(3, 1, '04')]);
  assert.deepEqual(older.result.notes, notesWith({ attempt_rating_already_rated: 1 }));
  assert.deepEqual(await ratings(), [ratingOf(5, '05')]);
  const newer = await importRecording([project(4, 3, '09')]);
  assert.deepEqual(newer.result.notes, notesWith({ attempt_rating_kept_separately: 1 }));
  assert.deepEqual(await ratings(), [ratingOf(3, '09')]);
});

dbTest('a replay writes no rating again, and a dry run writes none at all', async () => {
  await importRecording([project(1, 4)], { dryRun: true });
  assert.deepEqual(await ratings(), []);
  await importRecording([project(1, 4)]);
  const written = [...(await sql!`SELECT updated_at::text FROM board_climb_ratings`)];
  const replay = await importRecording([project(1, 4)]);
  assert.deepEqual(replay.result.notes, notesWith());
  assert.deepEqual([...(await sql!`SELECT updated_at::text FROM board_climb_ratings`)], written);
});

dbTest('a send keeps its stars on the tick and writes no rating', async () => {
  await importRecording([sourceRow(1, { userRating: 4 })]);
  assert.deepEqual(await ratings(), []);
  assert.equal((await tickRows())[0].quality, 4);
});

dbTest('a full snapshot of rated attempts on distinct climbs writes in bounded inserts', async () => {
  // 10,000 is the most entries a snapshot may carry; as one insert it would
  // bind 70,000 parameters, past the driver's limit.
  const many = Array.from({ length: 10_000 }, (_, index) => ({
    entryId: String(index + 1),
    canonical: `climb-${index}`,
    angle: 40,
    climbedAt: '2026-01-02 12:00:00',
    rating: 3,
  }));
  assert.ok(many.length > RATINGS_PER_INSERT);
  await sql!.begin(async (tx) => {
    const db = drizzle(Object.assign(tx, { options: sql!.options }) as unknown as postgres.Sql);
    assert.deepEqual(await keepAttemptRatings(db, 'user', many), { written: 10_000, alreadyRated: 0 });
  });
  assert.equal((await sql!`SELECT count(*)::int AS rows FROM board_climb_ratings`)[0].rows, 10_000);
});

function opinionTest(name: string, run: () => Promise<void>) {
  dbTest(name, async () => {
    const previous = process.env.BOARDSESH_CLIMB_OPINIONS;
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    try {
      await run();
    } finally {
      if (previous === undefined) {
        delete process.env.BOARDSESH_CLIMB_OPINIONS;
      } else {
        process.env.BOARDSESH_CLIMB_OPINIONS = previous;
      }
    }
  });
}

opinionTest('opinion writes date attempts by day and protect a later native choice on replay', async () => {
  await importRecording([project(1, 4)]);
  assert.equal((await tickRows())[0].quality, 4);
  const read = async () =>
    (
      await sql!`SELECT rating,rating_origin,extract(epoch from rating_updated_at)::bigint::text AS decided FROM board_climb_ratings`
    )[0];
  assert.deepEqual(
    { ...(await read()) },
    { rating: 4, rating_origin: 'moonboard_import', decided: String(Date.parse('2026-01-02') / 1000) },
  );
  await sql!`UPDATE board_climb_ratings SET rating=2,rating_origin='native',rating_updated_at='2026-01-03T08:00:00Z'`;
  await importRecording([project(2, 1, '03')]);
  assert.equal((await read()).rating, 2);
  await importRecording([project(3, 5, '04')]);
  assert.equal((await read()).rating, 5);
});

opinionTest('managed attempts and sends on the same day choose one star winner by tick UUID', async () => {
  await importRecording([project(2, 1), sourceRow(1, { userRating: 5 }), project(3, 4)]);
  const [winner] = await sql!`SELECT quality FROM boardsesh_ticks ORDER BY uuid DESC LIMIT 1`;
  assert.equal((await ratings())[0].rating, winner.quality);
  assert.equal((await tickRows()).length, 3);
});

for (const first of [1, 2]) {
  opinionTest(`connected same-day votes across snapshots pick each field by UUID, starting with ${first}`, async () => {
    const entries = [
      sourceRow(1, { userRating: 5, userGrade: '7A', tries: 'Project' }),
      sourceRow(2, { userRating: 2, userGrade: '6B' }),
    ];
    await importRecording([entries[first - 1]]);
    await importRecording(entries);
    const [winner] = await sql!`SELECT quality, difficulty FROM boardsesh_ticks ORDER BY uuid DESC LIMIT 1`;
    const [vote] =
      await sql!`SELECT rating, difficulty, updated_at::text, updated_at > created_at AS late_stamp FROM board_climb_ratings`;
    assert.equal(vote.late_stamp, true);
    assert.equal(vote.rating, winner.quality);
    assert.equal(vote.difficulty, winner.difficulty);
    await importRecording(entries);
    const [replayed] = await sql!`SELECT updated_at::text FROM board_climb_ratings`;
    assert.equal(replayed.updated_at, vote.updated_at);
  });
}

opinionTest('a claimed native tick competes only on the fields its connected entry supplied', async () => {
  const uuid = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
  await native(uuid);
  const first = sourceRow(1, { userGrade: '7A', userRating: null });
  await importRecording([first]);
  const [before] = await sql!`SELECT rating, difficulty FROM board_climb_ratings`;
  assert.equal(before.rating, null);
  assert.ok(before.difficulty);
  await importRecording([project(2, 2)]);
  const [vote] = await sql!`SELECT rating, difficulty FROM board_climb_ratings`;
  assert.equal(vote.rating, 2);
  assert.equal(vote.difficulty, before.difficulty);
  const [claimed] = await sql!`SELECT quality, difficulty FROM boardsesh_ticks WHERE uuid = ${uuid}`;
  assert.equal(claimed.quality, 5);
  assert.equal(claimed.difficulty, 22);
});

opinionTest('a claimed CSV catalogue grade cannot block a same-day personal grade on another tick', async () => {
  const uuid = 'ffffffff-ffff-5fff-bfff-ffffffffffff';
  await native(uuid);
  await sql!`UPDATE boardsesh_ticks SET origin='moonboard_import', climbed_at='2026-01-02 12:00:00' WHERE uuid=${uuid}`;
  const first = sourceRow(1, { userGrade: null, userRating: 5 });
  await importRecording([first]);
  const [before] = await sql!`SELECT rating, difficulty FROM board_climb_ratings`;
  assert.equal(before.difficulty, null);
  const { result } = await importRecording([first, project(2, 5)]);
  assert.equal(result.notes.attempt_rating_already_rated, 1);
  assert.equal(result.notes.attempt_rating_kept_separately, 0);
  const [vote] = await sql!`SELECT rating, difficulty FROM board_climb_ratings`;
  const [attempt] = await sql!`SELECT difficulty FROM boardsesh_ticks WHERE status='attempt'`;
  assert.equal(vote.rating, 5);
  assert.equal(vote.difficulty, attempt.difficulty);
  assert.notEqual(vote.difficulty, 22);
});

opinionTest('a higher UUID claim keeps its personal grade when the next snapshot omits it', async () => {
  const uuid = 'ffffffff-ffff-5fff-bfff-ffffffffffff';
  await native(uuid);
  await sql!`UPDATE boardsesh_ticks SET origin='moonboard_import', climbed_at='2026-01-02 12:00:00' WHERE uuid=${uuid}`;
  const { result } = await importRecording([sourceRow(1, { userGrade: '7A', userRating: 4 })]);
  assert.equal(result.claimed, 1);
  const [before] = await sql!`SELECT rating, difficulty, updated_at::text FROM board_climb_ratings`;
  assert.equal(before.rating, 4);
  assert.ok(before.difficulty);
  await importRecording([project(2, 2)]);
  const [after] = await sql!`SELECT rating, difficulty, updated_at::text FROM board_climb_ratings`;
  assert.deepEqual({ ...after }, { ...before });
  const [claimed] = await sql!`SELECT quality, difficulty FROM boardsesh_ticks WHERE uuid = ${uuid}`;
  assert.equal(claimed.quality, 5);
  assert.equal(claimed.difficulty, 22);
});
