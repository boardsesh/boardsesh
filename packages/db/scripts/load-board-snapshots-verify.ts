/**
 * Common SQLite checks for the seed image and release verifier. The isolated
 * Docker builder only installs packages/db and its seed-time dependencies.
 */
import type { DatabaseSync } from 'node:sqlite';
import { QUANTUM_RELEASED_LAYOUT_IDS } from '@boardsesh/board-constants/quantum';
import {
  parseSnapshotManifest,
  SNAPSHOT_MANIFEST_FORMAT_VERSION,
  TABLE_CONFIGS,
  type SnapshotManifest,
} from '@boardsesh/offline-sync';
import { boardHidesWithdrawnClimbs } from '@boardsesh/offline-sync/withdrawn-climb';
import {
  CATALOG_SNAPSHOT_COLUMNS,
  CATALOG_SNAPSHOT_EXCLUDED_BOARD_TYPES,
  CATALOG_SNAPSHOT_EXCLUDED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_COLUMNS,
  CATALOG_SNAPSHOT_REDACTED_VALUE,
  CATALOG_SNAPSHOT_TABLES,
} from '../src/catalog-snapshot.js';

const LAYOUT_FORMAT = SNAPSHOT_MANIFEST_FORMAT_VERSION;
// Schema 16 is the first one with explicit authorship after account deletion.
const MIN_LAYOUT_SCHEMA = 16;
const CATALOG_FORMAT = 1;
const CATALOG_SCHEMA = 1;
const TABLES = {
  catalog: CATALOG_SNAPSHOT_TABLES.map(({ name }) => name),
  layout: ['board_climbs', 'board_climb_stats'],
  grades: ['board_climb_grades'],
};

/** Only the exporter's layout projection can enter the image, even on a newer Postgres schema. */
export function snapshotImportColumns(table: string, columns: string[]): string[] {
  if (!TABLES.layout.includes(table) && !TABLES.grades.includes(table)) {
    // Catalogue artifacts already have an exact column check.
    return columns;
  }
  const approved = TABLE_CONFIGS[table].localColumns;
  return columns.filter((name) => approved.includes(name));
}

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
type CatalogManifest = {
  formatVersion: number;
  generatedAt: string;
  artifact: SnapshotArtifact & { contentEncoding: 'gzip' | 'identity'; uncompressedBytes: number };
};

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
  if (boardType === 'quantum') {
    requireCondition(QUANTUM_RELEASED_LAYOUT_IDS.includes(layoutId), 'Unreleased Quantum layout');
  }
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

function checkArtifact(artifact: SnapshotArtifact, kind: ArtifactScope['kind'], generatedAt: string): void {
  checkVersion(artifact, kind === 'catalog');
  requireCondition(
    typeof artifact.key === 'string' &&
      /^[A-Za-z0-9/_.-]+$/.test(artifact.key) &&
      artifact.key.split('/').every((segment) => segment && segment !== '.' && segment !== '..'),
    'Invalid artifact key',
  );
  requireCondition(
    typeof artifact.url === 'string' && URL.canParse(artifact.url) && /^https?:\/\//.test(artifact.url),
    'Invalid artifact URL',
  );
  const url = new URL(artifact.url);
  requireCondition(
    !url.username && !url.password && url.pathname.endsWith(`/${artifact.key}`),
    'Artifact URL must identify its key without credentials',
  );
  requireCondition(Number.isSafeInteger(artifact.bytes) && artifact.bytes > 0, 'Invalid artifact size');
  requireCondition(
    typeof artifact.builtAt === 'string' &&
      typeof generatedAt === 'string' &&
      timestampMicros(artifact.builtAt) <= timestampMicros(generatedAt),
    'Invalid artifact build time',
  );
  const tables = TABLES[kind];
  requireCondition(
    artifact.tables && typeof artifact.tables === 'object' && Object.keys(artifact.tables).length === tables.length,
    'Invalid artifact table coverage',
  );
  for (const table of tables) {
    const count = artifact.tables[table]?.rowCount;
    requireCondition(Number.isSafeInteger(count) && count >= 0, `Invalid row count for ${table}`);
  }
}

/** Check the whole manifest before accepting a URL, including filtered-out layouts. */
export function validateManifest(input: unknown, key: 'entries'): SnapshotManifest;
export function validateManifest(input: unknown, key: 'artifact'): CatalogManifest;
export function validateManifest(input: unknown, key: 'entries' | 'artifact'): SnapshotManifest | CatalogManifest {
  requireCondition(input && typeof input === 'object' && Object.hasOwn(input, key), `Missing snapshot manifest ${key}`);
  if (key === 'artifact') {
    const manifest = input as CatalogManifest;
    requireCondition(manifest.formatVersion === CATALOG_FORMAT && manifest.artifact, 'Unsupported catalogue manifest');
    checkArtifact(manifest.artifact, 'catalog', manifest.generatedAt);
    const { contentEncoding, uncompressedBytes } = manifest.artifact;
    requireCondition(
      (contentEncoding === 'gzip' || contentEncoding === 'identity') &&
        Number.isSafeInteger(uncompressedBytes) &&
        uncompressedBytes > 0,
      'Invalid catalogue encoding or size',
    );
    return manifest;
  }
  const manifest = parseSnapshotManifest(input);
  requireCondition(manifest && manifest.entries.length > 0, 'Unsupported layout manifest');
  const layouts = new Set<string>();
  for (const entry of manifest.entries) {
    checkLayout(entry);
    checkArtifact(entry, 'layout', manifest.generatedAt);
    if (entry.grades !== undefined) {
      checkArtifact(entry.grades, 'grades', manifest.generatedAt);
      requireCondition(
        entry.grades.schemaVersion === entry.schemaVersion &&
          timestampMicros(entry.grades.builtAt) === timestampMicros(entry.builtAt),
        'Grades and layout builds differ',
      );
    }
    const layout = `${entry.boardType}:${entry.layoutId}`;
    requireCondition(!layouts.has(layout), `Duplicate layout: ${layout}`);
    layouts.add(layout);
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
  const allowedTables = TABLES[scope.kind];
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
      if (boardHidesWithdrawnClimbs(scope.boardType)) {
        const withdrawn = database
          .prepare('SELECT 1 FROM board_climbs WHERE is_listed IS NOT 1 OR controller_route_uuid IS NULL LIMIT 1')
          .get();
        requireCondition(!withdrawn, `${artifact.key}: withdrawn supplier route`);
      }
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
