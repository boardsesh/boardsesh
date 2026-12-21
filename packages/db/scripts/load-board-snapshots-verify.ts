/**
 * Common SQLite checks for the seed image and release verifier. The isolated
 * Docker builder only installs packages/db and its seed-time dependencies.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  CATALOG_SNAPSHOT_COLUMNS,
  CATALOG_SNAPSHOT_EXCLUDED_BOARD_TYPES,
  CATALOG_SNAPSHOT_EXCLUDED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_VALUE,
  CATALOG_SNAPSHOT_TABLES,
} from '../src/catalog-snapshot.js';

const LAYOUT_FORMAT = 2;
// Schema 16 is the first one with explicit authorship after account deletion.
const MIN_LAYOUT_SCHEMA = 16;
const CATALOG_FORMAT = 1;
const CATALOG_SCHEMA = 1;

export type SnapshotArtifact = {
  key: string;
  url: string;
  bytes: number;
  builtAt: string;
  schemaVersion: number;
  privacyVersion?: number;
  tables: Record<string, { rowCount: number }>;
};

type Layout = { boardType: string; layoutId: number };
type ArtifactScope =
  | { kind: 'catalog' }
  | (Layout & { kind: 'layout' })
  | (Layout & { kind: 'grades'; mainArtifactPath: string });
type LayoutEntry = SnapshotArtifact & Layout & { grades?: SnapshotArtifact };
type ClimbsManifest = { formatVersion: number; generatedAt: string; entries: LayoutEntry[] };
type CatalogManifest = { formatVersion: number; generatedAt: string; artifact: SnapshotArtifact };

export function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function checkLayout({ boardType, layoutId }: Layout): void {
  requireCondition(
    typeof boardType === 'string' && /^[a-z][a-z0-9-]*$/.test(boardType) && boardType !== 'spray',
    'Invalid public board type',
  );
  requireCondition(Number.isSafeInteger(layoutId) && layoutId >= 0, 'Invalid layout id');
}

function checkVersion(artifact: SnapshotArtifact, catalog: boolean): void {
  if (catalog) {
    requireCondition(artifact.schemaVersion === CATALOG_SCHEMA, 'Unsupported catalogue schema');
    return;
  }
  requireCondition(artifact.privacyVersion === 1, 'Missing or unsupported snapshot privacy version');
  requireCondition(
    Number.isSafeInteger(artifact.schemaVersion) && artifact.schemaVersion >= MIN_LAYOUT_SCHEMA,
    'Unsupported layout snapshot schema',
  );
}

/** Check the whole manifest before accepting a URL, including filtered-out layouts. */
export function validateManifest(input: unknown, key: 'entries'): ClimbsManifest;
export function validateManifest(input: unknown, key: 'artifact'): CatalogManifest;
export function validateManifest(input: unknown, key: 'entries' | 'artifact'): ClimbsManifest | CatalogManifest {
  requireCondition(input && typeof input === 'object' && Object.hasOwn(input, key), `Missing snapshot manifest ${key}`);
  if (key === 'artifact') {
    const manifest = input as CatalogManifest;
    requireCondition(manifest.formatVersion === CATALOG_FORMAT && manifest.artifact, 'Unsupported catalogue manifest');
    checkVersion(manifest.artifact, true);
    return manifest;
  }
  const manifest = input as ClimbsManifest;
  requireCondition(
    manifest.formatVersion === LAYOUT_FORMAT && Array.isArray(manifest.entries) && manifest.entries.length > 0,
    'Unsupported layout manifest',
  );
  for (const entry of manifest.entries) {
    checkLayout(entry);
    checkVersion(entry, false);
    if (entry.grades !== undefined) {
      checkVersion(entry.grades, false);
    }
  }
  return manifest;
}

/** Compare timestamp cursors without rounding their Postgres microseconds. */
export function timestampMicros(timestamp: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(timestamp);
  requireCondition(match && Number.isFinite(Date.parse(timestamp)), `Invalid UTC timestamp: ${timestamp}`);
  return BigInt(Date.parse(`${match[1]}Z`)) * 1000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/**
 * The child and its climb can have different update times. The image selects
 * only matches, while the release gate rejects a file with any missing parent.
 */
export function snapshotClimbExists(table: 'board_climb_stats' | 'board_climb_grades'): string {
  const layout = table === 'board_climb_grades' ? 'layout_artifact.' : '';
  return `EXISTS (SELECT 1 FROM ${layout}board_climbs AS climbs
    WHERE climbs.uuid = ${table}.climb_uuid AND climbs.board_type = ${table}.board_type)`;
}

/** Only code-owned names are interpolated into SQLite statements. */
export function verifyArtifact(database: DatabaseSync, artifact: SnapshotArtifact, scope: ArtifactScope) {
  const catalog = scope.kind === 'catalog';
  checkVersion(artifact, catalog);
  if (!catalog) {
    checkLayout(scope);
  }
  const integrity = database.prepare('PRAGMA quick_check').all();
  requireCondition(
    integrity.length === 1 && integrity[0].quick_check === 'ok',
    `${artifact.key}: SQLite quick_check failed`,
  );
  const resolveAllowedTables = () => {
    if (catalog) {
      return CATALOG_SNAPSHOT_TABLES.map(({ name }) => name);
    }
    if (scope.kind === 'grades') {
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
  const replay = metaRows.find((row) => row.table_name === 'sync_deletions');
  const expectedMetaRows = allowedTables.length + (replay ? 1 : 0);
  if (replay) {
    requireCondition(
      scope.kind === 'layout' &&
        replay.format_version === LAYOUT_FORMAT &&
        replay.schema_version === artifact.schemaVersion &&
        replay.row_count === 0 &&
        timestampMicros(String(replay.built_at)) === timestampMicros(artifact.builtAt),
      `${artifact.key}: invalid deletion replay boundary`,
    );
  }
  requireCondition(metaRows.length === expectedMetaRows, `${artifact.key}: unexpected metadata tables`);
  if (catalog) {
    for (const { name: tableName } of CATALOG_SNAPSHOT_TABLES) {
      const columns = new Set(
        database
          .prepare(`PRAGMA table_xinfo(${tableName})`)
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
      const approved = CATALOG_SNAPSHOT_COLUMNS[tableName];
      requireCondition(
        columns.size === approved.length && approved.every((column) => columns.has(column)),
        `${artifact.key}: unapproved or missing columns in ${tableName}`,
      );
      for (const column of CATALOG_SNAPSHOT_REDACTED_COLUMNS[tableName] ?? []) {
        const exposedCredentials = database
          .prepare(`SELECT count(*) AS count FROM ${tableName} WHERE ${column} IS NOT NULL AND ${column} <> ?`)
          .get(CATALOG_SNAPSHOT_REDACTED_VALUE)?.count;
        requireCondition(exposedCredentials === 0, `${artifact.key}: unredacted credential in ${tableName}`);
      }
    }
  } else {
    for (const tableName of allowedTables) {
      const outsideBoard = database
        .prepare(`SELECT count(*) AS count FROM ${tableName} WHERE board_type IS NULL OR board_type <> ?`)
        .get(scope.boardType)?.count;
      requireCondition(outsideBoard === 0, `${artifact.key}: rows belong to another board`);
    }
    if (scope.kind === 'layout') {
      const privateClimbs = database
        .prepare(
          'SELECT count(*) AS count FROM board_climbs WHERE user_id IS NOT NULL OR is_boardsesh_authored IS NOT 0 OR (is_draft IS NOT NULL AND is_draft <> 0)',
        )
        .get()?.count;
      requireCondition(privateClimbs === 0, `${artifact.key}: authored or draft climbs in public snapshot`);
      const outsideLayout = database
        .prepare('SELECT count(*) AS count FROM board_climbs WHERE layout_id IS NULL OR layout_id <> ?')
        .get(scope.layoutId)?.count;
      requireCondition(outsideLayout === 0, `${artifact.key}: rows belong to another layout`);
    } else {
      requireCondition(scope.mainArtifactPath, `${artifact.key}: missing verified main artifact for grades`);
      database.prepare('ATTACH DATABASE ? AS layout_artifact').run(scope.mainArtifactPath);
    }
  }
  for (const tableName of allowedTables) {
    const meta = metaRows.find((row) => row.table_name === tableName);
    const expected = artifact.tables[tableName];
    requireCondition(meta && expected, `${artifact.key}: missing metadata for ${tableName}`);
    requireCondition(
      meta.format_version === (catalog ? CATALOG_FORMAT : LAYOUT_FORMAT) &&
        meta.schema_version === artifact.schemaVersion &&
        timestampMicros(String(meta.built_at)) === timestampMicros(artifact.builtAt),
      `${artifact.key}: format/schema/build mismatch for ${tableName}`,
    );
    const actualCount = database.prepare(`SELECT count(*) AS count FROM ${tableName}`).get()?.count;
    requireCondition(
      actualCount === expected.rowCount && meta.row_count === expected.rowCount,
      `${artifact.key}: row count mismatch for ${tableName}`,
    );
  }
  return { allowedTables, metaRows, replay };
}
