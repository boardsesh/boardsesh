import assert from 'node:assert/strict';
import type postgres from 'postgres';
import { applyMoonBoardLogbook, MoonBoardLogbookCatalogueGap, MoonBoardLogbookNeedsAttention } from '../logbook.js';
import { catalogClimbUuid } from '../identity.js';
import { notesWith, snapshot, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Entries the catalogue cannot place yet. Only a caller that accepts a partial
// import gets the rest written; it keeps its job open until nothing is waiting.

const { sql, dbTest, catalogue, importRecording, tickRows, receipts } = useLogbookDatabase();
const entryIds = async () => (await receipts()).map(({ entry_id }) => entry_id);
const completions = async () => (await sql!`SELECT * FROM completion`).length;

dbTest('a caller that does not accept partial imports gets nothing written, as before', async () => {
  // A completion callback from before partial imports: it ignores the outcome.
  const legacy = async (tx: postgres.TransactionSql) => {
    await tx`INSERT INTO completion VALUES (true)`;
  };
  await assert.rejects(
    applyMoonBoardLogbook(sql!, 'user', 'account', snapshot([sourceRow(1), sourceRow(2, { itemId: 999 })]), {
      beforeCommit: legacy,
    }),
    (error: unknown) => {
      assert.ok(error instanceof MoonBoardLogbookCatalogueGap);
      assert.ok(error instanceof MoonBoardLogbookNeedsAttention);
      assert.equal(error.message.includes('999'), false);
      return true;
    },
  );
  assert.deepEqual([(await tickRows()).length, (await receipts()).length, await completions()], [0, 0, 0]);
  // With every climb catalogued the same caller imports and completes as before.
  await catalogue(999);
  await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot([sourceRow(1), sourceRow(2, { itemId: 999 })]), {
    beforeCommit: legacy,
  });
  assert.deepEqual([(await receipts()).length, await completions()], [2, 1]);
});

dbTest('gaps leave only those entries without a receipt; the job stays open until they land', async () => {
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
  // The gap-aware caller keeps its job open.
  assert.equal(await completions(), 0);

  // The catalogue gains both climbs; the same snapshot now imports the other three.
  await catalogue(999);
  await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle) VALUES ('moonboard',${catalogClimbUuid({ id: 77 })},25)`;
  const second = await importRecording(rows);
  assert.deepEqual(second.result, { count: 4, inserted: 3, claimed: 0, unresolvedProblemIds: [], notes: notesWith() });
  assert.deepEqual(second.outcomes, [[]]);
  assert.deepEqual(await entryIds(), ['1', '2', '3', '4']);
  assert.equal(await completions(), 1);

  // Nothing is left to import, and nothing is written twice.
  // beforeCommit still runs for the worker's own check, and the job is
  // completed exactly once.
  const third = await importRecording(rows);
  assert.deepEqual(third.result, { count: 4, inserted: 0, claimed: 0, unresolvedProblemIds: [], notes: notesWith() });
  assert.deepEqual(third.outcomes, [[]]);
  assert.equal((await tickRows()).length, 4);
  assert.equal(await completions(), 1);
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
});
