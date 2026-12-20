import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { BOARD_FILE, withScratchDatabase } from './catalog-fixture.js';
import type { MoonBoardCatalogProblem } from '../catalog-helpers.js';
import { runMoonBoardCatalogImport } from '../index.js';

export const skip = !process.env.MIGRATION_REPLAY_DB_URL;
export const example = BOARD_FILE.problems[0];
export const angle = example.configurations![0];
export const second = { ...example, id: 120, moves: 's~J2~|r~D9~|e~H17~' };
export const gone = { ...example, dateDeleted: '2026-06-01T00:00:00Z' };
export const none = { climbs: 0, stats: 0, holds: 0, aliases: 0, unlisted: 0 };

export const logger = { info: () => {}, error: () => {}, warn: () => {} };

export function captures() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-daily-'));
  const catalogDir = path.join(root, 'current');
  const baselineDir = path.join(root, 'baseline');
  fs.mkdirSync(catalogDir);
  fs.mkdirSync(baselineDir);
  function save(dir: string, problems: MoonBoardCatalogProblem[], fields: Record<string, unknown> = {}) {
    fs.writeFileSync(
      path.join(dir, 'MoonBoard 2024.json'),
      JSON.stringify({
        holdsetup: 21,
        count: problems.length,
        problems,
        complete: true,
        requiresResync: false,
        currentVersion: 10,
        ...fields,
      }),
    );
  }
  return { catalogDir, baselineDir, save, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

type Files = ReturnType<typeof captures>;

export async function exercise(
  seed: MoonBoardCatalogProblem[],
  before: MoonBoardCatalogProblem[],
  after: MoonBoardCatalogProblem[],
  check: (args: {
    db: postgres.Sql;
    files: Files;
    run: (digest?: string) => ReturnType<typeof runMoonBoardCatalogImport>;
  }) => Promise<void>,
) {
  await withScratchDatabase(async (databaseUrl) => {
    const files = captures();
    const { catalogDir, baselineDir, save } = files;
    const db = postgres(databaseUrl, { max: 1 });
    try {
      const common = { databaseUrl, holdsetup: 21, catalogDir, logger };
      save(catalogDir, seed);
      const start = await runMoonBoardCatalogImport({ ...common, dryRun: false });
      assert.equal(start.outcome, 'completed', start.report.error);
      save(baselineDir, before);
      save(catalogDir, after);
      const run = (digest?: string) =>
        runMoonBoardCatalogImport({
          ...common,
          dryRun: digest === undefined,
          daily: { baselineDir, expectedDigest: digest },
        });
      await check({ db, files, run });
    } finally {
      await db.end();
      files.cleanup();
    }
  });
}
