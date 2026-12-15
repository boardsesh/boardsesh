import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import postgres from 'postgres';
import { runMoonBoardCatalogImport, type CatalogImportLogger } from '../../moonboard-catalog/index.js';
import type { MoonBoardCatalogProblem } from '../../moonboard-catalog/catalog-helpers.js';
import { boardseshTicks } from '../../schema/app/ascents.js';
import {
  boardClimbAliases,
  boardClimbHolds,
  boardClimbRatings,
  boardClimbs,
  boardClimbStats,
} from '../../schema/boards/unified.js';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../identity.js';
import { applyMoonBoardLogbook } from '../logbook.js';
import { MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN } from '../variant-alias.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { applyGeneratedMigration, createLooseTable, createStrictTable } from './fixture-tables.js';
import { snapshot, sourceRow } from './logbook-database.js';
import { restrictedTickLogin } from './restricted-tick-login.js';

// The catalogue-to-logbook path with nothing hand-seeded in between: the real
// catalogue import decides whether a "No kickboard" problem is its listed
// twin's method variant and writes the aliases, and the real logbook import
// reads them. The variant's old unlisted row comes from earlier catalogue runs
// too (imported, then withdrawn), which is the case the variant rule covers.
//
// Each test gets a scratch database next to MOONBOARD_TEST_DATABASE_URL: the
// catalogue import opens its own connection and writes the default schema.

const testUrl = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const silent: CatalogImportLogger = { info: () => {}, warn: () => {}, error: () => {} };
const NOTE = 'Logged on MoonBoard as the No kickboard version';
const HOLDSETUP = 22;
const TWIN_ID = 920000;
const VARIANT_ID = 920001;
const TWIN = catalogClimbUuid({ id: TWIN_ID });
const VARIANT = catalogClimbUuid({ id: VARIANT_ID });

function problem(id: number, name: string, climbMethod: string, repeats: number): MoonBoardCatalogProblem {
  return {
    id,
    name,
    setter: 'A Setter',
    climbMethod,
    moves: 's~C7~|s~E5~|r~G7~|r~G9~|f~I3~|e~I12~|r~J11~|e~K12~',
    holdsetup: HOLDSETUP,
    dateInserted: '2025-08-12T15:25:21.973',
    dateDeleted: null,
    Active: true,
    configurations: [{ apiId: 1, grade: '6A+', userGrade: '6A+', userRating: 3, configuration: '40°', repeats }],
  };
}
const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);

/** A logbook entry for `itemId` on this board at 40°, flashed on the given day. */
const entry = (apiId: number, itemId: number, day: string) =>
  sourceRow(apiId, { itemId, setup: HOLDSETUP, dateClimbed: `${day}T00:00:00` });

async function withScratchDatabase(run: (url: string, sql: postgres.Sql) => Promise<void>): Promise<void> {
  const target = new URL(testUrl!);
  const admin = postgres(target.toString(), { max: 1, onnotice: () => {} });
  const databaseName = `moonboard_variant_e2e_${process.pid}_test`;
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    target.pathname = `/${databaseName}`;
    const sql = postgres(target.toString(), { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe(`
        CREATE TABLE users(id text PRIMARY KEY, name text);
        CREATE TABLE user_profiles(user_id text, display_name text);
        CREATE TABLE moonboard_logbook_entries(user_id text, account_id text, entry_id text, tick_uuid text,
          PRIMARY KEY(user_id, account_id, entry_id));
        CREATE TYPE tick_origin AS ENUM ('native','aurora_pull','kilter_pull','json_import','moonboard_import');`);
      for (const table of [boardClimbs, boardClimbStats, boardClimbHolds, boardClimbAliases, boardClimbRatings]) {
        await createStrictTable(sql, table);
      }
      await createLooseTable(sql, boardseshTicks);
      await sql.unsafe('CREATE UNIQUE INDEX ON boardsesh_ticks(uuid)');
      await applyGeneratedMigration(sql, 'public', '_moonboard_variant_tick_note');
      await sql`INSERT INTO users VALUES ('user', 'Synthetic Climber')`;
      await run(target.toString(), sql);
    } finally {
      await sql.end();
    }
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();
  }
}

async function importCatalogue(url: string, problems: MoonBoardCatalogProblem[], aliasMethodVariants: boolean) {
  const catalogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-variant-e2e-'));
  try {
    fs.writeFileSync(
      path.join(catalogDir, 'mini-2025.json'),
      JSON.stringify({ count: problems.length, holdsetup: HOLDSETUP, problems }),
    );
    const result = await runMoonBoardCatalogImport({
      catalogDir,
      dryRun: false,
      databaseUrl: url,
      logger: silent,
      aliasMethodVariants,
    });
    assert.equal(result.outcome, 'completed', result.report.error);
    return result.report.totals;
  } finally {
    fs.rmSync(catalogDir, { recursive: true, force: true });
  }
}

/**
 * Earlier runs leave the variant its own unlisted row (imported alone, then
 * withdrawn) and list the twin; the last run carries both, as a full capture
 * does. Every run passes the same `aliasMethodVariants`.
 */
async function catalogueTwinAndVariant(url: string, sql: postgres.Sql, aliasMethodVariants: boolean) {
  await importCatalogue(url, [variant], aliasMethodVariants);
  await importCatalogue(url, [{ ...variant, dateDeleted: '2026-01-01T00:00:00' }], aliasMethodVariants);
  await importCatalogue(url, [twin], aliasMethodVariants);
  const listed = await sql`SELECT uuid, is_listed FROM board_climbs ORDER BY uuid`;
  assert.deepEqual(
    listed.map((row) => [row.uuid, row.is_listed]),
    [TWIN, VARIANT].sort().map((uuid) => [uuid, uuid === TWIN]),
    'the variant owns an old unlisted row and the twin is listed',
  );
  const totals = await importCatalogue(url, [variant, twin], aliasMethodVariants);
  assert.equal(totals.aliasedVariants, 1, 'the full run recognises the variant');
  assert.equal(totals.skippedHijacked, 0);
}

/** The climber's own Boardsesh tick on the twin, on the day of the first variant entry. */
const nativeTickOnTwin = (sql: postgres.Sql) =>
  sql`INSERT INTO boardsesh_ticks(uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, comment, difficulty, quality, climbed_at)
    VALUES ('native', 'user', 'moonboard', ${TWIN}, 40, 'flash', 1, 'my edits', 22, 5, '2026-01-02 18:00:00')`;
const ticks = async (sql: postgres.Sql) => [
  ...(await sql`SELECT uuid, climb_uuid, status, origin, comment, updated_at FROM boardsesh_ticks ORDER BY uuid`),
];
const tickOf = async (sql: postgres.Sql, entryId: string) => {
  const [receipt] = await sql`SELECT tick_uuid FROM moonboard_logbook_entries WHERE entry_id = ${entryId}`;
  return (await ticks(sql)).find((tick) => tick.uuid === receipt?.tick_uuid);
};

/** Import the logbook as the worker does: a login with no right on comments, here holding EXECUTE on the note function. */
async function importLogbookAsWorker(url: string, sql: postgres.Sql, rows: unknown[]) {
  const login = await restrictedTickLogin({ admin: sql, url, schema: 'public', execute: true });
  try {
    return await applyMoonBoardLogbook(login.worker, 'user', 'account', snapshot(rows));
  } finally {
    await login.close();
  }
}

void test(
  'a full catalogue import with aliasMethodVariants lets the logbook import note the variant on new and claimed ticks',
  { skip: !testUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      await catalogueTwinAndVariant(url, sql, true);
      const variantAliases =
        await sql`SELECT alias_uuid, canonical_uuid, source FROM board_climb_aliases WHERE alias_uuid = ${VARIANT}`;
      assert.deepEqual(
        variantAliases.map((row) => ({ ...row })),
        [{ alias_uuid: VARIANT, canonical_uuid: TWIN, source: 'moonboard-catalog-variant:method_no_kickboard' }],
        'the catalogue import wrote the variant source',
      );
      await nativeTickOnTwin(sql);

      const rows = [
        entry(1, VARIANT_ID, '2026-01-02'),
        entry(2, VARIANT_ID, '2026-01-03'),
        entry(3, TWIN_ID, '2026-01-04'),
      ];
      const first = await importLogbookAsWorker(url, sql, rows);
      assert.deepEqual(
        [first.claimed, first.inserted, first.unresolvedProblemIds, first.notes.variant_note_skipped],
        [1, 2, [], 0],
      );
      // (b) The climber's same-day tick on the twin is claimed and gets the line after their words.
      const claimed = await tickOf(sql, '1');
      assert.deepEqual(
        [claimed?.uuid, claimed?.origin, claimed?.comment],
        ['native', 'moonboard_import', `my edits\n${NOTE}`],
      );
      // (a) A new tick on the variant lands on the twin with the line after the MoonBoard comment.
      const added = await tickOf(sql, '2');
      assert.deepEqual([added?.climb_uuid, added?.comment], [TWIN, `source comment\n${NOTE}`]);
      const onTwin = await tickOf(sql, '3');
      assert.deepEqual(
        [onTwin?.climb_uuid, onTwin?.comment],
        [TWIN, 'source comment'],
        'the twin’s own entry gets no line',
      );
      const [{ count: onVariantRow }] =
        await sql`SELECT count(*)::int FROM boardsesh_ticks WHERE climb_uuid = ${VARIANT}`;
      assert.equal(onVariantRow, 0, 'nothing lands on the variant’s unlisted row');

      // (c) A rerun of the logbook, and of the full catalogue import, adds nothing.
      const before = await ticks(sql);
      await importCatalogue(url, [variant, twin], true);
      const rerun = await importLogbookAsWorker(url, sql, rows);
      assert.deepEqual([rerun.claimed, rerun.inserted, rerun.notes.variant_note_skipped], [0, 0, 0]);
      assert.deepEqual(await ticks(sql), before);
    });
  },
);

void test(
  'without aliasMethodVariants no variant source is written and the entry is imported as before, with no line',
  { skip: !testUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      await catalogueTwinAndVariant(url, sql, false);
      const [{ count: variantSources }] =
        await sql`SELECT count(*)::int FROM board_climb_aliases WHERE source LIKE ${MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN}`;
      assert.equal(variantSources, 0);
      const [{ canonical_uuid: variantTarget }] =
        await sql`SELECT canonical_uuid FROM board_climb_aliases WHERE alias_uuid = ${VARIANT}`;
      assert.equal(variantTarget, VARIANT, 'the variant’s id still resolves to its own row, as before this change');
      await nativeTickOnTwin(sql);

      const rows = [entry(1, VARIANT_ID, '2026-01-02')];
      const result = await importLogbookAsWorker(url, sql, rows);
      assert.deepEqual(
        [result.claimed, result.inserted, result.unresolvedProblemIds, result.notes.variant_note_skipped],
        [0, 1, [], 0],
      );
      const added = await tickOf(sql, '1');
      assert.deepEqual([added?.climb_uuid, added?.comment], [VARIANT, 'source comment'], 'its own row, no line');
      const native = (await ticks(sql)).find((tick) => tick.uuid === 'native');
      assert.deepEqual([native?.origin, native?.comment], ['native', 'my edits'], 'the twin’s tick is not claimed');
      const before = await ticks(sql);
      assert.equal((await importLogbookAsWorker(url, sql, rows)).inserted, 0);
      assert.deepEqual(await ticks(sql), before);
    });
  },
);

void test(
  'equally good same-day matches keep the variant line on the variant’s tick, in every source order and on rerun',
  { skip: !testUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      await catalogueTwinAndVariant(url, sql, true);
      // A tick from before climb identity became angle-agnostic carries the
      // variant's per-angle uuid, which the catalogue import aliases to the twin.
      const legacyVariant = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
      const [{ canonical_uuid: legacyTarget }] =
        await sql`SELECT canonical_uuid FROM board_climb_aliases WHERE alias_uuid = ${legacyVariant}`;
      assert.ok([VARIANT, TWIN].includes(legacyTarget), 'the per-angle id reaches the twin');
      for (const variantClimb of [VARIANT, legacyVariant]) {
        for (const [twinTick, variantTick] of [
          ['aaa', 'zzz'],
          ['zzz', 'aaa'],
        ]) {
          // Entry ids for the variant and the twin; with no twin entry the
          // variant's entry alone picks between the two flashes.
          for (const [variantEntry, twinEntry] of [[1, 2], [2, 1], [1]]) {
            const scenario = `variant tick ${variantTick} on ${variantClimb === VARIANT ? 'id' : 'per-angle id'}, entries ${variantEntry}/${twinEntry ?? '-'}`;
            await sql`DELETE FROM moonboard_logbook_entries`;
            await sql`DELETE FROM boardsesh_ticks`;
            // Two native flashes on one day at 40°, one try each: one logged on
            // the twin, one on the variant.
            for (const [uuid, climb, comment] of [
              [twinTick, TWIN, 'standard'],
              [variantTick, variantClimb, 'variant'],
            ]) {
              await sql`INSERT INTO boardsesh_ticks(uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, comment, difficulty, quality, climbed_at)
                VALUES (${uuid}, 'user', 'moonboard', ${climb}, 40, 'flash', 1, ${comment}, 22, 5, '2026-01-02 18:00:00')`;
            }
            const rows = [entry(variantEntry, VARIANT_ID, '2026-01-02')];
            const receiptsWanted = [[String(variantEntry), variantTick]];
            if (twinEntry !== undefined) {
              rows.push(entry(twinEntry, TWIN_ID, '2026-01-02'));
              receiptsWanted.push([String(twinEntry), twinTick]);
            }
            const expectPairs = async (when: string) => {
              const receipts = await sql`SELECT entry_id, tick_uuid FROM moonboard_logbook_entries ORDER BY entry_id`;
              assert.deepEqual(
                receipts.map((receipt) => [receipt.entry_id, receipt.tick_uuid]),
                [...receiptsWanted].sort(([left], [right]) => left.localeCompare(right)),
                `${scenario}, ${when}: each entry keeps the tick on its own problem`,
              );
              const byUuid = Object.fromEntries(
                (await ticks(sql)).map((tick) => [tick.uuid, [tick.origin, tick.comment]]),
              );
              assert.deepEqual(
                byUuid,
                {
                  [twinTick]: [twinEntry === undefined ? 'native' : 'moonboard_import', 'standard'],
                  [variantTick]: ['moonboard_import', `variant\n${NOTE}`],
                },
                `${scenario}, ${when}: only the variant’s tick gets the line, after the climber’s words`,
              );
            };
            const first = await importLogbookAsWorker(url, sql, rows);
            assert.deepEqual(
              [first.claimed, first.inserted, first.notes.variant_note_skipped],
              [rows.length, 0, 0],
              scenario,
            );
            await expectPairs('first run');
            const before = await ticks(sql);
            const rerun = await importLogbookAsWorker(url, sql, rows);
            assert.deepEqual([rerun.claimed, rerun.inserted], [0, 0], scenario);
            await expectPairs('rerun');
            assert.deepEqual(await ticks(sql), before, `${scenario}: the rerun changes nothing`);
          }
        }
      }
    });
  },
);
