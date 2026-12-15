import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test } from 'node:test';
import postgres from 'postgres';
import { catalogClimbUuid } from '../identity.js';
import { applyMoonBoardLogbook } from '../logbook.js';
import {
  TICK_COMMENT_MAX_LENGTH,
  canNoteVariantTicks,
  tickVariant,
  variantTickNote,
  withVariantNote,
} from '../logbook-variants.js';
import { moonBoardVariantAliasSource } from '../variant-alias.js';
import { applyGeneratedMigration } from './fixture-tables.js';
import { canonical, snapshot, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Problem 999 is a "No kickboard" variant of problem 42: the catalogue points
// its id at 42's climb and records the method in the alias source. Its ticks
// land on 42's climb with one line saying which version was logged. A tick the
// climber logged gets the line from moonboard_note_variant_tick, because the
// import's login may not read tick comments.

const { sql, schema, dbTest, native, importRecording, tickRows, receipts } = useLogbookDatabase();
const NOTE = 'Logged on MoonBoard as the No kickboard version';
const VARIANT = catalogClimbUuid({ id: 999 });
const METHODS = ['method_no_kickboard', 'method_footless', 'method_footless_kickboard'];
const variantRow = (apiId = 1, overrides: Record<string, unknown> = {}) =>
  sourceRow(apiId, { itemId: 999, ...overrides });
const aliasVariant = () =>
  sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${VARIANT},${canonical},${moonBoardVariantAliasSource('method_no_kickboard')})`;
const commentOf = async (uuid: string) => (await tickRows()).find((tick) => tick.uuid === uuid)?.comment;
const ownTick = async (entryId: string) =>
  (await receipts()).find((receipt) => receipt.entry_id === entryId)?.tick_uuid;
const setComment = (uuid: string, comment: string) =>
  sql!`UPDATE boardsesh_ticks SET comment = ${comment} WHERE uuid = ${uuid}`;

before(async () => {
  if (sql) {
    await applyGeneratedMigration(sql, schema, '_moonboard_variant_tick_note');
  }
});

/**
 * A login shaped like the import worker's: everything the writer needs except
 * any right on tick comments. With `execute` it also holds EXECUTE on the note
 * function, the one right the claimed-tick line needs.
 */
async function restrictedLogin(execute: boolean) {
  const role = `moonboard_variant_${randomUUID().replaceAll('-', '')}`;
  const columns = await sql!<{ column_name: string }[]>`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = ${schema} AND table_name = 'boardsesh_ticks' AND column_name <> 'comment'`;
  const allowed = columns.map(({ column_name }) => `"${column_name}"`).join(',');
  await sql!.unsafe(`
    CREATE ROLE ${role} NOLOGIN;
    GRANT USAGE ON SCHEMA "${schema}" TO ${role};
    GRANT ALL ON ALL TABLES IN SCHEMA "${schema}" TO ${role};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA "${schema}" TO ${role};
    REVOKE ALL ON "${schema}".boardsesh_ticks FROM ${role};
    GRANT SELECT (${allowed}), INSERT, UPDATE (${allowed}) ON "${schema}".boardsesh_ticks TO ${role};`);
  if (execute) {
    await sql!.unsafe(`GRANT EXECUTE ON FUNCTION "${schema}".moonboard_note_variant_tick(text,text,text) TO ${role}`);
  }
  const worker = postgres(process.env.MOONBOARD_TEST_DATABASE_URL!, {
    max: 1,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  await worker.unsafe(`SET ROLE ${role}`);
  return {
    worker,
    grantExecute: () =>
      sql!.unsafe(`GRANT EXECUTE ON FUNCTION "${schema}".moonboard_note_variant_tick(text,text,text) TO ${role}`),
    importRows: (rows: unknown[]) => applyMoonBoardLogbook(worker, 'user', 'account', snapshot(rows)),
    close: async () => {
      await worker.end();
      await sql!.unsafe(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
    },
  };
}

void test('the note goes on its own line after the climber’s words, once, and never past the limit', () => {
  assert.equal(withVariantNote('', NOTE), NOTE);
  assert.equal(withVariantNote('sent it', NOTE), `sent it\n${NOTE}`);
  assert.equal(withVariantNote(`sent it\n${NOTE}`, NOTE), `sent it\n${NOTE}`);
  assert.equal(withVariantNote('sent it', undefined), 'sent it');
  const long = 'x'.repeat(TICK_COMMENT_MAX_LENGTH - NOTE.length);
  assert.equal(withVariantNote(long, NOTE), long);
  assert.equal(withVariantNote(long.slice(1), NOTE).length, TICK_COMMENT_MAX_LENGTH);
});

void test('only a variant alias with a known method gives a note', () => {
  const row = { problemId: 999 } as Parameters<typeof variantTickNote>[0];
  assert.deepEqual(tickVariant(row, new Map([[VARIANT, moonBoardVariantAliasSource('method_footless')]])), {
    method: 'method_footless',
    note: 'Logged on MoonBoard as the Footless version',
  });
  for (const source of ['moonboard-catalog-import', moonBoardVariantAliasSource('method_unheard_of')]) {
    assert.equal(variantTickNote(row, new Map([[VARIANT, source]])), undefined, source);
  }
  assert.equal(variantTickNote(row, new Map()), undefined);
});

dbTest('a new tick on a variant lands on the twin with the note after the MoonBoard comment', async () => {
  await aliasVariant();
  const { result } = await importRecording([variantRow(1), sourceRow(2, { dateClimbed: '2026-01-03T00:00:00' })]);
  assert.deepEqual([result.inserted, result.unresolvedProblemIds], [2, []]);
  const variantTick = await ownTick('1');
  assert.equal((await tickRows()).find((tick) => tick.uuid === variantTick)?.climb_uuid, canonical);
  assert.equal(await commentOf(variantTick!), `source comment\n${NOTE}`);
  assert.equal(await commentOf((await ownTick('2'))!), 'source comment', 'the twin’s own entry gets no note');
  const before = await tickRows();
  assert.equal((await importRecording([variantRow(1)])).result.inserted, 0);
  assert.deepEqual(await tickRows(), before, 'a replay adds nothing');
});

dbTest('an entry that waited for the catalogue gets the note once the variant alias lands', async () => {
  const first = await importRecording([variantRow(1)]);
  assert.deepEqual(first.result.unresolvedProblemIds, [999]);
  await aliasVariant();
  const retry = await importRecording([variantRow(1)]);
  assert.equal(retry.result.inserted, 1);
  assert.equal(await commentOf((await ownTick('1'))!), `source comment\n${NOTE}`);
});

dbTest('the import login appends to a claimed tick without any right to read comments', async () => {
  await aliasVariant();
  await native('native');
  const login = await restrictedLogin(true);
  try {
    const [rights] = await login.worker<{ read: boolean; write: boolean; execute: boolean }[]>`
      SELECT has_column_privilege('boardsesh_ticks', 'comment', 'SELECT') AS read,
        has_column_privilege('boardsesh_ticks', 'comment', 'UPDATE') AS write,
        has_function_privilege('moonboard_note_variant_tick(text,text,text)', 'EXECUTE') AS execute`;
    assert.deepEqual(rights, { read: false, write: false, execute: true });
    await assert.rejects(login.worker`SELECT comment FROM boardsesh_ticks`, /permission denied/);
    await assert.rejects(login.worker`UPDATE boardsesh_ticks SET comment = 'x'`, /permission denied/);
    const result = await login.importRows([variantRow(1)]);
    assert.deepEqual([result.claimed, result.notes.variant_note_skipped], [1, 0]);
    assert.equal(await commentOf('native'), `my edits\n${NOTE}`, 'the climber’s words stay first');
    assert.equal(await ownTick('1'), 'native');
    const rerun = await login.importRows([variantRow(1), variantRow(2, { dateClimbed: '2026-01-05T00:00:00' })]);
    assert.deepEqual([rerun.claimed, rerun.inserted], [0, 1]);
    assert.equal(await commentOf('native'), `my edits\n${NOTE}`, 'a second run adds nothing');
  } finally {
    await login.close();
  }
  assert.equal((await tickRows()).find((tick) => tick.uuid === 'native')?.origin, 'moonboard_import');
});

dbTest('a linked tick gets the note too and keeps the climber’s own result', async () => {
  await aliasVariant();
  await native('native');
  const login = await restrictedLogin(true);
  try {
    const result = await login.importRows([variantRow(1, { tries: '2nd try' })]);
    assert.deepEqual([result.claimed, result.notes.existing_tick_disagrees], [1, 1]);
  } finally {
    await login.close();
  }
  const tick = (await tickRows()).find(({ uuid }) => uuid === 'native');
  assert.deepEqual([tick?.status, tick?.comment], ['flash', `my edits\n${NOTE}`]);
});

dbTest('an empty comment becomes the note, and a note already there is not added again', async () => {
  await aliasVariant();
  await native('empty');
  await setComment('empty', '');
  await importRecording([variantRow(1)]);
  assert.equal(await commentOf('empty'), NOTE);
  await sql!`TRUNCATE moonboard_logbook_entries`;
  await setComment('empty', `${NOTE}\nmy edits`);
  await importRecording([variantRow(1)]);
  assert.equal(await commentOf('empty'), `${NOTE}\nmy edits`);
});

dbTest('the note is left off when it would pass 2,000 characters, counted as the app counts them', async () => {
  await aliasVariant();
  await native('native');
  // An emoji is two characters to the app. This comment plus the line is exactly 2,000.
  const fits = `😀${'x'.repeat(TICK_COMMENT_MAX_LENGTH - NOTE.length - 3)}`;
  assert.equal(withVariantNote(fits, NOTE).length, TICK_COMMENT_MAX_LENGTH);
  await setComment('native', fits);
  await importRecording([variantRow(1)]);
  assert.equal(await commentOf('native'), `${fits}\n${NOTE}`);
  await sql!`TRUNCATE moonboard_logbook_entries`;
  const tooLong = `${fits}x`;
  assert.equal(withVariantNote(tooLong, NOTE), tooLong);
  await setComment('native', tooLong);
  const { result } = await importRecording([variantRow(1)]);
  assert.equal(result.claimed, 1, 'the claim goes ahead');
  assert.equal(await commentOf('native'), tooLong);
  assert.equal(await ownTick('1'), 'native', 'a deliberate skip still writes the receipt');
});

dbTest('the database function writes the same line as the import for every method, and only that', async () => {
  await native('native');
  for (const method of METHODS) {
    await setComment('native', '');
    const row = { problemId: 999 } as Parameters<typeof tickVariant>[0];
    const expected = tickVariant(row, new Map([[VARIANT, moonBoardVariantAliasSource(method)]]))?.note;
    const [{ changed }] = await sql!`SELECT moonboard_note_variant_tick('native', 'user', ${method}) AS changed`;
    assert.deepEqual([changed, await commentOf('native')], [true, expected], method);
  }
  await setComment('native', 'my edits');
  for (const [uuid, userId, method] of [
    ['native', 'user', 'method_unheard_of'],
    ['native', 'someone-else', 'method_no_kickboard'],
    ['missing', 'user', 'method_no_kickboard'],
  ]) {
    const [{ changed }] = await sql!`SELECT moonboard_note_variant_tick(${uuid}, ${userId}, ${method}) AS changed`;
    assert.equal(changed, false, `${uuid} ${userId} ${method}`);
  }
  await sql!`UPDATE boardsesh_ticks SET board_type = 'kilter' WHERE uuid = 'native'`;
  const [{ changed }] = await sql!`SELECT moonboard_note_variant_tick('native', 'user', 'method_footless') AS changed`;
  assert.equal(changed, false, 'only a MoonBoard tick');
  assert.equal(await commentOf('native'), 'my edits');
});

dbTest('a login without the right pairs the entry as before and only skips the note', async () => {
  await aliasVariant();
  await native('native');
  const rows = [variantRow(1), sourceRow(2, { dateClimbed: '2026-01-03T00:00:00' })];
  const login = await restrictedLogin(false);
  try {
    const first = await login.importRows(rows);
    assert.deepEqual([first.claimed, first.inserted, first.notes.variant_note_skipped], [1, 1, 1]);
    assert.equal(await commentOf('native'), 'my edits');
    assert.equal((await tickRows()).find((tick) => tick.uuid === 'native')?.origin, 'moonboard_import');
    assert.deepEqual(
      (await receipts()).map(({ entry_id }) => entry_id),
      ['1', '2'],
      'every entry gets its receipt',
    );
    assert.equal(await ownTick('1'), 'native');
    const before = await tickRows();
    // A rerun, without the right and then with it, finds every entry receipted.
    for (const grant of [false, true]) {
      if (grant) {
        await login.grantExecute();
      }
      const rerun = await login.importRows(rows);
      assert.deepEqual([rerun.claimed, rerun.inserted, rerun.notes.variant_note_skipped], [0, 0, 0]);
      assert.deepEqual(await tickRows(), before, 'a rerun changes nothing');
    }
  } finally {
    await login.close();
  }
  assert.equal(await commentOf('native'), 'my edits');
  assert.equal((await receipts()).length, 2);
});

dbTest('before the migration the check answers no rather than failing', async () => {
  await sql!.begin(async (transaction) => {
    await transaction`SET LOCAL search_path TO pg_catalog`;
    assert.equal(await canNoteVariantTicks(transaction), false);
  });
});
