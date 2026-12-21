import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { gzipSync, gunzipSync } from 'node:zlib';
import { vi } from 'vitest';
import {
  CATALOG_SNAPSHOT_COLUMNS,
  CATALOG_SNAPSHOT_TABLES,
  type CatalogSnapshotTableName,
} from '../../../packages/db/src/catalog-snapshot';
import { ARTIFACT_SCHEMA_VERSION } from '../../../packages/shared/offline-sync/src/db/migrations';
import type {
  SnapshotManifest,
  SnapshotManifestEntry,
} from '../../../packages/shared/offline-sync/src/sync/snapshot-manifest';
import type { ArtifactToVerify, VerificationDependencies } from '../../verify-board-snapshots';

export const BUILD_TIME = '2026-10-02T00:00:00.000Z';
const WATERMARK_TIME = '2026-10-01T00:00:00.000001Z';
const SEQUENCE = '9007199254740993';
export const BASE = 'https://snapshots.boardsesh.com';
type FixtureObject = {
  contents: Buffer;
  contentType: string;
  contentEncoding: 'gzip' | 'identity';
  cacheControl: string;
};

/**
 * `artifactShape` 2 stores the data tables the way the export's default shape
 * does (docs/data/board-snapshots.md, "Artifact shape"): WITHOUT ROWID, no secondary
 * index, vacuumed. The catalogue artifact has one shape only.
 */
async function sqliteFixture(
  fixtureDirectory: string,
  kind: 'main' | 'grades' | 'catalog',
  artifactShape: 1 | 2 = 1,
): Promise<Buffer> {
  const filePath = join(fixtureDirectory, `${kind}.db`);
  const database = new DatabaseSync(filePath);
  database.exec('BEGIN');
  database.exec(
    `CREATE TABLE snapshot_meta (table_name TEXT PRIMARY KEY, row_count INTEGER, built_at TEXT, schema_version INTEGER, format_version INTEGER, watermark_updated_at TEXT, watermark_sync_seq TEXT)`,
  );
  const resolveTables = () => {
    if (kind === 'catalog') {
      return CATALOG_SNAPSHOT_TABLES.map(({ name }) => name);
    }
    if (kind === 'grades') {
      return ['board_climb_grades'];
    }
    return ['board_climbs', 'board_climb_stats'];
  };
  const tables = resolveTables();
  for (const tableName of tables) {
    if (kind === 'catalog') {
      const columns = CATALOG_SNAPSHOT_COLUMNS[tableName as CatalogSnapshotTableName];
      database.exec(
        `CREATE TABLE ${tableName} (${columns.join(', ')}); INSERT INTO ${tableName} (board_type) VALUES ('kilter')`,
      );
    } else {
      const cursorColumn = kind === 'grades' ? 'computed_at' : 'updated_at';
      const privacyColumns =
        tableName === 'board_climbs'
          ? ', user_id TEXT, is_boardsesh_authored INTEGER DEFAULT 0, is_draft INTEGER, is_listed INTEGER'
          : '';
      const storage = artifactShape === 2 ? ', PRIMARY KEY (board_type, climb_uuid)) WITHOUT ROWID' : ')';
      database.exec(
        `CREATE TABLE ${tableName} (uuid TEXT, climb_uuid TEXT, board_type TEXT, layout_id INTEGER, ${cursorColumn} TEXT, sync_seq INTEGER${privacyColumns}${storage}`,
      );
      database
        .prepare(
          `INSERT INTO ${tableName} (uuid, climb_uuid, board_type, layout_id, ${cursorColumn}, sync_seq) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run('climb-1', 'climb-1', 'kilter', 1, WATERMARK_TIME, BigInt(SEQUENCE));
    }
    database
      .prepare('INSERT INTO snapshot_meta VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        tableName,
        1,
        BUILD_TIME,
        kind === 'catalog' ? 1 : ARTIFACT_SCHEMA_VERSION,
        kind === 'catalog' ? 1 : 2,
        WATERMARK_TIME,
        SEQUENCE,
      );
  }
  if (kind === 'main') {
    database
      .prepare('INSERT INTO snapshot_meta VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('sync_deletions', 0, BUILD_TIME, ARTIFACT_SCHEMA_VERSION, 2, WATERMARK_TIME, '0');
  }
  database.exec('COMMIT');
  if (artifactShape === 2 && kind !== 'catalog') {
    database.exec('VACUUM');
  }
  database.close();
  return readFile(filePath);
}

export async function buildSnapshotFixture(fixtureDirectory: string, artifactShape: 1 | 2 = 1) {
  const objects = new Map<string, FixtureObject>();
  const main = await sqliteFixture(fixtureDirectory, 'main', artifactShape);
  const grades = await sqliteFixture(fixtureDirectory, 'grades', artifactShape);
  const catalog = await sqliteFixture(fixtureDirectory, 'catalog');
  // A shape-1 entry says nothing about its shape, like every entry published
  // before the field existed.
  const shapeField = artifactShape === 2 ? { artifactShape: 2 } : {};
  function artifact(prefix: string, contents: Buffer, kind: 'main' | 'grades' | 'catalog'): ArtifactToVerify {
    const key = `${prefix}/${kind === 'catalog' ? '' : 'kilter/1/'}2026-10-02T00-00-00-000Z${kind === 'grades' ? '-grades' : ''}.db`;
    const contentEncoding = prefix.endsWith('/v1') ? 'identity' : 'gzip';
    const stored = contentEncoding === 'gzip' ? gzipSync(contents) : contents;
    objects.set(key, {
      contents: stored,
      contentType: 'application/x-sqlite3',
      contentEncoding,
      cacheControl: 'public, max-age=31536000, immutable',
    });
    const resolveTableNames = () => {
      if (kind === 'catalog') {
        return CATALOG_SNAPSHOT_TABLES.map(({ name }) => name);
      }
      if (kind === 'grades') {
        return ['board_climb_grades'];
      }
      return ['board_climbs', 'board_climb_stats'];
    };
    const tableNames = resolveTableNames();
    return {
      ...(kind === 'catalog' ? {} : { privacyVersion: 1 }),
      key,
      url: `${BASE}/${key}`,
      bytes: stored.length,
      uncompressedBytes: contents.length,
      contentEncoding,
      builtAt: BUILD_TIME,
      schemaVersion: kind === 'catalog' ? 1 : ARTIFACT_SCHEMA_VERSION,
      tables: Object.fromEntries(
        tableNames.map((tableName) => [
          tableName,
          kind === 'catalog'
            ? { rowCount: 1 }
            : { rowCount: 1, watermarkUpdatedAt: WATERMARK_TIME, watermarkSyncSeq: SEQUENCE },
        ]),
      ),
    };
  }
  const identity = {
    ...artifact('board-snapshots/v1', main, 'main'),
    ...shapeField,
    boardType: 'kilter',
    layoutId: 1,
  } as SnapshotManifestEntry;
  const gzip = {
    ...artifact('board-snapshots/v1-gzip', main, 'main'),
    ...shapeField,
    boardType: 'kilter',
    layoutId: 1,
    grades: artifact('board-snapshots/v1-gzip', grades, 'grades'),
  } as SnapshotManifestEntry;
  const catalogArtifact = artifact('board-snapshots/v1-catalog', catalog, 'catalog');
  const manifest = (entry: SnapshotManifestEntry): SnapshotManifest => ({
    formatVersion: 2,
    generatedAt: BUILD_TIME,
    entries: [entry],
  });
  function setManifest(prefix: string, contents: unknown) {
    objects.set(`${prefix}/manifest.json`, {
      contents: Buffer.from(JSON.stringify(contents)),
      contentType: 'application/json',
      contentEncoding: 'identity',
      cacheControl: 'public, max-age=300',
    });
  }
  setManifest('board-snapshots/v1', manifest(identity));
  setManifest('board-snapshots/v1-gzip', manifest(gzip));
  setManifest('board-snapshots/v1-catalog', { formatVersion: 1, generatedAt: BUILD_TIME, artifact: catalogArtifact });
  const publicGet = vi.fn(async (url: string, _origin?: string): Promise<Response> => {
    const key = new URL(url).pathname.slice(1);
    const object = objects.get(key);
    if (!object) {
      return new Response(null, { status: 404 });
    }
    return new Response(
      new Uint8Array(object.contentEncoding === 'gzip' ? gunzipSync(object.contents) : object.contents),
      {
        headers: {
          'Content-Type': object.contentType,
          'Content-Encoding': object.contentEncoding,
          'Cache-Control': object.cacheControl,
          'Access-Control-Allow-Origin': '*',
          'CF-Ray': 'fixture',
          'CF-Cache-Status': 'HIT',
        },
      },
    );
  });
  const report = vi.fn();
  const dependencies: VerificationDependencies = {
    async readObject(key) {
      const object = objects.get(key);
      if (!object) {
        throw new Error(`Missing S3 object: ${key}`);
      }
      return {
        body: Readable.from([object.contents]),
        contentLength: object.contents.length,
        contentType: object.contentType,
        contentEncoding: object.contentEncoding,
        cacheControl: object.cacheControl,
      };
    },
    publicGet,
    report,
    sleep: vi.fn(async () => {}),
    now: () => Date.parse('2026-10-02T00:01:00.000Z'),
  };
  return {
    objects,
    identity,
    gzip,
    catalogArtifact,
    setManifest,
    manifest,
    dependencies,
    publicGet,
    report,
    options: { expectedManifest: manifest(gzip), builtAfter: BUILD_TIME },
  };
}
