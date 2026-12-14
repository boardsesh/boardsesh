import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonBoardLogbookNeedsAttention, normalizeMoonBoardLogbook } from '../logbook.js';
import { catalogClimbUuid } from '../identity.js';
import { notesWith, snapshot, sourceRow, useLogbookDatabase } from './logbook-database.js';

// One unusual entry no longer holds the whole logbook. Each rule below keeps the
// rest of the snapshot importing; the strict checks still hold it.

void test('an attempt with a personal rating keeps the attempt and drops the rating', () => {
  for (const tries of ['Project', 'Fail']) {
    for (const userRating of [1, 3, 5]) {
      const [row] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries, userRating, attempts: 2 })]));
      assert.deepEqual([row.status, row.attemptCount, row.quality], ['attempt', 2, null]);
    }
  }
  // A send keeps its stars.
  assert.equal(normalizeMoonBoardLogbook(snapshot([sourceRow(1, { userRating: 4 })]))[0].quality, 4);
});

void test('an explicit attempt count that contradicts its label takes the label’s status and count', () => {
  for (const [tries, counts, status, attemptCount] of [
    ['Flashed', [2, 3, 99], 'flash', 1],
    ['Session Flash', [2, 3, 99], 'send', 1],
    ['2nd try', [1, 3, 99], 'send', 2],
    ['3rd try', [1, 2, 99], 'send', 3],
    ['more than 3 tries', [1, 2, 3], 'send', 4],
    ['> 3 tries', [1, 2, 3], 'send', 4],
    ['>3 tries', [1, 2, 3], 'send', 4],
  ] as const) {
    for (const attempts of counts) {
      const [row] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries, attempts, userRating: 0 })]));
      assert.deepEqual([row.status, row.attemptCount], [status, attemptCount], `${tries} with ${attempts}`);
    }
  }
  // A larger count is valid for the "more than 3" bucket and stays.
  const [many] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries: '> 3 tries', attempts: 9 })]));
  assert.equal(many.attemptCount, 9);
});

void test('a zero or unset count is decided by the label, as an empty CSV cell is', () => {
  for (const attempts of [0, null]) {
    for (const [tries, status, attemptCount] of [
      ['Flashed', 'flash', 1],
      ['3rd try', 'send', 3],
      ['>3 tries', 'send', 4],
      ['Project', 'attempt', 1],
    ] as const) {
      const [row] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries, attempts, userRating: 0 })]));
      assert.deepEqual([row.status, row.attemptCount], [status, attemptCount], `${tries} with ${attempts}`);
    }
  }
});

void test('unfamiliar identity, date, grade, ascent type and count shape still hold the whole snapshot', () => {
  const missingCount: Record<string, unknown> = sourceRow(2);
  delete missingCount.attempts;
  for (const row of [
    sourceRow(2, { tries: 'Repeated' }),
    sourceRow(2, { userGrade: 'V4' }),
    sourceRow(2, { dateClimbed: '2026-02-30T00:00:00' }),
    sourceRow(2, { attempts: '3' }),
    missingCount,
  ]) {
    assert.throws(() => normalizeMoonBoardLogbook(snapshot([sourceRow(1), row])), MoonBoardLogbookNeedsAttention);
  }
});

const { sql, dbTest, catalogue, importRecording, tickRows, receipts } = useLogbookDatabase();
const entryIds = async () => (await receipts()).map(({ entry_id }) => entry_id);

dbTest('unusual ratings and counts import alongside the rest of the logbook, counted by code', async () => {
  const rows = [
    sourceRow(1),
    sourceRow(2, { tries: 'Project', userRating: 3, dateClimbed: '2026-01-03T00:00:00' }),
    sourceRow(3, { tries: '2nd try', attempts: 99, userRating: 0, dateClimbed: '2026-01-04T00:00:00' }),
  ];
  const { result } = await importRecording(rows);
  assert.deepEqual(result, {
    count: 3,
    inserted: 3,
    claimed: 0,
    unresolvedProblemIds: [],
    notes: notesWith({ attempt_rating_kept_separately: 1, attempt_count_from_label: 1 }),
  });
  const ticks = await sql!`SELECT t.status,t.attempt_count,t.quality FROM boardsesh_ticks t
    JOIN moonboard_logbook_entries e ON e.tick_uuid=t.uuid ORDER BY e.entry_id`;
  assert.deepEqual(
    ticks.map(({ status, attempt_count, quality }) => [status, attempt_count, quality]),
    [
      ['flash', 1, 3],
      ['attempt', 1, null],
      ['send', 2, null],
    ],
  );
  assert.equal((await sql!`SELECT * FROM completion`).length, 1);
  // A replay finds every receipt: nothing is written or counted again.
  const replay = await importRecording(rows);
  assert.deepEqual([replay.result.inserted, replay.result.notes], [0, notesWith()]);
  assert.equal((await tickRows()).length, 3);
});

dbTest('catalogue gaps leave only those entries without a receipt; a retry imports them once closed', async () => {
  const rows = [
    sourceRow(1),
    sourceRow(2, { itemId: 999 }),
    sourceRow(3, { itemId: 77, climbedAngle: '25°' }),
    sourceRow(4, { itemId: 999, dateClimbed: '2026-01-05T00:00:00' }),
  ];
  await catalogue(77); // At 40° only, so the 25° entry has no climb to join yet.
  const first = await importRecording(rows);
  assert.deepEqual(first.result, {
    count: 4,
    inserted: 1,
    claimed: 0,
    unresolvedProblemIds: [77, 999],
    notes: notesWith({ catalogue_gap: 3 }),
  });
  assert.deepEqual(first.outcomes, [[77, 999]]);
  assert.deepEqual(await entryIds(), ['1']);
  assert.equal((await tickRows()).length, 1);
  assert.equal((await sql!`SELECT * FROM completion`).length, 1);

  // The catalogue gains both climbs; the same snapshot now imports the other three.
  await catalogue(999);
  await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle) VALUES ('moonboard',${catalogClimbUuid({ id: 77 })},25)`;
  const second = await importRecording(rows);
  assert.deepEqual(second.result, { count: 4, inserted: 3, claimed: 0, unresolvedProblemIds: [], notes: notesWith() });
  assert.deepEqual(second.outcomes, [[]]);
  assert.deepEqual(await entryIds(), ['1', '2', '3', '4']);

  // Nothing is left to import, and nothing is written twice.
  const third = await importRecording(rows);
  assert.deepEqual(third.result, { count: 4, inserted: 0, claimed: 0, unresolvedProblemIds: [], notes: notesWith() });
  assert.deepEqual(third.outcomes, [[]]);
  assert.equal((await tickRows()).length, 4);
});

dbTest('an entry on a board setup the climb is not catalogued for waits like a missing climb', async () => {
  // Setup 15 is a different layout from problem 42's.
  const { result, outcomes } = await importRecording([sourceRow(1), sourceRow(2, { setup: 15 })]);
  assert.deepEqual(result.unresolvedProblemIds, [42]);
  assert.deepEqual([result.inserted, result.notes.catalogue_gap], [1, 1]);
  assert.deepEqual(outcomes, [[42]]);
  assert.deepEqual(await entryIds(), ['1']);
});

dbTest('a dry run reports gaps to beforeCommit and writes nothing', async () => {
  const { result, outcomes } = await importRecording([sourceRow(1), sourceRow(2, { itemId: 999 })], { dryRun: true });
  assert.deepEqual(result.unresolvedProblemIds, [999]);
  assert.deepEqual(outcomes, [[999]]);
  assert.equal((await receipts()).length, 0);
  assert.equal((await tickRows()).length, 0);
  assert.equal((await sql!`SELECT * FROM completion`).length, 0);
});
