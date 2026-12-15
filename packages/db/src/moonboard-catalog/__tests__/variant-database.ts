import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { createStrictTable } from '../../moonboard/__tests__/fixture-tables.js';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../../schema/boards/unified.js';
import { catalogClimbUuid, legacyCatalogClimbUuid, type MoonBoardCatalogProblem } from '../catalog-helpers.js';
import { runMoonBoardCatalogImport, type CatalogImportLogger } from '../index.js';

// Shared fixtures for the method-variant tests against a real Postgres server:
// a scratch database with the four catalogue tables, a one-file catalogue on
// disk, and the packaged import entry point.

export const adminUrl = process.env.MIGRATION_REPLAY_DB_URL;
const silent: CatalogImportLogger = { info: () => {}, warn: () => {}, error: () => {} };

export const TWIN_ID = 920000;
export const VARIANT_ID = 920001;
export const TWIN = catalogClimbUuid({ id: TWIN_ID });
export const OWNED = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
export const ID_ALIAS = catalogClimbUuid({ id: VARIANT_ID });
export const OLD_ANGLE = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 });
export const VARIANT_SOURCE = moonBoardVariantAliasSource('method_no_kickboard');

export function problem(id: number, name: string, climbMethod: string, repeats: number): MoonBoardCatalogProblem {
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

/** Runs `run` against a fresh database named after `label` and this process, dropped afterwards. */
export async function withScratchDatabase(
  label: string,
  run: (url: string, sql: postgres.Sql) => Promise<void>,
): Promise<void> {
  const fixture = new URL(adminUrl!);
  fixture.port ||= '5432';
  const admin = postgres(fixture.toString(), { max: 1, onnotice: () => {} });
  const databaseName = `bs_moonboard_${label}_${process.pid}`;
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

export async function importBoard(url: string, problems: MoonBoardCatalogProblem[], aliasMethodVariants = true) {
  const result = await runMoonBoardCatalogImport({
    catalogDir: writeBoard(problems),
    dryRun: false,
    databaseUrl: url,
    logger: silent,
    aliasMethodVariants,
  });
  assert.equal(result.outcome, 'completed', result.report.error);
  return result.report.totals;
}

/** The variant's own row from an older import: unlisted unless asked, same holds as the twin, self-aliased. */
export async function seedOwnedRow(sql: postgres.Sql, listed = false) {
  await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, is_listed, characteristics)
  SELECT ${OWNED}, board_type, layout_id, setter_username, 'Twin No Kick', frames, ${listed}, ARRAY['method_no_kickboard']
  FROM board_climbs WHERE uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
  SELECT board_type, ${OWNED}, hold_id, frame_number, hold_state FROM board_climb_holds WHERE climb_uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
  VALUES ('moonboard', ${OWNED}, ${OWNED}, 'older-import')`;
}

export const aliasRows = (sql: postgres.Sql) =>
  sql<{ alias_uuid: string; canonical_uuid: string; source: string }[]>`
    SELECT alias_uuid, canonical_uuid, source FROM board_climb_aliases ORDER BY alias_uuid`;
