import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import postgres from 'postgres';
import { boardClimbAliases } from '../../schema/boards/unified.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { applyGeneratedMigration, createStrictTable } from './fixture-tables.js';

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const MIGRATION = '_moonboard_dedup_alias_repair';

type ClimbFixture = {
  uuid: string;
  listed: boolean;
  /** Hold ids, STARTING unless given as [id, state]. Twins share these exactly. */
  holds: (number | [number, string])[];
  layoutId?: number;
  angle?: number;
  /** The cached column 0163 grouped on. Defaults to the hold ids; `null` for none. */
  holdFingerprint?: string | null;
  userId?: string;
  authored?: boolean;
  draft?: boolean;
  framesCount?: number;
  /** Self-alias by default; `null` for no alias row; a uuid for a redirect. */
  alias?: string | null;
};

// One scenario per prefix, each with its own hold ids.
const CLIMBS: ClimbFixture[] = [
  // Repaired: a self-aliased unlisted row with exactly one listed twin.
  { uuid: 'repair-unlisted', listed: false, holds: [1, 2] },
  { uuid: 'repair-listed', listed: true, holds: [1, 2] },
  // Repaired: no alias row on the source, or none on the twin.
  { uuid: 'missing-unlisted', listed: false, holds: [3, 4], alias: null },
  { uuid: 'missing-listed', listed: true, holds: [3, 4] },
  { uuid: 'bare-unlisted', listed: false, holds: [23, 24] },
  { uuid: 'bare-listed', listed: true, holds: [23, 24], alias: null },
  // Repaired: a climber's listed row with the same holds is not a twin.
  { uuid: 'mixed-unlisted', listed: false, holds: [17, 18] },
  { uuid: 'mixed-catalogue', listed: true, holds: [17, 18] },
  { uuid: 'mixed-climber', listed: true, holds: [17, 18], userId: 'climber' },
  // Repaired: 0163's canonical was later merged by 0193 onto a row at another angle.
  { uuid: 'via-unlisted', listed: false, holds: [41, 42] },
  { uuid: 'via-retired', listed: false, holds: [41, 42], alias: 'via-root' },
  { uuid: 'via-root', listed: true, holds: [41, 42], angle: 25, holdFingerprint: 'via-root' },
  // Untouched: no listed twin on the same layout with identical holds and states.
  { uuid: 'none-unlisted', listed: false, holds: [5, 6] },
  { uuid: 'none-other-layout', listed: true, holds: [5, 6], layoutId: 2 },
  { uuid: 'none-subset', listed: true, holds: [5], holdFingerprint: '5-6' },
  { uuid: 'states-unlisted', listed: false, holds: [21, 22] },
  { uuid: 'states-listed', listed: true, holds: [21, [22, 'FINISH']] },
  { uuid: 'lonely-unlisted', listed: false, holds: [25, 26], alias: null },
  // Untouched: two listed twins.
  { uuid: 'two-unlisted', listed: false, holds: [7, 8] },
  { uuid: 'two-listed-a', listed: true, holds: [7, 8] },
  { uuid: 'two-listed-b', listed: true, holds: [7, 8] },
  // Untouched: a real redirect, even though a listed twin exists.
  { uuid: 'redirect-target', listed: true, holds: [90] },
  { uuid: 'redirect-unlisted', listed: false, holds: [9, 10], alias: 'redirect-target' },
  { uuid: 'redirect-listed', listed: true, holds: [9, 10] },
  // Untouched: the only listed twin is not a live root.
  { uuid: 'chain-root', listed: true, holds: [91] },
  { uuid: 'chain-unlisted', listed: false, holds: [11, 12] },
  { uuid: 'chain-listed', listed: true, holds: [11, 12], alias: 'chain-root' },
  { uuid: 'draft-unlisted', listed: false, holds: [13, 14] },
  { uuid: 'draft-listed', listed: true, holds: [13, 14], draft: true },
  { uuid: 'frames-unlisted', listed: false, holds: [27, 28] },
  { uuid: 'frames-listed', listed: true, holds: [27, 28], framesCount: 2 },
  { uuid: 'authtwin-unlisted', listed: false, holds: [29, 30] },
  { uuid: 'authtwin-listed', listed: true, holds: [29, 30], authored: true },
  // Untouched: the source is not a catalogue row.
  { uuid: 'owned-unlisted', listed: false, holds: [15, 16], userId: 'climber' },
  { uuid: 'owned-listed', listed: true, holds: [15, 16] },
  { uuid: 'authored-unlisted', listed: false, holds: [31, 32], authored: true },
  { uuid: 'authored-listed', listed: true, holds: [31, 32] },
  { uuid: 'drafted-unlisted', listed: false, holds: [33, 34], draft: true },
  { uuid: 'drafted-listed', listed: true, holds: [33, 34] },
  // Untouched: outside any group 0163 could form (e.g. a withdrawn problem).
  { uuid: 'nogroup-unlisted', listed: false, holds: [35, 36], holdFingerprint: null },
  { uuid: 'nogroup-listed', listed: true, holds: [35, 36] },
  { uuid: 'angle-unlisted', listed: false, holds: [37, 38], angle: 25 },
  { uuid: 'angle-listed', listed: true, holds: [37, 38] },
  // Untouched: another alias points at the source, so a redirect would chain.
  { uuid: 'inbound-unlisted', listed: false, holds: [39, 40] },
  { uuid: 'inbound-listed', listed: true, holds: [39, 40] },
  // The race test redirects this source while the migration runs.
  { uuid: 'race-unlisted', listed: false, holds: [43, 44] },
  { uuid: 'race-listed', listed: true, holds: [43, 44] },
];
const REPAIRED = new Map([
  ['repair-unlisted', 'repair-listed'],
  ['missing-unlisted', 'missing-listed'],
  ['bare-unlisted', 'bare-listed'],
  ['mixed-unlisted', 'mixed-catalogue'],
  ['via-unlisted', 'via-root'],
  ['race-unlisted', 'race-listed'],
]);

function holdIds(climb: ClimbFixture): number[] {
  return climb.holds.map((hold) => (Array.isArray(hold) ? hold[0] : hold));
}

async function seed(sql: postgres.Sql): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE board_climbs (
      uuid text PRIMARY KEY, board_type text NOT NULL, layout_id integer NOT NULL, angle integer,
      hold_fingerprint text, user_id text, is_listed boolean,
      is_boardsesh_authored boolean NOT NULL DEFAULT false,
      is_draft boolean DEFAULT false, frames_count integer DEFAULT 1
    );
    CREATE TABLE board_climb_holds (
      board_type text NOT NULL, climb_uuid text NOT NULL, hold_id integer NOT NULL, hold_state text NOT NULL,
      PRIMARY KEY (board_type, climb_uuid, hold_id)
    );
  `);
  await createStrictTable(sql, boardClimbAliases);
  for (const climb of CLIMBS) {
    const holdFingerprint = climb.holdFingerprint === undefined ? holdIds(climb).join('-') : climb.holdFingerprint;
    await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, angle, hold_fingerprint, user_id, is_listed,
              is_boardsesh_authored, is_draft, frames_count)
      VALUES (${climb.uuid}, 'moonboard', ${climb.layoutId ?? 1}, ${climb.angle ?? 40}, ${holdFingerprint},
              ${climb.userId ?? null}, ${climb.listed}, ${climb.authored ?? false}, ${climb.draft ?? false},
              ${climb.framesCount ?? 1})`;
    for (const hold of climb.holds) {
      const [holdId, state] = Array.isArray(hold) ? hold : [hold, 'STARTING'];
      await sql`INSERT INTO board_climb_holds VALUES ('moonboard', ${climb.uuid}, ${holdId}, ${state})`;
    }
  }
  const alias = (aliasUuid: string, canonicalUuid: string) =>
    sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source, last_seen_at)
      VALUES ('moonboard', ${aliasUuid}, ${canonicalUuid}, 'moonboard-catalog-import', '2024-01-01')`;
  for (const climb of CLIMBS) {
    if (climb.alias !== null) {
      await alias(climb.uuid, climb.alias ?? climb.uuid);
    }
  }
  // An id-based alias (not itself a climb row) already resolving through the source.
  await alias('inbound-legacy', 'inbound-unlisted');
}

type AliasRow = { alias_uuid: string; canonical_uuid: string; source: string; last_seen_at: Date };

async function aliases(sql: postgres.Sql): Promise<Map<string, AliasRow>> {
  const rows = await sql<AliasRow[]>`
    SELECT alias_uuid, canonical_uuid, source, last_seen_at FROM board_climb_aliases ORDER BY alias_uuid`;
  return new Map(rows.map((row) => [row.alias_uuid, row]));
}

async function withSchema(run: (sql: postgres.Sql, schema: string) => Promise<void>): Promise<void> {
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  const schema = `moonboard_alias_repair_${randomUUID().replaceAll('-', '')}`;
  try {
    await sql.unsafe(`CREATE SCHEMA "${schema}"`);
    await sql.unsafe(`SET search_path TO "${schema}"`);
    await seed(sql);
    await run(sql, schema);
  } finally {
    await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await sql.end();
  }
}

void test(
  'the dedup alias repair redirects only unambiguous 0163 losers and is a no-op on re-run',
  { skip: !url },
  () =>
    withSchema(async (sql, schema) => {
      const before = await aliases(sql);
      const climbsBefore = await sql`SELECT * FROM board_climbs ORDER BY uuid`;

      await applyGeneratedMigration(sql, schema, MIGRATION);
      const after = await aliases(sql);

      for (const [aliasUuid, canonicalUuid] of REPAIRED) {
        assert.equal(after.get(aliasUuid)?.canonical_uuid, canonicalUuid, `${aliasUuid} redirects to its twin`);
        assert.equal(after.get(aliasUuid)?.source, 'moonboard-dedup-repair');
      }
      // Every other alias row is exactly what it was, real redirects included.
      for (const [aliasUuid, row] of before) {
        if (!REPAIRED.has(aliasUuid)) {
          assert.deepEqual(after.get(aliasUuid), row, `${aliasUuid} is untouched`);
        }
      }
      assert.equal(after.has('lonely-unlisted'), false, 'no alias is invented without a twin');
      assert.equal(after.size, before.size + 1, 'only the missing alias row is added; nothing is deleted');
      assert.deepEqual(await sql`SELECT * FROM board_climbs ORDER BY uuid`, climbsBefore, 'climb rows never change');

      // Applying it again selects nothing: the repaired rows no longer self-alias.
      await applyGeneratedMigration(sql, schema, MIGRATION);
      assert.deepEqual(await aliases(sql), after);
    }),
);

const IMPORT_LOCK_KEY = 5357339231546257275n; // MOONBOARD_CATALOG_IMPORT_LOCK_KEY

/**
 * Holds the race source's alias row in a second session, applies `change`
 * there, starts the repair, and commits only once the repair is blocked on
 * this session, so the change lands while the repair is mid-flight.
 */
async function repairDuringChange(
  sql: postgres.Sql,
  schema: string,
  change: (tx: postgres.TransactionSql) => Promise<unknown>,
): Promise<void> {
  const blocker = postgres(url!, { max: 1, onnotice: () => {}, connection: { search_path: schema } });
  try {
    const [{ pid: migrationPid }] = await sql<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    let migration: Promise<void> | undefined;
    await blocker.begin(async (tx) => {
      // Uncommitted: the repair's first snapshot still sees the old state and selects the row.
      await tx`SELECT 1 FROM board_climb_aliases
          WHERE board_type = 'moonboard' AND alias_uuid = 'race-unlisted' FOR UPDATE`;
      await change(tx);
      migration = applyGeneratedMigration(sql, schema, MIGRATION);
      migration.catch(() => {});
      for (let attempt = 0; attempt < 200; attempt++) {
        // Only a wait on THIS session counts; another test's lock wait must not.
        const [{ waiting }] = await tx<{ waiting: boolean }[]>`
            SELECT pg_backend_pid() = ANY(pg_blocking_pids(${migrationPid}::int)) AS waiting`;
        if (waiting) {
          return;
        }
        await sleep(50);
      }
      throw new Error('the repair never waited on the blocking session');
    });
    await migration;
  } finally {
    await blocker.end();
  }
}

const RACES: { name: string; change: (tx: postgres.TransactionSql) => Promise<unknown> }[] = [
  {
    name: 'a redirect of the source',
    change: (tx) => tx`UPDATE board_climb_aliases SET canonical_uuid = 'redirect-target'
        WHERE board_type = 'moonboard' AND alias_uuid = 'race-unlisted'`,
  },
  {
    name: 'withdrawing the twin',
    change: (tx) => tx`UPDATE board_climbs SET is_listed = false WHERE uuid = 'race-listed'`,
  },
  {
    name: 'redirecting the twin',
    change: (tx) => tx`UPDATE board_climb_aliases SET canonical_uuid = 'redirect-target'
        WHERE board_type = 'moonboard' AND alias_uuid = 'race-listed'`,
  },
  {
    name: 'a new alias pointing at the source',
    change: (tx) => tx`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
        VALUES ('moonboard', 'race-inbound', 'race-unlisted', 'moonboard-catalog-import')`,
  },
];

for (const { name, change } of RACES) {
  void test(`${name} committed while the repair waits leaves the source alone`, { skip: !url }, () =>
    withSchema(async (sql, schema) => {
      const before = await aliases(sql);
      await repairDuringChange(sql, schema, change);
      const after = await aliases(sql);
      const expected = name === 'a redirect of the source' ? 'redirect-target' : 'race-unlisted';
      assert.equal(after.get('race-unlisted')?.canonical_uuid, expected, 'no redirect to a stale twin');
      assert.equal(after.get('race-unlisted')?.source, before.get('race-unlisted')?.source);
      assert.equal(after.get('repair-unlisted')?.canonical_uuid, 'repair-listed', 'the rest of the repair still lands');
    }),
  );
}

void test('the repair refuses to run while the catalogue import holds its run lock', { skip: !url }, () =>
  withSchema(async (sql, schema) => {
    const importer = postgres(url!, { max: 1, onnotice: () => {} });
    try {
      await importer`SELECT pg_advisory_lock(${IMPORT_LOCK_KEY.toString()}::bigint)`;
      const before = await aliases(sql);
      await assert.rejects(applyGeneratedMigration(sql, schema, MIGRATION), { code: '55P03' });
      assert.deepEqual(await aliases(sql), before, 'nothing is written');
    } finally {
      await importer.end();
    }
  }),
);
