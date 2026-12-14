import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
  holds: number[];
  layoutId?: number;
  userId?: string;
  draft?: boolean;
  /** Self-alias by default; `null` for no alias row; a uuid for a redirect. */
  alias?: string | null;
};

// One scenario per prefix. Holds are what makes two rows twins, so each
// scenario uses its own hold ids.
const CLIMBS: ClimbFixture[] = [
  // Repaired: a self-aliased unlisted row with exactly one listed twin.
  { uuid: 'repair-unlisted', listed: false, holds: [1, 2] },
  { uuid: 'repair-listed', listed: true, holds: [1, 2] },
  // Repaired: an unlisted row with no alias row at all.
  { uuid: 'missing-unlisted', listed: false, holds: [3, 4], alias: null },
  { uuid: 'missing-listed', listed: true, holds: [3, 4] },
  // Untouched: no listed twin on the same layout.
  { uuid: 'none-unlisted', listed: false, holds: [5, 6] },
  { uuid: 'none-other-layout', listed: true, holds: [5, 6], layoutId: 2 },
  { uuid: 'none-subset', listed: true, holds: [5] },
  // Untouched: two listed twins.
  { uuid: 'two-unlisted', listed: false, holds: [7, 8] },
  { uuid: 'two-listed-a', listed: true, holds: [7, 8] },
  { uuid: 'two-listed-b', listed: true, holds: [7, 8] },
  // Untouched: a real redirect, even though a listed twin exists.
  { uuid: 'redirect-target', listed: true, holds: [90] },
  { uuid: 'redirect-unlisted', listed: false, holds: [9, 10], alias: 'redirect-target' },
  { uuid: 'redirect-listed', listed: true, holds: [9, 10] },
  // Untouched: the only listed twin is itself redirected, or a draft.
  { uuid: 'chain-root', listed: true, holds: [91] },
  { uuid: 'chain-unlisted', listed: false, holds: [11, 12] },
  { uuid: 'chain-listed', listed: true, holds: [11, 12], alias: 'chain-root' },
  { uuid: 'draft-unlisted', listed: false, holds: [13, 14] },
  { uuid: 'draft-listed', listed: true, holds: [13, 14], draft: true },
  // Untouched: a climber's own row is never a source.
  { uuid: 'owned-unlisted', listed: false, holds: [15, 16], userId: 'climber' },
  { uuid: 'owned-listed', listed: true, holds: [15, 16] },
  // Repaired: a climber's listed row with the same holds is not a twin.
  { uuid: 'mixed-unlisted', listed: false, holds: [17, 18] },
  { uuid: 'mixed-catalogue', listed: true, holds: [17, 18] },
  { uuid: 'mixed-climber', listed: true, holds: [17, 18], userId: 'climber' },
];

async function seed(sql: postgres.Sql): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE board_climbs (
      uuid text PRIMARY KEY,
      board_type text NOT NULL,
      layout_id integer,
      user_id text,
      is_listed boolean,
      is_draft boolean DEFAULT false,
      frames_count integer DEFAULT 1
    );
    CREATE TABLE board_climb_holds (
      board_type text NOT NULL,
      climb_uuid text NOT NULL,
      hold_id integer NOT NULL,
      hold_state text NOT NULL
    );
  `);
  await createStrictTable(sql, boardClimbAliases);
  for (const climb of CLIMBS) {
    await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, user_id, is_listed, is_draft)
      VALUES (${climb.uuid}, 'moonboard', ${climb.layoutId ?? 1}, ${climb.userId ?? null}, ${climb.listed},
              ${climb.draft ?? false})`;
    for (const holdId of climb.holds) {
      await sql`INSERT INTO board_climb_holds VALUES ('moonboard', ${climb.uuid}, ${holdId}, 'STARTING')`;
    }
  }
  for (const climb of CLIMBS) {
    if (climb.alias === null) {
      continue;
    }
    await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source, last_seen_at)
      VALUES ('moonboard', ${climb.uuid}, ${climb.alias ?? climb.uuid}, 'moonboard-catalog-import', '2024-01-01')`;
  }
}

type AliasRow = { alias_uuid: string; canonical_uuid: string; source: string; last_seen_at: Date };

async function aliases(sql: postgres.Sql): Promise<Map<string, AliasRow>> {
  const rows = await sql<AliasRow[]>`
    SELECT alias_uuid, canonical_uuid, source, last_seen_at FROM board_climb_aliases ORDER BY alias_uuid`;
  return new Map(rows.map((row) => [row.alias_uuid, row]));
}

void test(
  'the dedup alias repair redirects only unambiguous self-aliased rows and is a no-op on re-run',
  { skip: !url },
  async () => {
    const sql = postgres(url!, { max: 1, onnotice: () => {} });
    const schema = `moonboard_alias_repair_${randomUUID().replaceAll('-', '')}`;
    try {
      await sql.unsafe(`CREATE SCHEMA "${schema}"`);
      await sql.unsafe(`SET search_path TO "${schema}"`);
      await seed(sql);
      const before = await aliases(sql);
      const climbsBefore = await sql`SELECT * FROM board_climbs ORDER BY uuid`;

      await applyGeneratedMigration(sql, schema, MIGRATION);
      const after = await aliases(sql);

      const repaired = new Map([
        ['repair-unlisted', 'repair-listed'],
        ['missing-unlisted', 'missing-listed'],
        ['mixed-unlisted', 'mixed-catalogue'],
      ]);
      for (const [aliasUuid, canonicalUuid] of repaired) {
        assert.equal(after.get(aliasUuid)?.canonical_uuid, canonicalUuid, `${aliasUuid} redirects to its twin`);
        assert.equal(after.get(aliasUuid)?.source, 'moonboard-dedup-repair');
      }
      // Every other alias row is byte-for-byte what it was, real redirects included.
      for (const [aliasUuid, row] of before) {
        if (!repaired.has(aliasUuid)) {
          assert.deepEqual(after.get(aliasUuid), row, `${aliasUuid} is untouched`);
        }
      }
      assert.equal(after.size, before.size + 1, 'only the missing alias row is added; nothing is deleted');
      assert.deepEqual(await sql`SELECT * FROM board_climbs ORDER BY uuid`, climbsBefore, 'climb rows never change');

      // A second run selects nothing: the repaired rows no longer self-alias.
      await applyGeneratedMigration(sql, schema, MIGRATION);
      assert.deepEqual(await aliases(sql), after);
    } finally {
      await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await sql.end();
    }
  },
);
