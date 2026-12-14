import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../../schema/boards/unified.js';
import { createStrictTable } from '../../moonboard/__tests__/fixture-tables.js';
import { backfillMoonBoardRequiredSetIds, runMoonBoardCatalogImport, type CatalogImportLogger } from '../index.js';
import type { MoonBoardCatalogFile } from '../catalog-helpers.js';
import { acquireCatalogImportLock, releaseCatalogImportLock } from '../run-lock.js';

/**
 * The packaged entry point against a real Postgres server (CI's db-migrations
 * job sets MIGRATION_REPLAY_DB_URL). Each run gets a scratch database holding
 * exact copies of the four tables the importer writes.
 *
 *   MIGRATION_REPLAY_DB_URL=postgres://postgres:password@localhost:5432/postgres \
 *     vp exec tsx --test src/moonboard-catalog/__tests__/import.integration.test.ts
 */
const adminUrl = process.env.MIGRATION_REPLAY_DB_URL;

const silent: CatalogImportLogger = { info: () => {}, warn: () => {}, error: () => {} };

const BOARD_FILE: MoonBoardCatalogFile = {
  count: 1,
  holdsetup: 21,
  problems: [
    {
      id: 910001,
      name: 'Library Dry Run',
      setter: 'A Setter',
      climbMethod: 'Any marked holds',
      moves: 's~K1~|r~E10~|e~I18~',
      holdsetup: 21,
      dateInserted: '2023-11-23T18:00:15.227',
      dateDeleted: null,
      Active: true,
      configurations: [
        {
          apiId: 1,
          grade: '7A+',
          userGrade: '7A',
          userRating: 4,
          configuration: '40°',
          repeats: 10,
          dateDeleted: null,
        },
      ],
    },
  ],
};

async function withScratchDatabase(run: (url: string) => Promise<void>): Promise<void> {
  const admin = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  const databaseName = `bs_moonboard_catalog_lib_${process.pid}`;
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${databaseName}`;
    const setup = postgres(url.toString(), { max: 1, onnotice: () => {} });
    try {
      await setup.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      for (const table of [boardClimbs, boardClimbStats, boardClimbHolds, boardClimbAliases]) {
        await createStrictTable(setup, table);
      }
    } finally {
      await setup.end();
    }
    await run(url.toString());
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();
  }
}

function catalogDirectory(): { catalogDir: string; reportPath: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-catalog-lib-'));
  const catalogDir = path.join(root, 'boards');
  fs.mkdirSync(catalogDir);
  fs.writeFileSync(path.join(catalogDir, 'moonboard-2024.json'), JSON.stringify(BOARD_FILE));
  return { catalogDir, reportPath: path.join(root, 'report.json') };
}

void test(
  'a dry run through the packaged entry returns and writes the CLI report shape and commits nothing',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url) => {
      const { catalogDir, reportPath } = catalogDirectory();
      const client = postgres(url, { max: 1, max_lifetime: null, onnotice: () => {} });
      try {
        const result = await runMoonBoardCatalogImport({
          catalogDir,
          dryRun: true,
          reportPath,
          client,
          logger: silent,
        });

        assert.equal(result.outcome, 'completed');
        const { report } = result;
        assert.deepEqual(Object.keys(report), ['version', 'dryRun', 'startedAt', 'finishedAt', 'boards', 'totals']);
        assert.equal(report.version, 1);
        assert.equal(report.dryRun, true);
        assert.ok(!Number.isNaN(Date.parse(report.startedAt)));
        assert.ok(!Number.isNaN(Date.parse(report.finishedAt)));
        assert.equal(report.boards.length, 1);
        assert.deepEqual(
          { holdsetup: report.boards[0].holdsetup, layoutId: report.boards[0].layoutId, file: report.boards[0].file },
          { holdsetup: 21, layoutId: 3, file: 'moonboard-2024.json' },
        );
        assert.equal(report.totals.problems, 1);
        assert.equal(report.totals.inserted, 1);
        assert.equal(report.totals.climbs, 1);
        assert.equal(report.totals.stats, 1);
        assert.equal(report.totals.holds, 3);
        const { holdsetup: _holdsetup, layoutId: _layoutId, file: _file, ...boardCounters } = report.boards[0];
        assert.deepEqual(boardCounters, report.totals);
        assert.equal(result.insertedClimbUuids.length, 1);

        // The file on disk is the object the caller got back.
        assert.deepEqual(JSON.parse(fs.readFileSync(reportPath, 'utf-8')), report);

        // Rolled back, and the run lock released for the next run.
        const [{ climbs }] = await client`SELECT count(*)::int AS climbs FROM board_climbs`;
        assert.equal(climbs, 0);
        const relock = await acquireCatalogImportLock(drizzle(client));
        assert.equal(relock.acquired, true);
        await releaseCatalogImportLock(drizzle(client));
      } finally {
        await client.end();
      }
    });
  },
);

void test(
  'a pooled client is refused and a held lock reports lock-busy, both with a report',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url) => {
      const { catalogDir, reportPath } = catalogDirectory();
      const pooled = postgres(url, { max: 4, onnotice: () => {} });
      const holder = postgres(url, { max: 1, onnotice: () => {} });
      try {
        const refused = await runMoonBoardCatalogImport({
          catalogDir,
          dryRun: true,
          reportPath,
          client: pooled,
          logger: silent,
        });
        assert.equal(refused.outcome, 'failed');
        assert.match(refused.report.error ?? '', /dedicated connection/);
        assert.deepEqual(JSON.parse(fs.readFileSync(reportPath, 'utf-8')), refused.report);

        const holderDb = drizzle(holder);
        assert.equal((await acquireCatalogImportLock(holderDb)).acquired, true);
        const busy = await runMoonBoardCatalogImport({
          catalogDir,
          dryRun: false,
          reportPath,
          databaseUrl: url,
          logger: silent,
        });
        assert.equal(busy.outcome, 'lock-busy');
        assert.equal(busy.report.dryRun, false);
        assert.deepEqual(busy.report.boards, []);
        assert.match(busy.report.error ?? '', /already holds the run lock/);
        await releaseCatalogImportLock(holderDb);
      } finally {
        await pooled.end();
        await holder.end();
      }
    });
  },
);

void test('the set-id backfill can be scoped to the climbs a run inserted', { skip: !adminUrl }, async () => {
  await withScratchDatabase(async (url) => {
    const { catalogDir } = catalogDirectory();
    const imported = await runMoonBoardCatalogImport({ catalogDir, dryRun: false, databaseUrl: url, logger: silent });
    assert.equal(imported.outcome, 'completed');
    assert.equal(imported.insertedClimbUuids.length, 1);

    const client = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await client`INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, angle)
        VALUES ('out-of-scope', 'moonboard', 3, 'someone', 'Other', 'p1r42', 40)`;
      const result = await backfillMoonBoardRequiredSetIds({
        client,
        climbUuids: imported.insertedClimbUuids,
        logger: silent,
      });
      assert.equal(result.eligible, 1);
      assert.equal(result.processed, 1);
      assert.equal(
        result.breakdown.reduce((sum, row) => sum + row.count, 0),
        1,
      );
      const rows = await client`SELECT uuid, required_set_ids FROM board_climbs ORDER BY uuid`;
      const byUuid = new Map(rows.map((row) => [row.uuid as string, row.required_set_ids as number[] | null]));
      assert.notEqual(byUuid.get(imported.insertedClimbUuids[0]), null);
      assert.equal(byUuid.get('out-of-scope'), null);
    } finally {
      await client.end();
    }
  });
});
