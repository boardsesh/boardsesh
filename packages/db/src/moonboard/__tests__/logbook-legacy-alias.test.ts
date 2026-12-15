import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { applyMoonBoardLogbook, MoonBoardLogbookNeedsAttention } from '../logbook.js';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../identity.js';
import { canonical, notesWith, snapshot, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Older catalogue climbs have no alias for the problem id, only one per graded
// angle (`moonboard:{id}:{angle}`). A logbook row falls back to its own angle's
// alias, under the same layout and angle check, and never to another angle's.

const { sql, schema, dbTest, importRecording, tickRows, receipts } = useLogbookDatabase();
const completions = async () => (await sql!`SELECT * FROM completion`).length;
const perAngle = (id: number, angle = 40) => legacyCatalogClimbUuid({ id, angle });

/** A climb on `layout` (setup 1 is layout 2) with statistics at each angle. */
async function climb(uuid: string, { layout = 2, angles = [40] }: { layout?: number; angles?: number[] } = {}) {
  await sql!`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${uuid},${layout})`;
  for (const angle of angles) {
    await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle) VALUES ('moonboard',${uuid},${angle})`;
  }
}
async function alias(from: string, to: string) {
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${from},${to})`;
}
/** A tick the climber logged in Boardsesh at 40° on 2 January, with their own text. */
async function boardseshTick(uuid: string, climbUuid: string, { status = 'flash', attempts = 1 } = {}) {
  await sql!`INSERT INTO boardsesh_ticks(uuid,user_id,board_type,climb_uuid,angle,status,attempt_count,comment,climbed_at)
    VALUES (${uuid},'user','moonboard',${climbUuid},40,${status},${attempts},'my edits','2026-01-02 18:00:00')`;
}
const climbOf = async (entryId: string) =>
  (
    await sql!`SELECT t.climb_uuid, t.comment FROM moonboard_logbook_entries e
      JOIN boardsesh_ticks t ON t.uuid = e.tick_uuid WHERE e.entry_id = ${entryId}`
  )[0];

dbTest('an older climb reachable only by its per-angle alias imports and pairs with the Boardsesh tick', async () => {
  // The older climb's own uuid is its first angle's per-angle uuid.
  await climb(perAngle(500));
  await alias(perAngle(500), perAngle(500));
  await boardseshTick('mine', perAngle(500));
  const { result, outcomes } = await importRecording([sourceRow(1, { itemId: 500 })]);
  assert.deepEqual(result, { count: 1, inserted: 0, claimed: 1, unresolvedProblemIds: [], notes: notesWith() });
  assert.deepEqual(outcomes, [[]]);
  assert.deepEqual(await climbOf('1'), { climb_uuid: perAngle(500), comment: 'my edits' });
  assert.equal(await completions(), 1);
});

dbTest('another angle’s per-angle alias is never followed', async () => {
  // The climb has statistics at 40°, but only its 25° alias exists.
  await climb('older-501', { angles: [25, 40] });
  await alias(perAngle(501, 25), 'older-501');
  const { result } = await importRecording([sourceRow(1, { itemId: 501 })]);
  assert.deepEqual([result.inserted, result.unresolvedProblemIds], [0, [501]]);
  assert.deepEqual(await receipts(), []);
  assert.equal(await completions(), 0);
});

dbTest('a per-angle alias to a climb on another layout or without that angle stays a gap', async () => {
  await climb('other-layout', { layout: 4 });
  await alias(perAngle(502), 'other-layout');
  await climb('only-25', { angles: [25] });
  await alias(perAngle(503), 'only-25');
  await alias(perAngle(504), 'no-such-climb');
  const rows = [502, 503, 504].map((itemId, index) => sourceRow(index + 1, { itemId }));
  const { result } = await importRecording(rows);
  assert.deepEqual(result.unresolvedProblemIds, [502, 503, 504]);
  assert.deepEqual([result.inserted, result.claimed, result.notes.catalogue_gap], [0, 0, 3]);
  assert.deepEqual(await tickRows(), []);
});

dbTest('a per-angle climb that fails the check holds its day like a missing alias', async () => {
  // Problem 700's 40° alias points at a climb graded only at 25°. With no climb
  // yet, its row may still land on 42 on 2 January, so that day is not a single
  // entry: 42's flash is not paired with the Boardsesh send and gets its own
  // tick, and the send keeps its text. Kept on the 25° climb, the row would
  // leave 42's day to the flash alone, which would then link to the send.
  await climb('only-25-700', { angles: [25] });
  await alias(perAngle(700), 'only-25-700');
  await boardseshTick('mine', canonical, { status: 'send', attempts: 3 });
  const { result } = await importRecording([sourceRow(1), sourceRow(2, { itemId: 700 })]);
  assert.deepEqual([result.claimed, result.inserted, result.unresolvedProblemIds], [0, 1, [700]]);
  const [mine] = await sql!`SELECT climb_uuid, comment FROM boardsesh_ticks WHERE uuid = 'mine'`;
  assert.deepEqual({ ...mine }, { climb_uuid: canonical, comment: 'my edits' });
  assert.equal(await completions(), 0);
});

dbTest('a per-angle alias chain is followed to its end, and one that loops waits as a gap', async () => {
  await climb('terminal-505');
  await alias(perAngle(505), 'retired-505');
  await alias('retired-505', 'terminal-505');
  await alias('terminal-505', 'terminal-505');
  await alias(perAngle(506), 'loop-a');
  await alias('loop-a', 'loop-b');
  await alias('loop-b', 'loop-a');
  const rows = [sourceRow(1, { itemId: 505 }), sourceRow(2, { itemId: 506 })];
  const { result } = await importRecording(rows);
  assert.deepEqual([result.inserted, result.unresolvedProblemIds], [1, [506]]);
  assert.equal((await climbOf('1')).climb_uuid, 'terminal-505');
  // An id alias that loops is still a broken catalogue that holds the job.
  await alias(catalogClimbUuid({ id: 507 }), 'loop-a');
  await assert.rejects(importRecording([sourceRow(3, { itemId: 507 })]), MoonBoardLogbookNeedsAttention);
});

dbTest('a problem with an id alias resolves as before and its per-angle alias is not consulted', async () => {
  await climb('decoy');
  await alias(perAngle(42), 'decoy');
  // Setup 15 is layout 4: problem 42's id alias fails the check there, and the
  // per-angle alias to a climb on layout 4 must not stand in for it.
  await climb('decoy-layout-4', { layout: 4 });
  await alias(perAngle(43), 'decoy-layout-4');
  await alias(catalogClimbUuid({ id: 43 }), canonical);
  const rows = [sourceRow(1), sourceRow(2, { itemId: 43, setup: 15 })];
  const { result } = await importRecording(rows);
  assert.deepEqual([result.inserted, result.unresolvedProblemIds], [1, [43]]);
  assert.equal((await climbOf('1')).climb_uuid, canonical);
});

dbTest('a method variant whose per-angle alias points at its twin pairs with the twin', async () => {
  // Problem 600 is a variant of 42 with the same holds: the catalogue keeps one
  // climb and aliases the variant's per-angle uuid to it.
  await alias(perAngle(600), canonical);
  await boardseshTick('twin-tick', canonical);
  const { result } = await importRecording([sourceRow(1, { itemId: 600 })]);
  assert.deepEqual([result.claimed, result.inserted, result.unresolvedProblemIds], [1, 0, []]);
  assert.deepEqual(await climbOf('1'), { climb_uuid: canonical, comment: 'my edits' });
});

dbTest('a rerun writes nothing twice, and the job completes once the last row resolves', async () => {
  await climb('older-510', { angles: [25, 40] });
  await alias(perAngle(510, 25), 'older-510');
  const rows = [sourceRow(1), sourceRow(2, { itemId: 510 })];
  const first = await importRecording(rows);
  assert.deepEqual([first.result.inserted, first.result.unresolvedProblemIds], [1, [510]]);
  assert.equal(await completions(), 0);
  // The catalogue gains the 40° alias; the retry imports only the waiting row.
  await alias(perAngle(510), 'older-510');
  const second = await importRecording(rows);
  assert.deepEqual(second.result, { count: 2, inserted: 1, claimed: 0, unresolvedProblemIds: [], notes: notesWith() });
  const third = await importRecording(rows);
  assert.deepEqual([third.result.inserted, third.result.claimed], [0, 0]);
  assert.equal((await tickRows()).length, 2);
  assert.equal((await receipts()).length, 2);
  assert.equal(await completions(), 1);
});

// The lookup reads board_climbs (board_type, uuid, layout_id), as the id path
// did; the statistics recompute also reads user_id. The alias map is granted
// whole: the fallback reads the columns it already loaded, and other importer
// changes may read more of that table.
dbTest('a restricted login reading only the lookup columns runs the import', async () => {
  await climb(perAngle(520));
  await alias(perAngle(520), perAngle(520));
  const role = `moonboard_import_${randomUUID().replaceAll('-', '')}`;
  const password = randomUUID();
  await sql!.unsafe(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}';
    GRANT USAGE ON SCHEMA "${schema}" TO "${role}";
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA "${schema}" TO "${role}";
    GRANT SELECT, INSERT, UPDATE ON boardsesh_ticks, board_climb_stats, board_climb_ratings,
      moonboard_logbook_entries, completion TO "${role}";
    GRANT SELECT ON users, user_profiles TO "${role}";
    GRANT SELECT ON board_climb_aliases TO "${role}";
    GRANT SELECT (board_type, uuid, layout_id, user_id) ON board_climbs TO "${role}"`);
  const url = new URL(process.env.MOONBOARD_TEST_DATABASE_URL!);
  url.username = role;
  url.password = password;
  const worker = postgres(url.toString(), { max: 1, connection: { search_path: schema }, onnotice: () => {} });
  try {
    const result = await applyMoonBoardLogbook(worker, 'user', 'account', snapshot([sourceRow(1, { itemId: 520 })]), {
      acceptsPartialImport: true,
    });
    assert.deepEqual([result.inserted, result.unresolvedProblemIds], [1, []]);
    assert.equal((await climbOf('1')).climb_uuid, perAngle(520));
  } finally {
    await worker.end();
    await sql!.unsafe(`DROP OWNED BY "${role}"; DROP ROLE "${role}"`);
  }
});
