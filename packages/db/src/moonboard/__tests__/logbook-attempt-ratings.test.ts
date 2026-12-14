import assert from 'node:assert/strict';
import { canonical, notesWith, sourceRow, useLogbookDatabase } from './logbook-database.js';

// A rated attempt's stars become the climber's rating of that climb and angle
// in board_climb_ratings; the attempt tick itself carries none.

const { sql, dbTest, importRecording, tickRows, ratings } = useLogbookDatabase();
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
