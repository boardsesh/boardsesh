import postgres from 'postgres';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../../schema/boards/unified.js';
import { createStrictTable } from '../../moonboard/__tests__/fixture-tables.js';
import type { MoonBoardCatalogFile } from '../catalog-helpers.js';

const adminUrl = process.env.MIGRATION_REPLAY_DB_URL;

/**
 * The fixture server with its port spelled out. A portless URL would let
 * setup follow PGPORT while the importer pins 5432, so the two could reach
 * different servers.
 */
export const fixtureUrl = adminUrl === undefined ? undefined : withExplicitPort(adminUrl);

function withExplicitPort(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.port === '') {
    parsed.port = '5432';
  }
  return parsed.toString();
}

export const BOARD_FILE: MoonBoardCatalogFile = {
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

export async function withScratchDatabase(run: (url: string) => Promise<void>): Promise<void> {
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
