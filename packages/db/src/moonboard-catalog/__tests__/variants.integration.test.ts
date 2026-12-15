import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import postgres from 'postgres';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { createStrictTable } from '../../moonboard/__tests__/fixture-tables.js';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../../schema/boards/unified.js';
import { catalogClimbUuid, legacyCatalogClimbUuid, type MoonBoardCatalogProblem } from '../catalog-helpers.js';
import { runMoonBoardCatalogImport, type CatalogImportLogger } from '../index.js';

/**
 * The method-variant rule against a real Postgres server, through the packaged
 * entry point: the alias upsert's source switch, idempotent reruns, and the
 * withdrawn pass leaving the twin listed.
 *
 *   MIGRATION_REPLAY_DB_URL=postgres://postgres:password@localhost:5432/postgres \
 *     vp exec tsx --test src/moonboard-catalog/__tests__/variants.integration.test.ts
 */
const adminUrl = process.env.MIGRATION_REPLAY_DB_URL;
const silent: CatalogImportLogger = { info: () => {}, warn: () => {}, error: () => {} };

const TWIN_ID = 920000;
const VARIANT_ID = 920001;
const TWIN = catalogClimbUuid({ id: TWIN_ID });
const OWNED = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
const ID_ALIAS = catalogClimbUuid({ id: VARIANT_ID });

function problem(id: number, name: string, climbMethod: string, repeats: number): MoonBoardCatalogProblem {
  return {
    id,
    name,
    setter: 'A Setter',
    climbMethod,
    moves: 's~C7~|s~E5~|r~G7~|r~G9~|f~I3~|e~I12~|r~J11~|e~K12~',
    holdsetup: 22,
    dateInserted: '2025-08-12T15:25:21.973',
    dateDeleted: null,
    Active: true,
    configurations: [{ apiId: 1, grade: '6A+', userGrade: '6A+', userRating: 3, configuration: '40°', repeats }],
  };
}

function writeBoard(problems: MoonBoardCatalogProblem[]): string {
  const catalogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-variants-'));
  fs.writeFileSync(
    path.join(catalogDir, 'mini-2025.json'),
    JSON.stringify({ count: problems.length, holdsetup: 22, problems }),
  );
  return catalogDir;
}

async function withScratchDatabase(run: (url: string, sql: postgres.Sql) => Promise<void>): Promise<void> {
  const fixture = new URL(adminUrl!);
  fixture.port ||= '5432';
  const admin = postgres(fixture.toString(), { max: 1, onnotice: () => {} });
  const databaseName = `bs_moonboard_variants_${process.pid}`;
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    fixture.pathname = `/${databaseName}`;
    const sql = postgres(fixture.toString(), { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      for (const table of [boardClimbs, boardClimbStats, boardClimbHolds, boardClimbAliases]) {
        await createStrictTable(sql, table);
      }
      await run(fixture.toString(), sql);
    } finally {
      await sql.end();
    }
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();
  }
}

async function importBoard(url: string, problems: MoonBoardCatalogProblem[]) {
  const result = await runMoonBoardCatalogImport({
    catalogDir: writeBoard(problems),
    dryRun: false,
    databaseUrl: url,
    logger: silent,
  });
  assert.equal(result.outcome, 'completed', result.report.error);
  return result.report.totals;
}

const aliasRows = (sql: postgres.Sql) =>
  sql<{ alias_uuid: string; canonical_uuid: string; source: string }[]>`
    SELECT alias_uuid, canonical_uuid, source FROM board_climb_aliases ORDER BY alias_uuid`;

void test(
  'a variant with an old unlisted row resolves to its twin and leaves the twin alone',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      // The variant's own row from an older import: unlisted, same holds, self-aliased.
      await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, is_listed, characteristics)
      SELECT ${OWNED}, board_type, layout_id, setter_username, 'Twin No Kick', frames, false, ARRAY['method_no_kickboard']
      FROM board_climbs WHERE uuid = ${TWIN}`;
      await sql`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
      SELECT board_type, ${OWNED}, hold_id, frame_number, hold_state FROM board_climb_holds WHERE climb_uuid = ${TWIN}`;
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${OWNED}, ${OWNED}, 'older-import')`;
      const twinSource = (await aliasRows(sql)).find((row) => row.alias_uuid === TWIN)?.source;

      for (const run of [1, 2]) {
        const totals = await importBoard(url, [variant, twin]);
        assert.equal(totals.aliasedVariants, 1, `run ${run}`);
        assert.equal(totals.skippedHijacked, 0, `run ${run}`);
        const aliases = await aliasRows(sql);
        for (const uuid of [ID_ALIAS, OWNED]) {
          assert.deepEqual(
            aliases.find((row) => row.alias_uuid === uuid),
            { alias_uuid: uuid, canonical_uuid: TWIN, source: moonBoardVariantAliasSource('method_no_kickboard') },
            `run ${run}`,
          );
        }
        assert.equal(aliases.find((row) => row.alias_uuid === TWIN)?.source, twinSource, 'the twin keeps its source');
        const climbs = await sql`SELECT uuid, name, is_listed, characteristics FROM board_climbs ORDER BY name`;
        assert.deepEqual(
          climbs.map((row) => [row.uuid, row.name, row.is_listed, row.characteristics]),
          [
            [TWIN, 'Twin', true, null],
            [OWNED, 'Twin No Kick', false, ['method_no_kickboard']],
          ],
        );
        const [stats] =
          await sql`SELECT upstream_ascensionist_count::int AS upstream_ascensionist_count FROM board_climb_stats WHERE climb_uuid = ${TWIN}`;
        assert.equal(stats.upstream_ascensionist_count, 40, "the busier variant's stats never reach the twin");
      }

      // A capture that only carries the variant, now withdrawn, keeps the twin in search.
      const totals = await importBoard(url, [{ ...variant, dateDeleted: '2026-12-01T00:00:00' }]);
      assert.equal(totals.withdrawn, 1);
      const [{ is_listed: twinListed }] = await sql`SELECT is_listed FROM board_climbs WHERE uuid = ${TWIN}`;
      assert.equal(twinListed, true);

      // Relabelled to the twin's method, it no longer qualifies; it must not merge over the twin.
      const relabelled = await importBoard(url, [{ ...variant, climbMethod: 'Any marked holds' }]);
      assert.equal(relabelled.skippedHijacked, 1);
      assert.equal(relabelled.matched, 0);
      const [{ name: twinName }] = await sql`SELECT name FROM board_climbs WHERE uuid = ${TWIN}`;
      assert.equal(twinName, 'Twin');
    });
  },
);
