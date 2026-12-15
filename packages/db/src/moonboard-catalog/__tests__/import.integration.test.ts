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

/**
 * The fixture server with its port spelled out. A portless URL would let
 * setup follow PGPORT while the importer pins 5432, so the two could reach
 * different servers.
 */
const fixtureUrl = adminUrl === undefined ? undefined : withExplicitPort(adminUrl);

function withExplicitPort(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.port === '') {
    parsed.port = '5432';
  }
  return parsed.toString();
}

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
  const admin = postgres(fixtureUrl!, { max: 1, onnotice: () => {} });
  const databaseName = `bs_moonboard_catalog_lib_${process.pid}`;
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    const url = new URL(fixtureUrl!);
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

function catalogDirectory(extraFiles: Record<string, string> = {}): { catalogDir: string; reportPath: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-catalog-lib-'));
  const catalogDir = path.join(root, 'boards');
  fs.mkdirSync(catalogDir);
  fs.writeFileSync(path.join(catalogDir, 'moonboard-2024.json'), JSON.stringify(BOARD_FILE));
  for (const [name, contents] of Object.entries(extraFiles)) {
    fs.writeFileSync(path.join(catalogDir, name), contents);
  }
  return { catalogDir, reportPath: path.join(root, 'report.json') };
}

/** True when a session other than the importer's can take the run lock, i.e. the run released it. */
async function lockIsFree(url: string): Promise<boolean> {
  const other = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const otherDb = drizzle(other);
    const result = await acquireCatalogImportLock(otherDb);
    if (result.acquired) {
      await releaseCatalogImportLock(otherDb);
    }
    return result.acquired;
  } finally {
    await other.end();
  }
}

function readReport(reportPath: string): unknown {
  return JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
}

void test(
  'a dry run through the packaged entry returns and writes the CLI report shape and commits nothing',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url) => {
      const { catalogDir, reportPath } = catalogDirectory();
      const result = await runMoonBoardCatalogImport({
        catalogDir,
        dryRun: true,
        reportPath,
        databaseUrl: url,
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
      const { holdsetup, layoutId, file, ...boardCounters } = report.boards[0];
      assert.deepEqual({ holdsetup, layoutId, file }, { holdsetup: 21, layoutId: 3, file: 'moonboard-2024.json' });
      assert.deepEqual(boardCounters, report.totals);
      assert.equal(report.totals.problems, 1);
      assert.equal(report.totals.inserted, 1);
      assert.equal(report.totals.climbs, 1);
      assert.equal(report.totals.stats, 1);
      assert.equal(report.totals.holds, 3);
      assert.equal(result.insertedClimbUuids.length, 1);
      // The file on disk is the object the caller got back.
      assert.deepEqual(readReport(reportPath), report);

      // Rolled back, and the run lock released: another session can take it.
      const check = postgres(url, { max: 1, onnotice: () => {} });
      try {
        const [{ climbs }] = await check`SELECT count(*)::int AS climbs FROM board_climbs`;
        assert.equal(climbs, 0);
      } finally {
        await check.end();
      }
      assert.equal(await lockIsFree(url), true);
    });
  },
);

void test(
  'a held lock reports lock-busy with a report, and overlapping runs never both import',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url) => {
      const { catalogDir, reportPath } = catalogDirectory();
      const holder = postgres(url, { max: 1, onnotice: () => {} });
      try {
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
        assert.deepEqual(readReport(reportPath), busy.report);
        await releaseCatalogImportLock(holderDb);
      } finally {
        await holder.end();
      }

      // Each run opens its own session, so the advisory lock is never shared:
      // two concurrent runs insert the new climb at most once between them.
      const runs = await Promise.all(
        [0, 1].map(() => runMoonBoardCatalogImport({ catalogDir, dryRun: false, databaseUrl: url, logger: silent })),
      );
      for (const run of runs) {
        assert.ok(run.outcome === 'completed' || run.outcome === 'lock-busy');
      }
      assert.equal(runs.flatMap((run) => run.insertedClimbUuids).length, 1);
      assert.equal(await lockIsFree(url), true);
    });
  },
);

void test(
  'an unreadable catalog directory still returns and writes a failed report',
  { skip: !adminUrl || process.getuid?.() === 0 },
  async () => {
    const { catalogDir, reportPath } = catalogDirectory();
    fs.chmodSync(catalogDir, 0o000);
    try {
      const result = await runMoonBoardCatalogImport({
        catalogDir,
        dryRun: true,
        reportPath,
        databaseUrl: fixtureUrl!,
        logger: silent,
      });
      assert.equal(result.outcome, 'failed');
      assert.match(result.report.error ?? '', /could not be read/);
      assert.deepEqual(readReport(reportPath), result.report);
    } finally {
      fs.chmodSync(catalogDir, 0o755);
    }
  },
);

void test(
  'a later board failing keeps the committed board in the report and the inserted climbs',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url) => {
      const { catalogDir } = catalogDirectory({ 'zz-broken.json': '{not json' });
      const result = await runMoonBoardCatalogImport({ catalogDir, dryRun: false, databaseUrl: url, logger: silent });
      assert.equal(result.outcome, 'failed');
      assert.equal(result.report.failedFile, 'zz-broken.json');
      assert.equal(result.report.boards.length, 1);
      assert.equal(result.insertedClimbUuids.length, 1);
    });
    // A logger that throws after a board commits must not lose that board either.
    await withScratchDatabase(async (url) => {
      const { catalogDir } = catalogDirectory();
      const throwingLogger: CatalogImportLogger = {
        ...silent,
        info: (message: string) => {
          if (message.includes('✓ climbs')) {
            throw new Error('logger broke');
          }
        },
      };
      const result = await runMoonBoardCatalogImport({
        catalogDir,
        dryRun: false,
        databaseUrl: url,
        logger: throwingLogger,
      });
      assert.equal(result.outcome, 'failed');
      assert.equal(result.report.failedFile, undefined);
      assert.equal(result.report.boards.length, 1);
      assert.equal(result.insertedClimbUuids.length, 1);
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
      const climbUuids = imported.insertedClimbUuids;
      for (const batchSize of [0, 10_001]) {
        await assert.rejects(
          backfillMoonBoardRequiredSetIds({ databaseUrl: url, climbUuids, batchSize, logger: silent }),
          /batchSize must be an integer from 1 to 10000/,
        );
      }
      const result = await backfillMoonBoardRequiredSetIds({ databaseUrl: url, climbUuids, logger: silent });
      assert.equal(result.eligible, 1);
      assert.equal(result.processed, 1);
      assert.equal(
        result.breakdown.reduce((sum, row) => sum + row.count, 0),
        1,
      );
      const rows = await client`SELECT uuid, required_set_ids FROM board_climbs ORDER BY uuid`;
      const byUuid = new Map(rows.map((row) => [row.uuid as string, row.required_set_ids as number[] | null]));
      assert.notEqual(byUuid.get(climbUuids[0]), null);
      assert.equal(byUuid.get('out-of-scope'), null);
    } finally {
      await client.end();
    }
  });
});

const PG_VARIABLES = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'] as const;

/** Runs `run` with the PG* variables set to `values` (unset when omitted), then restores them. */
async function withPgEnvironment(
  values: Partial<Record<(typeof PG_VARIABLES)[number], string>>,
  run: () => Promise<void>,
): Promise<void> {
  const saved = Object.fromEntries(PG_VARIABLES.map((key) => [key, process.env[key]]));
  for (const key of PG_VARIABLES) {
    const value = values[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    await run();
  } finally {
    for (const key of PG_VARIABLES) {
      const value = saved[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

/** The PG* values that would reach `url`'s server and database. */
function pgEnvironmentFor(url: URL): Partial<Record<(typeof PG_VARIABLES)[number], string>> {
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
  };
}

async function climbCount(url: string): Promise<number> {
  const check = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [{ count }] = await check<{ count: string }[]>`SELECT count(*)::int AS count FROM board_climbs`;
    return Number(count);
  } finally {
    await check.end();
  }
}

/** `url` plus a `database` query parameter naming a database that does not exist. */
function conflictingQueryUrl(url: string): string {
  const conflict = new URL(url);
  conflict.searchParams.set('database', 'bs_moonboard_catalog_lib_conflict_missing');
  return conflict.toString();
}

void test(
  'a missing or partial URL is refused instead of writing to the PG* database',
  { skip: adminUrl ? false : 'MIGRATION_REPLAY_DB_URL not set' },
  async () => {
    await withScratchDatabase(async (url) => {
      const scratch = new URL(url);
      // The ambient variables point at the scratch database: the fallback
      // postgres.js would use if the URL were not checked first.
      await withPgEnvironment(pgEnvironmentFor(scratch), async () => {
        const { catalogDir } = catalogDirectory();
        const missing = [
          undefined,
          '',
          '   ',
          'postgres://',
          `postgres://${scratch.host}`,
          `postgres://${scratch.host}/?dbname=${scratch.pathname.slice(1)}`,
          // A conflicting path/query pair: the query would win in the driver.
          conflictingQueryUrl(url),
        ] as unknown as string[];
        // Messages name the case by index: some cases hold the fixture's password.
        for (const [index, databaseUrl] of missing.entries()) {
          const result = await runMoonBoardCatalogImport({ catalogDir, dryRun: false, databaseUrl, logger: silent });
          assert.equal(result.outcome, 'failed', `import, case ${index}`);
          assert.match(result.report.error ?? '', /databaseUrl/);
          assert.deepEqual(result.insertedClimbUuids, []);
          await assert.rejects(
            backfillMoonBoardRequiredSetIds({ databaseUrl, logger: silent }),
            /databaseUrl/,
            `backfill, case ${index}`,
          );
        }
      });
      assert.equal(await climbCount(url), 0);
    });
  },
);

// Live only when the fixture is on 5432: anywhere else a portless URL would
// reach whatever listens on 5432 with the fixture's login. The resolved
// driver options are checked without connecting in database-url.test.ts.
const fixtureOnDefaultPort = fixtureUrl !== undefined && new URL(fixtureUrl).port === '5432';

void test(
  'a URL without a port means 5432, whatever PGPORT says',
  { skip: fixtureOnDefaultPort ? false : 'needs MIGRATION_REPLAY_DB_URL on port 5432' },
  async () => {
    await withScratchDatabase(async (url) => {
      const withoutPort = new URL(url);
      withoutPort.port = '';
      const { catalogDir } = catalogDirectory();
      // Bogus PGPORT/PGHOST/PGDATABASE must not stop the URL's own target
      // from being used.
      await withPgEnvironment({ PGHOST: 'ambient.invalid', PGPORT: '1', PGDATABASE: 'ambient_missing' }, async () => {
        const result = await runMoonBoardCatalogImport({
          catalogDir,
          dryRun: false,
          databaseUrl: withoutPort.toString(),
          logger: silent,
        });
        assert.equal(result.outcome, 'completed', result.report.error);
        const backfill = await backfillMoonBoardRequiredSetIds({
          databaseUrl: withoutPort.toString(),
          climbUuids: result.insertedClimbUuids,
          logger: silent,
        });
        assert.equal(backfill.processed, 1);
      });
      assert.equal(await climbCount(url), 1);
    });
  },
);
