import { describe, it, expect } from 'vitest';

import {
  runMigrations,
  MIGRATIONS,
  LATEST_SCHEMA_VERSION,
  ARTIFACT_SCHEMA_VERSION,
  artifactSchemaVersion,
} from '../migrations';
import { DEVICE_ONLY_TABLES, SCHEMA_STATEMENTS } from '../schema';
import { TABLE_CONFIGS } from '../../sync/table-config';
import { createTestDatabase, listTables, primaryKeyColumns, tableColumns } from '../../testing/sqlite-test-db';

// The set of tables migration 1 must create (the sync manifest's per-table list
// plus the bookkeeping tables). pending_mutations comes from MUTATION_QUEUE_SCHEMA,
// which SCHEMA_STATEMENTS includes.
const EXPECTED_TABLES = [
  'board_climb_stats',
  'board_climbs',
  'boardsesh_ticks',
  'pending_mutations',
  'playlist_climbs',
  'playlist_follows',
  'playlists',
  'setter_follows',
  'sync_meta',
  'user_favorites',
  'user_follows',
];

// Local PK per the sync-table manifest. Single-column PKs are declared inline so
// pragma_table_info reports them with pk position 1.
const EXPECTED_PRIMARY_KEYS: Record<string, string[]> = {
  boardsesh_ticks: ['uuid'],
  playlists: ['uuid'],
  playlist_climbs: ['playlist_uuid', 'climb_uuid'],
  user_favorites: ['board_name', 'climb_uuid', 'angle'],
  user_follows: ['following_id'],
  setter_follows: ['setter_username'],
  playlist_follows: ['playlist_uuid'],
  board_climbs: ['uuid'],
  board_climb_stats: ['board_type', 'climb_uuid', 'angle'],
  sync_meta: ['key'],
};

// Columns added by an `ALTER TABLE … ADD COLUMN` migration, keyed by the version
// that adds them. Those statements are the one kind SQLite cannot express
// idempotently (there is no ADD COLUMN IF NOT EXISTS), so a test that stamps the
// version back to N and re-runs the chain must take the later columns off first
// or the replayed ALTER errors with "duplicate column name". CREATE TABLE /
// CREATE INDEX migrations all carry IF NOT EXISTS and need no undo.
const ALTER_ADDED_COLUMNS: { version: number; table: string; column: string }[] = [
  { version: 2, table: 'board_climbs', column: 'characteristics' },
  { version: 5, table: 'board_climbs', column: 'is_hidden' },
  { version: 7, table: 'board_climbs', column: 'missing_hold_count' },
  { version: 11, table: 'boardsesh_ticks', column: 'climb_revision' },
  { version: 11, table: 'board_climbs', column: 'revision_number' },
  { version: 11, table: 'board_climbs', column: 'holds_revision_number' },
  { version: 12, table: 'board_climbs', column: 'retired_by_reset' },
  { version: 16, table: 'board_climbs', column: 'controller_route_uuid' },
  { version: 16, table: 'board_climbs', column: 'is_boardsesh_authored' },
];

async function rollBackAlterColumnsAbove(
  database: ReturnType<typeof createTestDatabase>,
  version: number,
): Promise<void> {
  for (const added of ALTER_ADDED_COLUMNS) {
    if (added.version <= version) {
      continue;
    }
    await database.execAsync(`ALTER TABLE ${added.table} DROP COLUMN ${added.column}`);
  }
}

async function createDatabaseAtVersion(version: number): Promise<ReturnType<typeof createTestDatabase>> {
  const db = createTestDatabase();
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)',
  );

  for (const migration of MIGRATIONS.filter((candidate) => candidate.version <= version)) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      for (const statement of migration.statements) {
        await transaction.execAsync(statement);
      }
      await migration.run?.(transaction);
      await transaction.runAsync('INSERT OR REPLACE INTO schema_version (id, version) VALUES (1, ?)', [
        migration.version,
      ]);
    });
  }

  return db;
}

describe('runMigrations', () => {
  it('adds indexed outbox dependencies without changing older queued writes or artifact compatibility', async () => {
    const database = createTestDatabase();
    try {
      for (const migration of MIGRATIONS.filter((entry) => entry.version <= 13)) {
        for (const statement of migration.statements) {
          await database.execAsync(statement);
        }
      }
      await database.execAsync(`CREATE TABLE schema_version (id INTEGER PRIMARY KEY, version INTEGER NOT NULL);
        INSERT INTO schema_version VALUES (1, 13);
        INSERT INTO pending_mutations (table_name, operation, payload, idempotency_key)
        VALUES ('boardsesh_ticks', 'create', '{"climbUuid":"existing"}', 'queued-before-update');`);
      await runMigrations(database);
      expect(
        await database.getFirstAsync(
          'SELECT idempotency_key, payload, entity_key, depends_on_key FROM pending_mutations',
        ),
      ).toEqual({
        idempotency_key: 'queued-before-update',
        payload: '{"climbUuid":"existing"}',
        entity_key: null,
        depends_on_key: null,
      });
      const indexes = await database.getAllAsync<{ name: string }>('PRAGMA index_list(pending_mutations)');
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining(['idx_pending_mutations_entity', 'idx_pending_mutations_dependency']),
      );
      expect(artifactSchemaVersion(MIGRATIONS.filter(({ version }) => version <= 15))).toBe(12);
      expect(LATEST_SCHEMA_VERSION).toBeGreaterThan(13);
      await runMigrations(database);
      expect(await database.getFirstAsync('SELECT COUNT(*) AS count FROM pending_mutations')).toEqual({ count: 1 });
    } finally {
      database.close();
    }
  });

  it.each([0, 4])('matches every sync column and primary key after upgrading schema v%i', async (version) => {
    const database = createTestDatabase();
    try {
      if (version > 0) {
        for (const migration of MIGRATIONS.filter((entry) => entry.version <= version)) {
          for (const statement of migration.statements) {
            await database.execAsync(statement);
          }
        }
        await database.execAsync(`CREATE TABLE schema_version (id INTEGER PRIMARY KEY, version INTEGER NOT NULL);
          INSERT INTO schema_version VALUES (1, ${version});
          INSERT INTO board_climbs (uuid, board_type, layout_id) VALUES ('keep', 'tension', 10);`);
      }
      await runMigrations(database);
      for (const [tableName, config] of Object.entries(TABLE_CONFIGS)) {
        // `is_own_write` is the phone's own note and never pulled (sync/favorite-rows.ts).
        const synced = (await tableColumns(database, tableName)).filter((name) => name !== 'is_own_write');
        expect(new Set(synced), tableName).toEqual(new Set(config.localColumns));
        expect(await primaryKeyColumns(database, tableName), tableName).toEqual(config.primaryKeyColumns);
      }
      if (version > 0) {
        expect(
          await database.getFirstAsync("SELECT uuid, is_hidden FROM board_climbs WHERE uuid = 'keep'"),
        ).toMatchObject({ uuid: 'keep', is_hidden: null });
      }
    } finally {
      database.close();
    }
  });

  it('creates every expected table on a fresh database', async () => {
    const db = createTestDatabase();

    await runMigrations(db);

    const tables = await listTables(db);
    for (const table of EXPECTED_TABLES) {
      expect(tables).toContain(table);
    }
  });

  it('creates each table with the manifest primary key columns', async () => {
    const db = createTestDatabase();

    await runMigrations(db);

    for (const [table, expectedPk] of Object.entries(EXPECTED_PRIMARY_KEYS)) {
      const actualPk = await primaryKeyColumns(db, table);
      expect(actualPk, `primary key of ${table}`).toEqual(expectedPk);
    }
  });

  it('records the latest schema version after running', async () => {
    const db = createTestDatabase();

    await runMigrations(db);

    const row = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1');
    expect(row?.version).toBe(LATEST_SCHEMA_VERSION);
  });

  it('starts from version 0 when schema_version is empty', async () => {
    const db = createTestDatabase();

    // Pre-create the version table with no row; getCurrentVersion must treat the
    // missing row as version 0 and apply every migration.
    await db.execAsync(
      'CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)',
    );

    await runMigrations(db);

    const tables = await listTables(db);
    expect(tables).toContain('boardsesh_ticks');
    const row = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1');
    expect(row?.version).toBe(LATEST_SCHEMA_VERSION);
  });

  it('is idempotent: a second run is a no-op and does not error', async () => {
    const db = createTestDatabase();

    await runMigrations(db);
    // Seed a row so we can prove the second run does not wipe / re-create data.
    await db.runAsync(
      "INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, angle, status) VALUES ('keep-me', 'kilter', 'climb-1', 40, 'sent')",
    );

    await expect(runMigrations(db)).resolves.toEqual({
      status: 'compatible',
      storedVersion: LATEST_SCHEMA_VERSION,
      supportedVersion: LATEST_SCHEMA_VERSION,
    });

    const survivor = await db.getFirstAsync<{ uuid: string }>(
      "SELECT uuid FROM boardsesh_ticks WHERE uuid = 'keep-me'",
    );
    expect(survivor?.uuid).toBe('keep-me');
    const row = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1');
    expect(row?.version).toBe(LATEST_SCHEMA_VERSION);
  });

  it('does not re-apply a migration whose version is already stored', async () => {
    const db = createTestDatabase();

    await runMigrations(db);
    await db.runAsync('UPDATE schema_version SET version = ? WHERE id = 1', [LATEST_SCHEMA_VERSION]);

    // Drop a table and run again: the stored version covers migration 1, so it must not come back.
    await db.execAsync('DROP TABLE playlist_follows');
    await runMigrations(db);

    expect(await listTables(db)).not.toContain('playlist_follows');
  });

  it('v3 adds the per-board recency index on ticks, on fresh and on v2-stamped databases', async () => {
    const indexQuery = "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_ticks_board_climbed_at'";

    // Fresh install: the full migration chain lands the index.
    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    const freshIndex = await freshDb.getFirstAsync<{ name: string }>(indexQuery);
    expect(freshIndex?.name).toBe('idx_ticks_board_climbed_at');

    // Existing install stamped at v2 (index dropped to simulate the pre-v3
    // state): only the pending v3 migration applies and creates it.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await upgradedDb.execAsync('DROP INDEX idx_ticks_board_climbed_at');
    await rollBackAlterColumnsAbove(upgradedDb, 2);
    await upgradedDb.runAsync('UPDATE schema_version SET version = 2 WHERE id = 1');
    await runMigrations(upgradedDb);
    const upgradedIndex = await upgradedDb.getFirstAsync<{ name: string }>(indexQuery);
    expect(upgradedIndex?.name).toBe('idx_ticks_board_climbed_at');
  });

  it('v4 creates board_climb_grades with its manifest PK + columns, on fresh and on v3-stamped databases', async () => {
    const pkQuery = async (database: ReturnType<typeof createTestDatabase>) =>
      primaryKeyColumns(database, 'board_climb_grades');

    // Fresh install: the full migration chain lands the grade table.
    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    expect(await listTables(freshDb)).toContain('board_climb_grades');
    expect(await pkQuery(freshDb)).toEqual(['board_type', 'climb_uuid', 'angle']);
    const columns = await tableColumns(freshDb, 'board_climb_grades');
    for (const column of [
      'board_type',
      'climb_uuid',
      'angle',
      'local_grade',
      'universal_grade',
      'grade_low',
      'grade_high',
      'confidence',
      'ascensionist_count',
      'computed_at',
      'sync_seq',
    ]) {
      expect(columns, `board_climb_grades.${column}`).toContain(column);
    }

    // Existing install stamped at v3 (grade table dropped to simulate the pre-v4
    // state): only the pending v4 migration applies and re-creates it.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await upgradedDb.execAsync('DROP TABLE board_climb_grades');
    await rollBackAlterColumnsAbove(upgradedDb, 3);
    await upgradedDb.runAsync('UPDATE schema_version SET version = 3 WHERE id = 1');
    await runMigrations(upgradedDb);
    expect(await listTables(upgradedDb)).toContain('board_climb_grades');
    expect(await pkQuery(upgradedDb)).toEqual(['board_type', 'climb_uuid', 'angle']);
  });

  it('v7 adds board_climbs.missing_hold_count, on fresh and on v6-stamped databases', async () => {
    // The column the offline Intact / Lost-holds filter reads (#5448). It is
    // nullable on purpose: every catalogue-board climb carries NULL and the
    // reader COALESCEs that to "intact".
    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    expect(await tableColumns(freshDb, 'board_climbs')).toContain('missing_hold_count');

    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await rollBackAlterColumnsAbove(upgradedDb, 6);
    await upgradedDb.execAsync('DROP TABLE IF EXISTS spray_walls');
    expect(await tableColumns(upgradedDb, 'board_climbs')).not.toContain('missing_hold_count');
    await upgradedDb.runAsync('UPDATE schema_version SET version = 6 WHERE id = 1');
    await runMigrations(upgradedDb);
    expect(await tableColumns(upgradedDb, 'board_climbs')).toContain('missing_hold_count');
  });

  it('v8 creates spray_walls with its manifest PK + columns, on fresh and on v7-stamped databases', async () => {
    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    expect(await listTables(freshDb)).toContain('spray_walls');
    // `layout_id` is the key every other part of the mirror knows a wall by —
    // and the single-segment record_id migration 0228's tombstone trigger emits.
    expect(await primaryKeyColumns(freshDb, 'spray_walls')).toEqual(['layout_id']);
    const columns = await tableColumns(freshDb, 'spray_walls');
    for (const column of [
      'layout_id',
      'board_uuid',
      'name',
      'reference_width',
      'reference_height',
      'current_version_number',
      'photo_key',
      'holds',
      'homography',
      'updated_at',
      'sync_seq',
    ]) {
      expect(columns, `spray_walls.${column}`).toContain(column);
    }
    // The presigned photo URL is transient: it rides the payload and is never a
    // column. A column here would persist a signature that is dead in 15 minutes.
    expect(columns).not.toContain('photo_url');

    // Existing install stamped at v7: only the pending v8 migration applies.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await upgradedDb.execAsync('DROP TABLE spray_walls');
    await rollBackAlterColumnsAbove(upgradedDb, 7);
    await upgradedDb.runAsync('UPDATE schema_version SET version = 7 WHERE id = 1');
    await runMigrations(upgradedDb);
    expect(await listTables(upgradedDb)).toContain('spray_walls');
    expect(await primaryKeyColumns(upgradedDb, 'spray_walls')).toEqual(['layout_id']);
  });

  it('v10 creates the device-derived holds index tables and the sync_seq index, on fresh and v9-stamped databases', async () => {
    const assertHoldsSchema = async (database: ReturnType<typeof createTestDatabase>) => {
      const tables = await listTables(database);
      for (const table of ['holds_index_climbs', 'board_climb_hold_sets', 'board_climb_hold_postings']) {
        expect(tables).toContain(table);
      }
      expect(await primaryKeyColumns(database, 'holds_index_climbs')).toEqual(['id']);
      expect(await primaryKeyColumns(database, 'board_climb_hold_sets')).toEqual(['climb_id']);
      expect(await primaryKeyColumns(database, 'board_climb_hold_postings')).toEqual([
        'board_type',
        'layout_id',
        'hold_id',
      ]);
      const postings = await database.getFirstAsync<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'board_climb_hold_postings'",
      );
      expect(postings?.sql).toMatch(/WITHOUT ROWID/);
      const index = await database.getFirstAsync<{ tbl_name: string }>(
        "SELECT tbl_name FROM sqlite_master WHERE type = 'index' AND name = 'idx_climbs_sync_seq'",
      );
      expect(index).toEqual({ tbl_name: 'board_climbs' });
    };

    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    await assertHoldsSchema(freshDb);

    // Existing install stamped at v9: only the pending v10 migration applies,
    // and the catalog rows already on disk are untouched.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await upgradedDb.execAsync(
      'DROP INDEX idx_climbs_sync_seq; DROP TABLE holds_index_climbs; DROP TABLE board_climb_hold_sets; DROP TABLE board_climb_hold_postings;',
    );
    await upgradedDb.runAsync(
      "INSERT INTO board_climbs (uuid, board_type, layout_id, frames, sync_seq) VALUES ('kept', 'kilter', 1, 'p1r12', 3)",
    );
    await rollBackAlterColumnsAbove(upgradedDb, 9);
    await upgradedDb.runAsync('UPDATE schema_version SET version = 9 WHERE id = 1');
    await runMigrations(upgradedDb);
    await assertHoldsSchema(upgradedDb);
    expect(await upgradedDb.getFirstAsync("SELECT uuid FROM board_climbs WHERE uuid = 'kept'")).toEqual({
      uuid: 'kept',
    });
    expect(
      (await upgradedDb.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1'))?.version,
    ).toBe(LATEST_SCHEMA_VERSION);
  });

  it('v11 adds the climb revision columns as nullable, and leaves rows already on disk NULL', async () => {
    // Existing install stamped at v10, with a climb and a tick pulled before the
    // columns existed. Neither row has been told its revision, so both read NULL
    // (unknown), never the server's default of 1.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await rollBackAlterColumnsAbove(upgradedDb, 10);
    await upgradedDb.runAsync(
      "INSERT INTO board_climbs (uuid, board_type, layout_id, frames, sync_seq) VALUES ('kept', 'kilter', 1, 'p1r12', 3)",
    );
    await upgradedDb.runAsync(
      `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, climbed_at, created_at, updated_at)
       VALUES ('tick-1', 'user-1', 'kilter', 'kept', 40, 'send', 1, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`,
    );
    await upgradedDb.runAsync('UPDATE schema_version SET version = 10 WHERE id = 1');
    await runMigrations(upgradedDb);

    expect(
      await upgradedDb.getFirstAsync(
        "SELECT revision_number, holds_revision_number FROM board_climbs WHERE uuid = 'kept'",
      ),
    ).toEqual({ revision_number: null, holds_revision_number: null });
    expect(await upgradedDb.getFirstAsync("SELECT climb_revision FROM boardsesh_ticks WHERE uuid = 'tick-1'")).toEqual({
      climb_revision: null,
    });
    expect(
      (await upgradedDb.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1'))?.version,
    ).toBe(LATEST_SCHEMA_VERSION);
  });

  it('v12 adds board_climbs.retired_by_reset as nullable, and leaves rows already on disk NULL (#6024)', async () => {
    // NULL reads as not retired in the local search, so a climb pulled before
    // this column existed stays in a wall's default list until a full reset
    // re-delivers it.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await rollBackAlterColumnsAbove(upgradedDb, 11);
    expect(await tableColumns(upgradedDb, 'board_climbs')).not.toContain('retired_by_reset');
    await upgradedDb.runAsync(
      "INSERT INTO board_climbs (uuid, board_type, layout_id, frames, sync_seq) VALUES ('kept', 'spray', 7, 'p1r12', 3)",
    );
    await upgradedDb.runAsync('UPDATE schema_version SET version = 11 WHERE id = 1');
    await runMigrations(upgradedDb);

    expect(await upgradedDb.getFirstAsync("SELECT retired_by_reset FROM board_climbs WHERE uuid = 'kept'")).toEqual({
      retired_by_reset: null,
    });
    expect(
      (await upgradedDb.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1'))?.version,
    ).toBe(LATEST_SCHEMA_VERSION);
  });

  it('v13 adds the ascents ranking index on stats, on fresh and on v12-stamped databases', async () => {
    type IndexRow = { tbl_name: string; sql: string };
    const rankingIndex = (database: ReturnType<typeof createTestDatabase>) =>
      database.getFirstAsync<IndexRow>(
        "SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_stats_ascents'",
      );
    const assertRankingIndex = async (database: ReturnType<typeof createTestDatabase>) => {
      const index = await rankingIndex(database);
      expect(index?.tbl_name).toBe('board_climb_stats');
      // The column order, both DESC keys and the predicate are the contract: the
      // climb list's ranked walk names this index, reads it front to back, and
      // has to repeat the predicate word for word to be allowed to.
      expect(index?.sql).toContain(
        '(board_type, angle, ascensionist_count DESC, climb_uuid DESC) WHERE ascensionist_count > 0',
      );
    };

    const freshDb = createTestDatabase();
    await runMigrations(freshDb);
    await assertRankingIndex(freshDb);

    // Existing install stamped at v12 with a download already on disk: the
    // migration indexes the rows that are there, and touches none of them.
    const upgradedDb = createTestDatabase();
    await runMigrations(upgradedDb);
    await upgradedDb.execAsync('DROP INDEX idx_stats_ascents;');
    await upgradedDb.execAsync(`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, ascensionist_count) VALUES
        ('kilter', 'b', 40, 7), ('kilter', 'a', 40, 7), ('kilter', 'c', 40, 90), ('kilter', 'd', 40, NULL),
        ('kilter', 'f', 40, 0), ('kilter', 'c', 45, 1), ('tension', 'e', 40, 500);
    `);
    await rollBackAlterColumnsAbove(upgradedDb, 12);
    await upgradedDb.runAsync('UPDATE schema_version SET version = 12 WHERE id = 1');
    expect(await rankingIndex(upgradedDb)).toBeNull();
    await runMigrations(upgradedDb);

    await assertRankingIndex(upgradedDb);
    expect(
      await upgradedDb.getAllAsync(
        `SELECT climb_uuid, ascensionist_count FROM board_climb_stats INDEXED BY idx_stats_ascents
         WHERE board_type = 'kilter' AND angle = 40 AND ascensionist_count > 0
         ORDER BY ascensionist_count DESC, climb_uuid DESC`,
      ),
    ).toEqual([
      { climb_uuid: 'c', ascensionist_count: 90 },
      { climb_uuid: 'b', ascensionist_count: 7 },
      { climb_uuid: 'a', ascensionist_count: 7 },
    ]);
    expect(await upgradedDb.getFirstAsync('SELECT COUNT(*) AS total FROM board_climb_stats')).toEqual({ total: 7 });
    expect(
      (await upgradedDb.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1'))?.version,
    ).toBe(LATEST_SCHEMA_VERSION);
  });

  it('keeps the device-only holds index tables out of SCHEMA_STATEMENTS', () => {
    for (const table of DEVICE_ONLY_TABLES) {
      expect(SCHEMA_STATEMENTS.some((statement) => statement.includes(table))).toBe(false);
    }
  });

  it('holds every column the sync config will write, for every syncable table', async () => {
    // The manifest's whole point: `upsertDocuments` builds
    // `INSERT INTO <table> (<localColumns ∩ document keys>)`, so a localColumns
    // entry with no column behind it is a runtime "no such column" on the device
    // and not a type error anywhere.
    const db = createTestDatabase();
    await runMigrations(db);
    for (const [tableName, config] of Object.entries(TABLE_CONFIGS)) {
      const columns = await tableColumns(db, tableName);
      for (const column of config.localColumns) {
        expect(columns, `${tableName}.${column}`).toContain(column);
      }
      for (const column of config.transientColumns ?? []) {
        expect(columns, `${tableName}.${column} must NOT be stored`).not.toContain(column);
      }
    }
  });

  it('creates nullable Quantum climb columns and the delivery journal on a fresh database', async () => {
    const database = createTestDatabase();
    try {
      await runMigrations(database);
      await database.execAsync("INSERT INTO board_climbs (uuid, board_type) VALUES ('unknown-provenance', 'quantum')");
      expect(
        await database.getFirstAsync('SELECT controller_route_uuid, is_boardsesh_authored FROM board_climbs'),
      ).toEqual({ controller_route_uuid: null, is_boardsesh_authored: null });
      expect(await listTables(database)).toContain('offline_write_delivery_journal');
    } finally {
      database.close();
    }
  });

  it.each(['released', 'Quantum preview'] as const)(
    'upgrades the %s v15 schema without rewriting data',
    async (history) => {
      const hadQuantumColumns = history === 'Quantum preview';
      const database = await createDatabaseAtVersion(hadQuantumColumns ? 14 : 15);
      try {
        if (hadQuantumColumns) {
          // The preview's alternate v15 excludes the released device journal.
          await database.execAsync(`
          ALTER TABLE board_climbs ADD COLUMN controller_route_uuid TEXT;
          ALTER TABLE board_climbs ADD COLUMN is_boardsesh_authored INTEGER;
          UPDATE schema_version SET version = 15 WHERE id = 1;
        `);
        }
        await database.execAsync(`
        INSERT INTO board_climbs (uuid, board_type, layout_id, frames, sync_seq)
        VALUES ('keep-climb', 'quantum', 9104, 'p1r12', 3);
        INSERT INTO pending_mutations (table_name, operation, payload, idempotency_key, entity_key, retry_count)
        VALUES ('boardsesh_ticks', 'create', '{"climbUuid":"keep-climb"}', 'keep-tick', 'tick:keep-tick', 2);
      `);
        if (hadQuantumColumns) {
          await database.execAsync(
            "UPDATE board_climbs SET controller_route_uuid = 'keep-controller', is_boardsesh_authored = 1",
          );
        } else {
          await database.execAsync(`
          INSERT INTO offline_write_delivery_journal (
            delivery_id, mutation_id, table_name, operation, queued_at, connectivity_reason, origin_release, target, observed_at, revision
          ) VALUES ('keep-receipt', 1, 'boardsesh_ticks', 'create', '2026-11-21', 'offline', 'release', '{}', '2026-11-21', 3)
        `);
        }

        await runMigrations(database);
        await runMigrations(database);

        expect(await database.getFirstAsync('SELECT version FROM schema_version WHERE id = 1')).toEqual({
          version: 16,
        });
        expect(
          await database.getFirstAsync(
            'SELECT uuid, frames, sync_seq, controller_route_uuid, is_boardsesh_authored FROM board_climbs',
          ),
        ).toEqual({
          uuid: 'keep-climb',
          frames: 'p1r12',
          sync_seq: 3,
          controller_route_uuid: hadQuantumColumns ? 'keep-controller' : null,
          is_boardsesh_authored: hadQuantumColumns ? 1 : null,
        });
        expect(
          await database.getAllAsync('SELECT idempotency_key, payload, entity_key, retry_count FROM pending_mutations'),
        ).toEqual([
          {
            idempotency_key: 'keep-tick',
            payload: '{"climbUuid":"keep-climb"}',
            entity_key: 'tick:keep-tick',
            retry_count: 2,
          },
        ]);
        expect(await database.getAllAsync('SELECT delivery_id, revision FROM offline_write_delivery_journal')).toEqual(
          hadQuantumColumns ? [] : [{ delivery_id: 'keep-receipt', revision: 3 }],
        );
        expect(await tableColumns(database, 'pending_mutations')).toEqual(
          expect.arrayContaining(['delivery_id', 'delivery_context', 'delivery_target']),
        );
        expect(
          await database.getFirstAsync(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'offline_write_delivery_enqueue'",
          ),
        ).toEqual({ name: 'offline_write_delivery_enqueue' });
      } finally {
        database.close();
      }
    },
  );

  it('applies a newly appended migration on top of an older version', async () => {
    const db = createTestDatabase();

    await runMigrations(db);

    // Simulate the device sitting at v1, then the app shipping a v2 migration.
    const extendedMigrations = [
      ...MIGRATIONS,
      { version: LATEST_SCHEMA_VERSION + 1, statements: ['ALTER TABLE boardsesh_ticks ADD COLUMN note TEXT'] },
    ];

    // Re-run the same logic against the extended list by inlining the runner's
    // contract: only the pending (version > stored) migration should apply.
    const currentRow = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1');
    const current = currentRow?.version ?? 0;
    const pending = extendedMigrations.filter((migration) => migration.version > current);
    for (const migration of pending) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        for (const statement of migration.statements) {
          await txn.execAsync(statement);
        }
        await txn.runAsync('INSERT OR REPLACE INTO schema_version (id, version) VALUES (1, ?)', [migration.version]);
      });
    }

    const columns = await tableColumns(db, 'boardsesh_ticks');
    expect(columns).toContain('note');
    const finalRow = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version WHERE id = 1');
    expect(finalRow?.version).toBe(LATEST_SCHEMA_VERSION + 1);
  });
});

describe('ARTIFACT_SCHEMA_VERSION', () => {
  it('is the last migration that changed an artifact table: v16, the Quantum controller route identity', () => {
    expect(ARTIFACT_SCHEMA_VERSION).toBe(16);
  });

  it('is not moved by device-only migrations (v8 spray_walls, v9 followed authors, v10 holds index)', () => {
    expect(artifactSchemaVersion(MIGRATIONS.filter((migration) => migration.version <= 7))).toBe(7);
    expect(artifactSchemaVersion(MIGRATIONS.filter((migration) => migration.version <= 10))).toBe(7);
  });

  it('is not moved by v13, whose index on board_climb_stats is a device-only statement', () => {
    const ranking = MIGRATIONS.find((migration) => migration.version === 13);
    expect(ranking?.statements.join(' ')).toMatch(/\bboard_climb_stats\b/);
    expect(artifactSchemaVersion(MIGRATIONS.filter((migration) => migration.version <= 12))).toBe(12);
    expect(artifactSchemaVersion(MIGRATIONS.filter((migration) => migration.version <= 13))).toBe(12);
  });

  it('moves when a migration changes an artifact table, and ignores device-only statements', () => {
    const next = LATEST_SCHEMA_VERSION + 1;
    expect(
      artifactSchemaVersion([
        ...MIGRATIONS,
        { version: next, statements: ['ALTER TABLE board_climbs ADD COLUMN note TEXT;'] },
      ]),
    ).toBe(next);
    expect(
      artifactSchemaVersion([
        ...MIGRATIONS,
        { version: next, statements: ['ALTER TABLE board_climb_grades ADD COLUMN spread REAL;'] },
      ]),
    ).toBe(next);
    // A table whose name merely contains an artifact table's name does not count.
    expect(
      artifactSchemaVersion([
        ...MIGRATIONS,
        { version: next, statements: ['CREATE TABLE board_climbs_cache (x TEXT);'] },
      ]),
    ).toBe(ARTIFACT_SCHEMA_VERSION);
  });
});

describe('SCHEMA_STATEMENTS', () => {
  it('declares a CREATE TABLE for every manifest table', () => {
    const joined = SCHEMA_STATEMENTS.join('\n');
    for (const table of EXPECTED_TABLES) {
      expect(joined, `CREATE TABLE for ${table}`).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
  });

  it('declares the manifest primary key columns in each CREATE TABLE', () => {
    const joined = SCHEMA_STATEMENTS.join('\n');
    // Composite PKs appear as a PRIMARY KEY (...) clause; single-column PKs as an
    // inline PRIMARY KEY. Assert the load-bearing composite ones literally.
    expect(joined).toContain('PRIMARY KEY (playlist_uuid, climb_uuid)');
    expect(joined).toContain('PRIMARY KEY (board_name, climb_uuid, angle)');
    expect(joined).toContain('PRIMARY KEY (board_type, climb_uuid, angle)');
  });

  it('includes the sync_meta and pending_mutations bookkeeping tables', () => {
    const joined = SCHEMA_STATEMENTS.join('\n');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS sync_meta');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS pending_mutations');
  });

  it('indexes pending_mutations by status and created_at (reviewer I10)', () => {
    const joined = SCHEMA_STATEMENTS.join('\n');
    expect(joined).toContain('idx_pending_mutations_status');
    expect(joined).toContain('pending_mutations (status, created_at)');
  });

  it('indexes ticks by climb lookup key for logbook reads', () => {
    const joined = SCHEMA_STATEMENTS.join('\n');
    expect(joined).toContain('boardsesh_ticks (climb_uuid, board_type, angle)');
  });
});
