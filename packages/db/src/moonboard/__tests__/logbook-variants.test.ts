import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import postgres from 'postgres';
import { catalogClimbUuid } from '../identity.js';
import { applyMoonBoardLogbook } from '../logbook.js';
import { TICK_COMMENT_MAX_LENGTH, variantTickNote, withVariantNote } from '../logbook-variants.js';
import { moonBoardVariantAliasSource } from '../variant-alias.js';
import { canonical, snapshot, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Problem 999 is a "No kickboard" variant of problem 42: the catalogue points
// its id at 42's climb and records the method in the alias source. Its ticks
// land on 42's climb with one line saying which version was logged.

const { sql, schema, dbTest, native, importRecording, tickRows, receipts } = useLogbookDatabase();
const NOTE = 'Logged on MoonBoard as the No kickboard version';
const VARIANT = catalogClimbUuid({ id: 999 });
const variantRow = (apiId = 1, overrides: Record<string, unknown> = {}) =>
  sourceRow(apiId, { itemId: 999, ...overrides });
const aliasVariant = () =>
  sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${VARIANT},${canonical},${moonBoardVariantAliasSource('method_no_kickboard')})`;
const commentOf = async (uuid: string) => (await tickRows()).find((tick) => tick.uuid === uuid)?.comment;
const ownTick = async (entryId: string) =>
  (await receipts()).find((receipt) => receipt.entry_id === entryId)?.tick_uuid;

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
  assert.equal(
    variantTickNote(row, new Map([[VARIANT, moonBoardVariantAliasSource('method_footless')]])),
    'Logged on MoonBoard as the Footless version',
  );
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

dbTest('a tick the climber logged gets the note after their own comment, once', async () => {
  await aliasVariant();
  await native('native');
  const { result } = await importRecording([variantRow(1)]);
  assert.equal(result.claimed, 1);
  assert.equal(await commentOf('native'), `my edits\n${NOTE}`);
  await importRecording([variantRow(1), variantRow(2, { dateClimbed: '2026-01-05T00:00:00' })]);
  assert.equal(await commentOf('native'), `my edits\n${NOTE}`);
});

dbTest('an entry that waited for the catalogue gets the note once the variant alias lands', async () => {
  const first = await importRecording([variantRow(1)]);
  assert.deepEqual(first.result.unresolvedProblemIds, [999]);
  await aliasVariant();
  const retry = await importRecording([variantRow(1)]);
  assert.equal(retry.result.inserted, 1);
  assert.equal(await commentOf((await ownTick('1'))!), `source comment\n${NOTE}`);
});

dbTest('a login without rights on tick comments links the tick and leaves its comment alone', async () => {
  await aliasVariant();
  await native('native');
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
    REVOKE SELECT, UPDATE ON "${schema}".boardsesh_ticks FROM ${role};
    GRANT SELECT (${allowed}), UPDATE (${allowed}) ON "${schema}".boardsesh_ticks TO ${role};`);
  const worker = postgres(process.env.MOONBOARD_TEST_DATABASE_URL!, {
    max: 1,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  try {
    await worker.unsafe(`SET ROLE ${role}`);
    const result = await applyMoonBoardLogbook(worker, 'user', 'account', snapshot([variantRow(1)]));
    assert.equal(result.claimed, 1);
  } finally {
    await worker.end();
    await sql!.unsafe(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
  }
  assert.equal(await commentOf('native'), 'my edits');
  assert.equal((await tickRows()).find((tick) => tick.uuid === 'native')?.origin, 'moonboard_import');
});
