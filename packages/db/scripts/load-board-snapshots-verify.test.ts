import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { CATALOG_SNAPSHOT_TABLES } from '../src/catalog-snapshot.js';
import {
  artifactSelectSql,
  CATALOG_LOAD_ORDER,
  DEFERRED_CATALOG_TABLES,
  mapSqliteRows,
  sqliteColumns,
} from './load-board-snapshots.js';
import { validateManifest, verifyArtifact } from './load-board-snapshots-verify.js';

const scope = { kind: 'layout', boardType: 'kilter', layoutId: 8 } as const;
const stats = { rowCount: 1, watermarkUpdatedAt: '2026-11-29T00:00:00Z', watermarkSyncSeq: '9007199254740993' };
const artifact = {
  boardType: scope.boardType,
  layoutId: scope.layoutId,
  key: 'layout.db',
  url: 'https://example.test/layout.db',
  bytes: 1024,
  uncompressedBytes: 2048,
  contentEncoding: 'gzip',
  builtAt: '2026-11-30T00:00:00.000Z',
  schemaVersion: 16,
  privacyVersion: 1,
  tables: { board_climbs: stats, board_climb_stats: stats },
};
const grades = {
  ...artifact,
  key: 'grades.db',
  url: 'https://example.test/grades.db',
  tables: { board_climb_grades: stats },
};
const manifest = { formatVersion: 2, generatedAt: artifact.builtAt, entries: [{ ...artifact, grades }] };

void describe('dev database snapshot manifest', () => {
  void it('accepts the privacy-aware format with and without grades', () => {
    assert.deepEqual(validateManifest(manifest, 'entries'), manifest);
    const layoutsOnly = { ...manifest, entries: [artifact] };
    assert.deepEqual(validateManifest(layoutsOnly, 'entries'), layoutsOnly);
  });

  void it('rejects obsolete and unknown formats before any artifact fetch', () => {
    for (const formatVersion of [undefined, 1, 3, '2']) {
      assert.throws(() => validateManifest({ ...manifest, formatVersion }, 'entries'), /layout manifest/);
    }
  });

  void it('keeps the catalogue on its separate contract', () => {
    const tables = Object.fromEntries(CATALOG_SNAPSHOT_TABLES.map(({ name }) => [name, { rowCount: 1 }]));
    const catalog = {
      formatVersion: 1,
      generatedAt: artifact.builtAt,
      artifact: { ...artifact, tables, schemaVersion: 1, privacyVersion: undefined },
    };
    assert.deepEqual(validateManifest(catalog, 'artifact'), catalog);
    assert.throws(() => validateManifest({ ...catalog, formatVersion: 2 }, 'artifact'), /catalogue manifest/);
    assert.throws(() => validateManifest({ ...catalog, artifact }, 'artifact'), /catalogue schema/);
    for (const override of [
      { tables: {} },
      { key: '' },
      { bytes: 0 },
      { url: 'invalid' },
      { builtAt: null },
      { uncompressedBytes: -1 },
    ]) {
      assert.throws(() => validateManifest({ ...catalog, artifact: { ...catalog.artifact, ...override } }, 'artifact'));
    }
  });

  void it('rejects incomplete provenance, malformed stats and mismatched grades before loading', () => {
    assert.throws(() => validateManifest({ ...manifest, generatedAt: 'yesterday' }, 'entries'));
    for (const override of [
      { key: '' },
      { url: 'file:///layout.db' },
      { url: 'https://example.test/other.db' },
      { bytes: 0 },
      { builtAt: undefined },
      { tables: { board_climbs: stats } },
      { tables: { ...artifact.tables, extra: stats } },
      { tables: { ...artifact.tables, board_climbs: { ...stats, rowCount: -1 } } },
      { grades: { ...grades, key: undefined } },
      { grades: { ...grades, tables: { board_climb_grades: { rowCount: 1 } } } },
      { grades: { ...grades, builtAt: '2026-11-29T00:00:00Z' } },
      { grades: { ...grades, schemaVersion: 17 } },
    ]) {
      assert.throws(() => validateManifest({ ...manifest, entries: [{ ...artifact, ...override }] }, 'entries'));
    }
  });

  void it('rejects duplicate layout pairs even at another URL but allows a shared id across boards', () => {
    const other = { ...artifact, key: 'other.db', url: 'https://example.test/other.db' };
    assert.throws(() => validateManifest({ ...manifest, entries: [artifact, other] }, 'entries'), /duplicate/i);
    validateManifest({ ...manifest, entries: [artifact, { ...other, boardType: 'tension' }] }, 'entries');
  });

  for (const privacyVersion of [undefined, null, '1', 0, 2]) {
    void it(`rejects an untrusted layout or grades marker (${JSON.stringify(privacyVersion)})`, () => {
      for (const entry of [
        { ...artifact, privacyVersion },
        { ...artifact, grades: { ...grades, privacyVersion } },
      ]) {
        assert.throws(
          () => validateManifest({ ...manifest, entries: [artifact, entry] }, 'entries'),
          /privacy version/,
        );
      }
    });
  }

  void it('requires a public board and a schema with authorship provenance', () => {
    for (const override of [
      { boardType: 'spray' },
      { boardType: 'quantum', layoutId: 9105 },
      { boardType: '../outside' },
      { layoutId: null },
      { schemaVersion: 15 },
      { grades: { ...grades, schemaVersion: 15 } },
    ]) {
      assert.throws(() => validateManifest({ ...manifest, entries: [{ ...artifact, ...override }] }, 'entries'));
    }
  });
});

function withLayout(shape: 1 | 2, inspect: (database: DatabaseSync) => void) {
  const database = new DatabaseSync(':memory:');
  const storage = shape === 2 ? ' WITHOUT ROWID' : '';
  try {
    database.exec(`
      CREATE TABLE board_climbs (uuid TEXT PRIMARY KEY, board_type TEXT, layout_id INTEGER,
        user_id TEXT, is_boardsesh_authored INTEGER, is_draft INTEGER, is_listed INTEGER, frames TEXT)${storage};
      INSERT INTO board_climbs VALUES ('c1', 'kilter', 8, NULL, 0, NULL, 0, 'p1r12');
      CREATE TABLE board_climb_stats (climb_uuid TEXT PRIMARY KEY, board_type TEXT, fa_username TEXT)${storage};
      INSERT INTO board_climb_stats VALUES ('c1', 'kilter', 'manufacturer');
      CREATE TABLE snapshot_meta (table_name TEXT PRIMARY KEY, row_count INTEGER,
        built_at TEXT, schema_version INTEGER, format_version INTEGER);
    `);
    const insert = database.prepare('INSERT INTO snapshot_meta VALUES (?, ?, ?, 16, 2)');
    for (const table of ['board_climbs', 'board_climb_stats', 'sync_deletions']) {
      insert.run(table, table === 'sync_deletions' ? 0 : 1, artifact.builtAt);
    }
    inspect(database);
  } finally {
    database.close();
  }
}

void describe('dev database snapshot content', () => {
  void it('requires listed supplier routes on released Quantum layouts', () => {
    withLayout(2, (database) => {
      const quantum = { ...scope, boardType: 'quantum', layoutId: 9101 };
      database.exec(`
        ALTER TABLE board_climbs ADD COLUMN controller_route_uuid TEXT;
        UPDATE board_climbs SET board_type = 'quantum', layout_id = 9101, is_listed = 1;
        UPDATE board_climb_stats SET board_type = 'quantum';
      `);
      assert.throws(() => verifyArtifact(database, artifact, quantum), /withdrawn/);
      database.exec("UPDATE board_climbs SET controller_route_uuid = 'supplier'");
      verifyArtifact(database, artifact, quantum);
      for (const listed of ['0', 'NULL']) {
        database.exec(`UPDATE board_climbs SET is_listed = ${listed}`);
        assert.throws(() => verifyArtifact(database, artifact, quantum), /withdrawn/);
      }
    });
  });

  void it('excludes database-only fields from the import even when an artifact adds them', () => {
    withLayout(1, (database) => {
      database.exec(`
        ALTER TABLE board_climbs ADD COLUMN sync_error TEXT;
        ALTER TABLE board_climb_stats ADD COLUMN upstream_ascensionist_count INTEGER;
        CREATE TABLE board_climb_grades (climb_uuid TEXT, model_version TEXT);
      `);
      assert.ok(!sqliteColumns(database, 'board_climbs').includes('sync_error'));
      assert.ok(!sqliteColumns(database, 'board_climb_stats').includes('upstream_ascensionist_count'));
      assert.deepEqual(sqliteColumns(database, 'board_climb_grades'), ['climb_uuid']);
    });
  });

  void it('streams 64-bit SQLite sequences without rounding', () => {
    withLayout(1, (database) => {
      const plans = [
        { name: 'sync_seq', formatType: 'bigint', read: (row: { sync_seq?: unknown }) => String(row.sync_seq) },
      ];
      const rows = mapSqliteRows(database, 'SELECT 9007199254740993 AS sync_seq', plans);
      assert.deepEqual([...rows], [[stats.watermarkSyncSeq]]);
    });
  });

  for (const shape of [1, 2] as const) {
    void it(`accepts unlisted imported climbs and detects a short table in shape ${shape}`, () => {
      withLayout(shape, (database) => {
        verifyArtifact(database, artifact, scope);
        database.exec("UPDATE snapshot_meta SET row_count = 2 WHERE table_name = 'board_climbs'");
        assert.throws(() => verifyArtifact(database, artifact, scope), /row count mismatch/);
      });
    });
  }

  for (const [description, change, error] of [
    ['account owner', "UPDATE board_climbs SET user_id = 'owner'", /authored or draft/],
    ['deleted owner', 'UPDATE board_climbs SET is_boardsesh_authored = 1', /authored or draft/],
    ['unknown author', 'UPDATE board_climbs SET is_boardsesh_authored = NULL', /authored or draft/],
    ['draft', 'UPDATE board_climbs SET is_draft = 1', /authored or draft/],
    ['wrong board', "UPDATE board_climbs SET board_type = 'spray'", /another board/],
    ['wrong layout', 'UPDATE board_climbs SET layout_id = 9', /another layout/],
    ['old format', "UPDATE snapshot_meta SET format_version = 1 WHERE table_name = 'board_climbs'", /format/],
    ['missing metadata', "DELETE FROM snapshot_meta WHERE table_name = 'board_climbs'", /metadata/],
    [
      'old replay boundary',
      "UPDATE snapshot_meta SET format_version = 1 WHERE table_name = 'sync_deletions'",
      /boundary/,
    ],
    [
      'wrong build',
      "UPDATE snapshot_meta SET built_at = '2026-11-29T00:00:00Z' WHERE table_name = 'board_climbs'",
      /build/,
    ],
  ] as const) {
    void it(`rejects ${description} even with a current manifest`, () => {
      withLayout(2, (database) => {
        database.exec(change);
        assert.throws(() => verifyArtifact(database, artifact, scope), error);
      });
    });
  }

  void it('omits older stats and grades when a recent edit excludes their climb from the layout', () => {
    withLayout(2, (database) => {
      database.exec(`
        INSERT INTO board_climb_stats VALUES ('recent', 'kilter', 'unmatched');
        UPDATE snapshot_meta SET row_count = 2 WHERE table_name = 'board_climb_stats';
      `);
      const tables = { ...artifact.tables, board_climb_stats: { rowCount: 2 } };
      verifyArtifact(database, { ...artifact, tables }, scope);
      database.exec(`
        ATTACH DATABASE ':memory:' AS layout_artifact;
        CREATE TABLE layout_artifact.board_climbs AS SELECT * FROM main.board_climbs;
        CREATE TABLE board_climb_grades AS SELECT board_type, climb_uuid FROM board_climb_stats;
      `);
      for (const table of ['board_climb_stats', 'board_climb_grades']) {
        const select = artifactSelectSql(table, ['board_type', 'climb_uuid']);
        assert.deepEqual(
          database
            .prepare(select)
            .all()
            .map((row) => row.climb_uuid),
          ['c1'],
        );
      }
    });
  });

  void it('keeps beta links out of every load phase, including links with no ownership fields', () => {
    assert.ok(!CATALOG_LOAD_ORDER.includes('board_beta_links'));
    assert.deepEqual(DEFERRED_CATALOG_TABLES, [{ table: 'board_climb_aliases', requiresClimb: 'canonical_uuid' }]);
    assert.throws(() => artifactSelectSql('board_beta_links', ['board_type', 'climb_uuid', 'link']), /beta links/);
  });
});
