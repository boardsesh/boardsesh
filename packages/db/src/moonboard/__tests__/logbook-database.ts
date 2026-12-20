import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { boardseshTicks } from '../../schema/app/ascents.js';
import { boardClimbRatings, boardClimbs, boardClimbStats } from '../../schema/boards/unified.js';
import { catalogClimbUuid } from '../identity.js';
import { applyMoonBoardLogbook } from '../logbook.js';
import {
  MOONBOARD_LOGBOOK_IMPORT_NOTES,
  type MoonBoardLogbookImportNotes,
  type MoonBoardLogbookImportOptions,
} from '../types.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { createLooseTable, createStrictTable } from './fixture-tables.js';

/** One logbook entry for problem 42 on setup 1 at 40°, flashed on 2 January. */
export const sourceRow = (apiId = 1, overrides: Record<string, unknown> = {}) => ({
  apiId,
  itemId: 42,
  setup: 1,
  configuration: 1,
  climbedAngle: '40°',
  dateClimbed: '2026-01-02T00:00:00',
  logbookType: 'problem',
  tries: 'Flashed',
  attempts: 0,
  grade: '6C',
  rating: 4,
  userGrade: '6A',
  userRating: 3,
  comment: 'source comment',
  isBenchmark: true,
  ...overrides,
});
export const snapshot = (rows: unknown[] = [sourceRow()]) => ({
  schemaVersion: 1,
  scope: 'authenticated_account_own_logbook',
  accountId: 'account',
  count: rows.length,
  observedAppCount: rows.length,
  response: { gyms: [], logbook: rows },
});
export const canonical = catalogClimbUuid({ id: 42 });
/** Every note code at zero, with the given counts. */
export const notesWith = (counts: Partial<MoonBoardLogbookImportNotes> = {}): MoonBoardLogbookImportNotes => ({
  ...(Object.fromEntries(MOONBOARD_LOGBOOK_IMPORT_NOTES.map((note) => [note, 0])) as MoonBoardLogbookImportNotes),
  ...counts,
});

/**
 * A throwaway schema on the local test database with the loose tables the
 * logbook writer touches: problem 42 is catalogued on layout 2 with statistics
 * at 40°. Without MOONBOARD_TEST_DATABASE_URL every `dbTest` is skipped.
 * `afterCreate` runs once the tables exist, inside the same hook: a file's
 * own top-level before hook may start before this one has finished.
 */
export function useLogbookDatabase(
  options: { afterCreate?: (sql: postgres.Sql, schema: string) => Promise<unknown> } = {},
) {
  const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
  const schema = `moonboard_writer_${randomUUID().replaceAll('-', '')}`;
  const sql = url
    ? postgres(url, { max: 4, connection: { search_path: schema, application_name: schema }, onnotice: () => {} })
    : undefined;
  before(async () => {
    if (!sql) {
      return;
    }
    await sql.unsafe(`CREATE SCHEMA "${schema}"`);
    await sql.unsafe(
      "CREATE TYPE tick_origin AS ENUM ('native','aurora_pull','kilter_pull','json_import','moonboard_import')",
    );
    for (const table of [boardseshTicks, boardClimbs, boardClimbStats]) {
      await createLooseTable(sql, table);
    }
    await sql.unsafe(`
      CREATE UNIQUE INDEX ON boardsesh_ticks(uuid);
      CREATE UNIQUE INDEX ON board_climb_stats(board_type,climb_uuid,angle);
      CREATE TABLE users(id text PRIMARY KEY,name text);
      CREATE TABLE user_profiles(user_id text,display_name text);
      CREATE TABLE board_climb_aliases(board_type text,alias_uuid text,canonical_uuid text,source text);
      CREATE TABLE moonboard_logbook_entries(user_id text,account_id text,entry_id text,tick_uuid text,
        PRIMARY KEY(user_id,account_id,entry_id));
      CREATE TABLE completion(done boolean);
    `);
    await createStrictTable(sql, boardClimbRatings);
    await options.afterCreate?.(sql, schema);
  });
  beforeEach(async () => {
    if (!sql) {
      return;
    }
    await sql.unsafe(
      'TRUNCATE boardsesh_ticks,board_climbs,board_climb_stats,board_climb_aliases,moonboard_logbook_entries,completion,users,user_profiles,board_climb_ratings CASCADE',
    );
    await sql`INSERT INTO users VALUES ('user','Synthetic Climber')`;
    await catalogue(42);
  });
  after(async () => {
    if (!sql) {
      return;
    }
    await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await sql.end();
  });

  /** Catalogue a problem as its own canonical climb on layout 2, with statistics at 40°. */
  async function catalogue(problemId: number) {
    const uuid = catalogClimbUuid({ id: problemId });
    await sql!`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${uuid},2)`;
    await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty,upstream_ascensionist_count)
      VALUES ('moonboard',${uuid},40,16,100)`;
    await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${uuid},${uuid})`;
  }

  /** A tick a climber (by default 'user') logged in Boardsesh on problem 42 at 40° on 2 January. */
  async function native(uuid = 'native', overrides: { status?: string; attempts?: number; userId?: string } = {}) {
    await sql!`INSERT INTO boardsesh_ticks(uuid,user_id,board_type,climb_uuid,angle,status,attempt_count,comment,difficulty,quality,climbed_at)
      VALUES (${uuid},${overrides.userId ?? 'user'},'moonboard',${canonical},40,${overrides.status ?? 'flash'},${overrides.attempts ?? 1},'my edits',22,5,'2026-01-02 18:00:00')`;
  }

  /**
   * Import as a gap-aware caller would: accept a partial import, record each
   * outcome `beforeCommit` was handed, and complete the job only when nothing
   * is left waiting for the catalogue. Completion is an open-to-complete
   * transition, as the worker's is: a job already complete is not completed again.
   */
  async function importRecording(rows: unknown[], options: MoonBoardLogbookImportOptions = {}, userId = 'user') {
    const outcomes: number[][] = [];
    const result = await applyMoonBoardLogbook(sql!, userId, 'account', snapshot(rows), {
      acceptsPartialImport: true,
      ...options,
      beforeCommit: async (tx, outcome) => {
        outcomes.push(outcome.unresolvedProblemIds);
        if (!outcome.unresolvedProblemIds.length) {
          await tx`INSERT INTO completion SELECT true WHERE NOT EXISTS (SELECT 1 FROM completion)`;
        }
      },
    });
    return { result, outcomes };
  }
  const tickRows = async () => [
    ...(await sql!`SELECT uuid,user_id,climb_uuid,status,attempt_count,difficulty,quality,origin,comment,updated_at FROM boardsesh_ticks ORDER BY uuid`),
  ];
  const receipts = async () => [
    ...(await sql!`SELECT user_id,entry_id,tick_uuid FROM moonboard_logbook_entries ORDER BY user_id,entry_id`),
  ];

  const ratings = async () => [
    ...(await sql!`SELECT board_type,climb_uuid,angle,user_id,rating,kilter_id,aurora_id,created_at::text AS created_at
      FROM board_climb_ratings ORDER BY user_id,climb_uuid,angle`),
  ];

  const dbTest = (name: string, fn: () => Promise<void>) => void test(name, { skip: !sql }, fn);
  return { sql, schema, dbTest, native, catalogue, importRecording, tickRows, receipts, ratings };
}
