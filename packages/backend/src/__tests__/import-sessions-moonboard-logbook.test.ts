import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { v5 as uuidv5 } from 'uuid';
import { applyMoonBoardLogbook } from '@boardsesh/db/moonboard';
import { boardClimbAliases, boardClimbStats, boardClimbs } from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  BACKDATED,
  EVENING,
  expectAllInExplicitSession,
  expectEveningAndBackdatedSessions,
  expectNoSessions,
  groupingSnapshot,
  insertExplicitSession,
  removeClimber,
  seedClimber,
  tickGrouping,
} from './helpers/imported-sessions';
import { getWorkerDatabaseUrl } from './worker-db';

/**
 * The linked MoonBoard account import groups what it writes into inferred
 * sessions (epic #8761). It runs inside its own postgres.js transaction, so
 * the reconcile goes through savepoints on that connection.
 */

const CLIMBER = 'import-sessions-moon-logbook';
const OTHER_CLIMB_UUID = 'import-sessions-other-climb';
const PROBLEMS = [884201, 884202, 884203];
const climbOf = (problemId: number) => uuidv5(`moonboard:${problemId}`, uuidv5.DNS);
const migration = (name: string) => readFileSync(new URL(`../../../db/drizzle/${name}.sql`, import.meta.url), 'utf8');
const RECEIPT_TABLES = `moonboard_import_jobs, moonboard_logbook_entries,
  moonboard_list_item_receipts, moonboard_list_receipts`;

let client: ReturnType<typeof postgres>;

/** The MoonBoard API's date-only field; the import places it at noon UTC. */
const apiDate = (epochMs: number) => `${new Date(epochMs).toISOString().slice(0, 10)}T00:00:00`;

const logbookRow = (apiId: number, problemId: number, climbedAtMs: number) => ({
  apiId,
  itemId: problemId,
  setup: 1,
  configuration: 1,
  climbedAngle: '40°',
  dateClimbed: apiDate(climbedAtMs),
  logbookType: 'problem',
  tries: 'Flashed',
  attempts: 0,
  userGrade: '6A',
  userRating: 3,
  comment: '',
  isBenchmark: false,
});

function snapshotOf(logbook: Array<ReturnType<typeof logbookRow>>) {
  return {
    schemaVersion: 1,
    scope: 'authenticated_account_own_logbook',
    accountId: 'account',
    count: logbook.length,
    observedAppCount: logbook.length,
    response: { gyms: [], logbook },
  };
}

const logbook = [
  logbookRow(1, PROBLEMS[0], EVENING),
  logbookRow(2, PROBLEMS[1], BACKDATED),
  logbookRow(3, PROBLEMS[2], EVENING),
];

const importLogbook = (rows: Array<ReturnType<typeof logbookRow>>) =>
  applyMoonBoardLogbook(client, CLIMBER, 'account', snapshotOf(rows));

async function resetClimber(): Promise<void> {
  await db.execute(sql`DELETE FROM moonboard_logbook_entries WHERE user_id = ${CLIMBER}`);
  await removeClimber(CLIMBER);
}

beforeAll(async () => {
  client = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
  await client.unsafe(`DROP TABLE IF EXISTS ${RECEIPT_TABLES} CASCADE`);
  await client.unsafe(migration('0356_moonboard_oneoff_user_import'));
  await client.unsafe(migration('0357_moonboard_list_receipts'));
  for (const problemId of PROBLEMS) {
    const uuid = climbOf(problemId);
    await db
      .insert(boardClimbs)
      .values({ uuid, boardType: 'moonboard', layoutId: 2, name: uuid })
      .onConflictDoNothing();
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'moonboard', aliasUuid: uuid, canonicalUuid: uuid, source: 'test' })
      .onConflictDoNothing();
    await db
      .insert(boardClimbStats)
      .values({ boardType: 'moonboard', climbUuid: uuid, angle: 40 })
      .onConflictDoNothing();
  }
});

afterAll(async () => {
  await client.unsafe(`DROP TABLE IF EXISTS ${RECEIPT_TABLES} CASCADE`);
  await client.end({ timeout: 2 });
});

describe('MoonBoard account import groups imported ticks into sessions', () => {
  beforeEach(async () => {
    vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'true');
    await resetClimber();
    await seedClimber(CLIMBER);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await resetClimber();
  });

  it('groups a back-dated logbook by the eight-hour gap', async () => {
    const result = await importLogbook(logbook);
    expect(result.inserted).toBe(3);
    expectEveningAndBackdatedSessions(await tickGrouping(CLIMBER));
  });

  it('changes nothing when the same logbook is imported again', async () => {
    await importLogbook(logbook);
    const before = await groupingSnapshot(CLIMBER);
    const again = await importLogbook(logbook);
    expect(again.inserted).toBe(0);
    expect(await groupingSnapshot(CLIMBER)).toEqual(before);
  });

  it('puts an imported climb inside an explicit session into that session', async () => {
    // Entries land at noon UTC; the climber's own session ran from 11:30.
    const noonSessionAt = Date.UTC(2026, 2, 4, 11, 30);
    expect(apiDate(noonSessionAt)).toBe(apiDate(EVENING));
    const explicitId = await insertExplicitSession(CLIMBER, 'moonboard', OTHER_CLIMB_UUID, noonSessionAt);
    await importLogbook([logbook[0], logbook[2]]);
    await expectAllInExplicitSession(CLIMBER, explicitId);
  });

  it('writes no sessions while INFERRED_SESSIONS_ENABLED is off', async () => {
    vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'false');
    await importLogbook(logbook);
    expectNoSessions(await tickGrouping(CLIMBER));
  });

  it('keeps the import when the reconcile fails', async () => {
    // Any failure inside the reconcile: here, every new session is refused.
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION import_sessions_refuse() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'import_sessions_refuse'; END $$`);
    await db.execute(sql`
      CREATE TRIGGER import_sessions_refuse BEFORE INSERT ON board_sessions
      FOR EACH ROW EXECUTE FUNCTION import_sessions_refuse()`);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await importLogbook(logbook);
      expect(result.inserted).toBe(3);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      await db.execute(sql`DROP TRIGGER IF EXISTS import_sessions_refuse ON board_sessions`);
      await db.execute(sql`DROP FUNCTION IF EXISTS import_sessions_refuse()`);
    }
    expectNoSessions(await tickGrouping(CLIMBER));
    expect(await tickGrouping(CLIMBER)).toHaveLength(3);
  });
});
