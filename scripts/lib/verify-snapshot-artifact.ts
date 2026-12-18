import { DatabaseSync } from 'node:sqlite';
import {
  CATALOG_SNAPSHOT_EXCLUDED_BOARD_TYPES,
  CATALOG_SNAPSHOT_EXCLUDED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_VALUE,
  CATALOG_SNAPSHOT_TABLES,
} from '../../packages/db/src/catalog-snapshot';
import { ARTIFACT_SCHEMA_VERSION } from '../../packages/shared/offline-sync/src/db/migrations';
import {
  SNAPSHOT_MANIFEST_FORMAT_VERSION,
  type SnapshotTableStats,
} from '../../packages/shared/offline-sync/src/sync/snapshot-manifest';

const CURSOR_COLUMNS = {
  board_climbs: 'updated_at',
  board_climb_stats: 'updated_at',
  board_climb_grades: 'computed_at',
} as const;

export type ArtifactToVerify = {
  privacyVersion?: number;
  key: string;
  url: string;
  bytes: number;
  uncompressedBytes?: number;
  contentEncoding: 'gzip' | 'identity';
  builtAt: string;
  schemaVersion: number;
  tables: Record<string, { rowCount: number } | SnapshotTableStats>;
  boardType?: string;
  layoutId?: number;
  /** Grades are checked against this verified main artifact, without loading UUIDs into memory. */
  mainArtifactKey?: string;
};

export function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Compare timestamp cursors without rounding their Postgres microseconds. */
export function timestampMicros(timestamp: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(timestamp);
  requireCondition(match && Number.isFinite(Date.parse(timestamp)), `Invalid UTC timestamp: ${timestamp}`);
  return BigInt(Date.parse(`${match[1]}Z`)) * 1000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/** Required tables come only from code-owned allowlists; no remote table name enters SQL. */
export function verifySqlite(
  filePath: string,
  artifact: ArtifactToVerify,
  catalog: boolean,
  mainArtifactPath?: string,
): void {
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    const integrity = database.prepare('PRAGMA quick_check').all();
    requireCondition(
      integrity.length === 1 && integrity[0].quick_check === 'ok',
      `${artifact.key}: SQLite quick_check failed`,
    );
    const resolveAllowedTables = () => {
      if (catalog) {
        return CATALOG_SNAPSHOT_TABLES.map(({ name }) => name);
      }
      if (artifact.key.endsWith('-grades.db')) {
        return ['board_climb_grades'];
      }
      return ['board_climbs', 'board_climb_stats'];
    };
    const allowedTables = resolveAllowedTables();
    const tableNames = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row.name));
    requireCondition(
      tableNames.length === allowedTables.length + 1 &&
        tableNames.includes('snapshot_meta') &&
        allowedTables.every((name) => tableNames.includes(name)),
      `${artifact.key}: unexpected/missing SQLite tables`,
    );
    const metaRows = database.prepare('SELECT * FROM snapshot_meta').all();
    const expectedMetaRows =
      allowedTables.length + (metaRows.some((row) => row.table_name === 'sync_deletions') ? 1 : 0);
    requireCondition(metaRows.length === expectedMetaRows, `${artifact.key}: unexpected metadata tables`);
    if (catalog) {
      for (const { name: tableName } of CATALOG_SNAPSHOT_TABLES) {
        const columns = new Set(
          database
            .prepare(`PRAGMA table_info(${tableName})`)
            .all()
            .map((row) => row.name),
        );
        requireCondition(columns.has('board_type'), `${artifact.key}: missing board type in ${tableName}`);
        const placeholders = CATALOG_SNAPSHOT_EXCLUDED_BOARD_TYPES.map(() => '?').join(', ');
        const privateRows = database
          .prepare(
            `SELECT count(*) AS count FROM ${tableName} WHERE board_type IS NULL OR board_type IN (${placeholders})`,
          )
          .get(...CATALOG_SNAPSHOT_EXCLUDED_BOARD_TYPES)?.count;
        requireCondition(privateRows === 0, `${artifact.key}: private board rows in ${tableName}`);
        for (const column of CATALOG_SNAPSHOT_EXCLUDED_COLUMNS[tableName] ?? []) {
          requireCondition(!columns.has(column), `${artifact.key}: private association column in ${tableName}`);
        }
        for (const column of CATALOG_SNAPSHOT_REDACTED_COLUMNS[tableName] ?? []) {
          if (!columns.has(column)) {
            continue;
          }
          const exposedCredentials = database
            .prepare(`SELECT count(*) AS count FROM ${tableName} WHERE ${column} IS NOT NULL AND ${column} <> ?`)
            .get(CATALOG_SNAPSHOT_REDACTED_VALUE)?.count;
          requireCondition(exposedCredentials === 0, `${artifact.key}: unredacted credential in ${tableName}`);
        }
      }
    } else {
      requireCondition(
        artifact.boardType !== undefined && artifact.layoutId !== undefined,
        `${artifact.key}: missing layout scope`,
      );
      for (const tableName of allowedTables) {
        const outsideBoard = database
          .prepare(`SELECT count(*) AS count FROM ${tableName} WHERE board_type IS NULL OR board_type <> ?`)
          .get(artifact.boardType)?.count;
        requireCondition(outsideBoard === 0, `${artifact.key}: rows belong to another board`);
      }
      if (allowedTables.includes('board_climbs')) {
        const privateClimbs = database
          .prepare(
            `SELECT count(*) AS count FROM board_climbs
             WHERE user_id IS NOT NULL OR is_boardsesh_authored IS NOT 0
                OR (is_draft IS NOT NULL AND is_draft <> 0)`,
          )
          .get()?.count;
        requireCondition(privateClimbs === 0, `${artifact.key}: authored or draft climbs in public snapshot`);
        const outsideLayout = database
          .prepare('SELECT count(*) AS count FROM board_climbs WHERE layout_id IS NULL OR layout_id <> ?')
          .get(artifact.layoutId)?.count;
        requireCondition(outsideLayout === 0, `${artifact.key}: rows belong to another layout`);
        const missingClimbs = database
          .prepare(
            'SELECT count(*) AS count FROM board_climb_stats AS stats WHERE NOT EXISTS (SELECT 1 FROM board_climbs AS climbs WHERE climbs.uuid = stats.climb_uuid AND climbs.board_type = stats.board_type)',
          )
          .get()?.count;
        requireCondition(missingClimbs === 0, `${artifact.key}: stats reference climbs outside this layout`);
      } else {
        requireCondition(mainArtifactPath, `${artifact.key}: missing verified main artifact for grades`);
        database.prepare('ATTACH DATABASE ? AS layout_artifact').run(mainArtifactPath);
        const missingClimbs = database
          .prepare(
            'SELECT count(*) AS count FROM board_climb_grades AS grades WHERE NOT EXISTS (SELECT 1 FROM layout_artifact.board_climbs AS climbs WHERE climbs.uuid = grades.climb_uuid AND climbs.board_type = grades.board_type)',
          )
          .get()?.count;
        requireCondition(missingClimbs === 0, `${artifact.key}: grades reference climbs outside this layout`);
      }
    }
    for (const tableName of allowedTables) {
      const meta = metaRows.find((row) => row.table_name === tableName);
      const expected = artifact.tables[tableName];
      requireCondition(meta && expected, `${artifact.key}: missing metadata for ${tableName}`);
      requireCondition(
        meta.format_version === (catalog ? 1 : SNAPSHOT_MANIFEST_FORMAT_VERSION) &&
          meta.schema_version === artifact.schemaVersion &&
          timestampMicros(String(meta.built_at)) === timestampMicros(artifact.builtAt),
        `${artifact.key}: format/schema/build mismatch for ${tableName}`,
      );
      requireCondition(
        catalog || artifact.schemaVersion >= ARTIFACT_SCHEMA_VERSION,
        `${artifact.key}: stale artifact schema`,
      );
      const actualCount = database.prepare(`SELECT count(*) AS count FROM ${tableName}`).get()?.count;
      requireCondition(
        actualCount === expected.rowCount && meta.row_count === expected.rowCount,
        `${artifact.key}: row count mismatch for ${tableName}`,
      );
      if (!catalog) {
        requireCondition('watermarkUpdatedAt' in expected, `${artifact.key}: missing table watermark`);
        const expectedMicros = timestampMicros(expected.watermarkUpdatedAt);
        requireCondition(
          timestampMicros(String(meta.watermark_updated_at)) === expectedMicros &&
            String(meta.watermark_sync_seq) === expected.watermarkSyncSeq,
          `${artifact.key}: manifest/meta watermark mismatch for ${tableName}`,
        );
        const cursorColumn = CURSOR_COLUMNS[tableName as keyof typeof CURSOR_COLUMNS];
        let maximumMicros = 0n;
        let maximumSeq = 0n;
        for (const row of database
          .prepare(`SELECT ${cursorColumn} AS cursor, CAST(sync_seq AS TEXT) AS seq FROM ${tableName}`)
          .iterate()) {
          const micros = timestampMicros(String(row.cursor));
          requireCondition(/^\d+$/.test(String(row.seq)), `${artifact.key}: invalid sync sequence`);
          const syncSeq = BigInt(String(row.seq));
          if (micros > maximumMicros || (micros === maximumMicros && syncSeq > maximumSeq)) {
            maximumMicros = micros;
            maximumSeq = syncSeq;
          }
        }
        requireCondition(
          maximumMicros === expectedMicros && maximumSeq === BigInt(expected.watermarkSyncSeq),
          `${artifact.key}: watermark does not match actual ${tableName} rows`,
        );
      }
    }
    const replay = metaRows.find((row) => row.table_name === 'sync_deletions');
    const liveMain = artifact.key.startsWith('board-snapshots/v1-gzip/') && !artifact.key.endsWith('-grades.db');
    requireCondition(!liveMain || replay, `${artifact.key}: missing live deletion replay boundary`);
    if (replay) {
      requireCondition(
        !catalog &&
          allowedTables.includes('board_climbs') &&
          replay.row_count === 0 &&
          String(replay.watermark_sync_seq) === '0' &&
          replay.format_version === SNAPSHOT_MANIFEST_FORMAT_VERSION &&
          replay.schema_version === artifact.schemaVersion &&
          timestampMicros(String(replay.built_at)) === timestampMicros(artifact.builtAt) &&
          timestampMicros(String(replay.watermark_updated_at)) <= timestampMicros(artifact.builtAt),
        `${artifact.key}: invalid deletion replay boundary`,
      );
    }
  } finally {
    database.close();
  }
}
