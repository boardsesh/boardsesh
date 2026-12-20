// Golden parity test — the contract keeper for the nightly board-snapshot export.
//
// It proves that a row written into a snapshot artifact by the export job
// (scripts/export-board-snapshots.ts) is byte-identical to the row a live
// `syncClimbs` / `syncClimbStats` pull would write into the on-device SQLite. If
// the two paths ever diverge (a column dropped, a timestamp shaped differently,
// an array serialized another way), a warmed-from-snapshot board would disagree
// with an incrementally-pulled one and this test fails.
//
//   Path A — the export core (`exportLayoutSnapshot`) streams Postgres → a SQLite
//            artifact file (node:sqlite).
//   Path B — the REAL resolvers feed the REAL client `pullSync` upsert path into a
//            second node:sqlite DB built from the shared client DDL.
//
// Both DBs are then read back and compared column-for-column. It also pins the
// snapshot_meta watermarks and the 30s stability-window exclusion.
//
// Every export here that names no shape builds the default, shape 2
// (`WITHOUT ROWID`, no secondary index, vacuumed), so the parity above is
// proven on the shape the fleet downloads. The last describe block holds
// shape 1 to the same rows and pins what differs between the two files.

import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseSync } from 'node:sqlite';
import {
  closeSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConnectionContext, SyncCursorInput } from '@boardsesh/shared-schema';
import type { QueryInvalidator } from '@boardsesh/offline-sync';
import {
  bootstrapScopeFromSnapshot,
  bootstrapScopeGradesFromSnapshot,
  pullSync,
  runMigrations,
  TABLE_CONFIGS,
} from '@boardsesh/offline-sync';
import { createTestDatabase } from '@boardsesh/offline-sync/testing';
// createPool is the SAME accessor runExport uses (primary-only: replica
// commit-order snapshots can omit lower-cursor rows, so the export never reads
// a replica). It GUARANTEES the drizzle wrapper is constructed before the raw
// pool is returned (packages/db/src/client/postgres.ts), so the pool used here
// carries drizzle's transparent timestamp parsers exactly like production.
import { createPool } from '@boardsesh/db/client';
import {
  boardBetaLinks,
  boardClimbAliases,
  boardClimbGrades,
  boardClimbHolds,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  playlistClimbs,
  playlistOwnership,
  playlists,
  userFavorites,
  users,
} from '@boardsesh/db/schema';
import { getQuantumSourceDiodeBindings } from '@boardsesh/board-constants/quantum';
import type { EwallsBootstrap, EwallsDelta, EwallsIdentifiedRecord } from '@boardsesh/quantum-sync';
import { db } from '../db/client';
import { getClimbByUuid } from '../db/queries/climbs/get-climb';
import { getStoredPublicBetaLinks } from '../graphql/resolvers/beta-videos/queries';
import { favoriteClimbsQuery } from '../graphql/resolvers/favorites/favorite-climbs-query';
import { playlistClimbs as queryPlaylistClimbs } from '../graphql/resolvers/playlists/queries/playlist-climbs';
import { syncQueries } from '../graphql/resolvers/sync/queries';
import { toIso } from '../graphql/resolvers/sync/row-normalize';
import { prepareEwallsCatalog, quantumCanonicalClimbUuid } from '../services/ewalls-catalog-mapping';
import { loadEwallsCatalogState } from '../services/ewalls-catalog-state';
import { importPreparedEwallsCatalog } from '../services/quantum-catalog-import';
import {
  exportLayoutSnapshot,
  selectDeletionReplayBoundary,
  vacuumArtifactFile,
  type SnapshotArtifactShape,
} from '../scripts/export-board-snapshots';

const USER_ID = 'snapshot-export-user';
const BOARD_TYPE = 'kilter';
const LAYOUT_ID = 1;
const SIZE_ID = 5;
const SCOPE_KEY = `${BOARD_TYPE}:${LAYOUT_ID}:${SIZE_ID}`;
const BUILT_AT = '2026-06-01T00:00:00.000Z';

const CLIMB_COLUMNS = TABLE_CONFIGS.board_climbs.localColumns;
const STATS_COLUMNS = TABLE_CONFIGS.board_climb_stats.localColumns;
const GRADES_COLUMNS = TABLE_CONFIGS.board_climb_grades.localColumns;

function ctx(): ConnectionContext {
  return {
    connectionId: 'snapshot-export-conn',
    isAuthenticated: true,
    userId: USER_ID,
    sessionId: null,
    controllerId: null,
    controllerApiKey: null,
  } as unknown as ConnectionContext;
}

type EmptyPage = { documents: never[]; cursor: SyncCursorInput; hasMore: false };
type ResolverResponse = Record<string, unknown>;

function assertDocumentColumns(document: unknown, columns: readonly string[]): void {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    throw new Error('Sync resolver must emit an object document');
  }
  expect(Object.keys(document).sort()).toEqual([...columns].sort());
}

// A graphqlFetch that routes the two board queries to the REAL resolvers (against
// the seeded Postgres) and serves an empty page for every other sync query and
// deletions — exactly the shape pullSync expects, so the full client upsert path
// runs unchanged.
async function graphqlFetch<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const emptyCursor: SyncCursorInput = { updatedAt: '1970-01-01T00:00:00.000Z', syncSeq: '0' };
  const resolverArgs = variables as Parameters<typeof syncQueries.syncClimbs>[1];

  if (query.includes('syncDeletions')) {
    return { syncDeletions: { deletions: [], cursor: emptyCursor, hasMore: false } } as T;
  }
  // Check stats before climbs: 'syncClimbStats' does not contain the substring
  // 'syncClimbs' (capital S after 'syncClimb'), so ordering is unambiguous.
  if (query.includes('syncClimbStats')) {
    const result = await syncQueries.syncClimbStats(undefined, resolverArgs, ctx());
    for (const document of result.documents) {
      assertDocumentColumns(document, STATS_COLUMNS);
    }
    return { syncClimbStats: result } as T;
  }
  if (query.includes('syncClimbGrades')) {
    const result = await syncQueries.syncClimbGrades(undefined, resolverArgs, ctx());
    for (const document of result.documents) {
      assertDocumentColumns(document, GRADES_COLUMNS);
    }
    return { syncClimbGrades: result } as T;
  }
  if (query.includes('syncClimbs')) {
    const result = await syncQueries.syncClimbs(undefined, resolverArgs, ctx());
    for (const document of result.documents) {
      assertDocumentColumns(document, CLIMB_COLUMNS);
    }
    return { syncClimbs: result } as T;
  }
  const fieldMatch = query.match(/\{\s*\n?\s*(sync[A-Za-z]+)\(/);
  const fieldName = fieldMatch ? fieldMatch[1] : 'unknown';
  const emptyPage: EmptyPage = { documents: [], cursor: emptyCursor, hasMore: false };
  return { [fieldName]: emptyPage } as ResolverResponse as T;
}

function noopQueryClient(): QueryInvalidator {
  return { invalidateQueries: () => {} } as unknown as QueryInvalidator;
}

async function insertClimb(values: {
  uuid: string;
  name?: string;
  description?: string | null;
  isDraft?: boolean;
  isListed?: boolean | null;
  isHidden?: boolean;
  compatibleSizeIds: number[];
  requiredSetIds?: number[] | null;
  characteristics?: string[] | null;
  frames?: string | null;
  setterId?: number | null;
  updatedAt: string;
}): Promise<void> {
  const compatible = `{${values.compatibleSizeIds.join(',')}}`;
  const requiredSetIds = values.requiredSetIds == null ? null : `{${values.requiredSetIds.join(',')}}`;
  const characteristics = values.characteristics == null ? null : `{${values.characteristics.join(',')}}`;
  await db.execute(sql`
    INSERT INTO board_climbs
      (uuid, board_type, layout_id, setter_id, name, description, is_draft, is_listed, is_hidden,
       compatible_size_ids, required_set_ids, characteristics, frames, updated_at)
    VALUES
      (${values.uuid}, ${BOARD_TYPE}, ${LAYOUT_ID}, ${values.setterId ?? null},
       ${values.name ?? null}, ${values.description ?? null}, ${values.isDraft ?? false},
       ${values.isListed ?? true}, ${values.isHidden ?? false}, ${compatible}::int[], ${requiredSetIds}::int[],
       ${characteristics}::text[], ${values.frames ?? null}, ${values.updatedAt}::timestamp)
  `);
}

async function insertStat(values: {
  climbUuid: string;
  angle: number;
  displayDifficulty?: number | null;
  ascensionistCount?: number | null;
  qualityAverage?: number | null;
  faUsername?: string | null;
  faAt?: string | null;
  updatedAt: string;
}): Promise<void> {
  await db.execute(sql`
    INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, display_difficulty, ascensionist_count,
       quality_average, fa_username, fa_at, updated_at)
    VALUES
      (${BOARD_TYPE}, ${values.climbUuid}, ${values.angle}, ${values.displayDifficulty ?? null},
       ${values.ascensionistCount ?? null}, ${values.qualityAverage ?? null},
       ${values.faUsername ?? null}, ${values.faAt ?? null}, ${values.updatedAt}::timestamp)
  `);
}

async function insertGrade(values: {
  climbUuid: string;
  angle: number;
  localGrade?: number | null;
  universalGrade?: number | null;
  gradeLow?: number | null;
  gradeHigh?: number | null;
  confidence?: string | null;
  ascensionistCount?: number | null;
  computedAt: string;
}): Promise<void> {
  // confidence / ascensionist_count / model_version / coeff_version are NOT NULL
  // in board_climb_grades (packages/db/src/schema/app/climb-grades.ts).
  await db.execute(sql`
    INSERT INTO board_climb_grades
      (board_type, climb_uuid, angle, local_grade, universal_grade, grade_low, grade_high,
       confidence, ascensionist_count, model_version, coeff_version, computed_at)
    VALUES
      (${BOARD_TYPE}, ${values.climbUuid}, ${values.angle}, ${values.localGrade ?? null},
       ${values.universalGrade ?? null}, ${values.gradeLow ?? null}, ${values.gradeHigh ?? null},
       ${values.confidence ?? 'low'}, ${values.ascensionistCount ?? 0}, 'test-model', 'test-coeff',
       ${values.computedAt}::timestamp)
  `);
}

function readArtifactTableNames(filePath: string): string[] {
  const artifactDb = new DatabaseSync(filePath);
  try {
    return (
      artifactDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((row) => row.name);
  } finally {
    artifactDb.close();
  }
}

function readArtifactMetaTableNames(filePath: string): string[] {
  const artifactDb = new DatabaseSync(filePath);
  try {
    return (
      artifactDb.prepare('SELECT table_name FROM snapshot_meta ORDER BY table_name').all() as {
        table_name: string;
      }[]
    ).map((row) => row.table_name);
  } finally {
    artifactDb.close();
  }
}

function readArtifactRows(filePath: string, table: string, columns: readonly string[]): Record<string, unknown>[] {
  const artifactDb = new DatabaseSync(filePath);
  try {
    const orderBy = table === 'board_climbs' ? 'uuid' : 'climb_uuid, angle';
    return artifactDb.prepare(`SELECT ${columns.join(', ')} FROM ${table} ORDER BY ${orderBy}`).all() as Record<
      string,
      unknown
    >[];
  } finally {
    artifactDb.close();
  }
}

function readArtifactMeta(filePath: string, table: string): Record<string, unknown> | undefined {
  const artifactDb = new DatabaseSync(filePath);
  try {
    return artifactDb.prepare('SELECT * FROM snapshot_meta WHERE table_name = ?').get(table) as
      | Record<string, unknown>
      | undefined;
  } finally {
    artifactDb.close();
  }
}

/** What distinguishes the two artifact shapes on disk. */
type ArtifactStorage = {
  /** Table name to whether it is a WITHOUT ROWID table. */
  withoutRowid: Record<string, boolean>;
  /** Every index in the file, implicit primary-key autoindexes included. */
  indexes: string[];
  quickCheck: string;
  freePages: number;
};

function readArtifactStorage(filePath: string): ArtifactStorage {
  const artifactDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    const tables = artifactDb
      .prepare("SELECT name, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' ORDER BY name")
      .all() as { name: string; wr: number }[];
    return {
      withoutRowid: Object.fromEntries(
        tables.filter((table) => !table.name.startsWith('sqlite_')).map((table) => [table.name, table.wr === 1]),
      ),
      indexes: (
        artifactDb.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all() as {
          name: string;
        }[]
      ).map((row) => row.name),
      quickCheck: (artifactDb.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check,
      freePages: (artifactDb.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count,
    };
  } finally {
    artifactDb.close();
  }
}

/**
 * How many of a table's leaf pages sit at a LOWER page number than the leaf
 * before them in key order, out of how many leaves. A vacuumed table is written
 * front to back in key order, so this is near zero; a table filled in arrival
 * order scatters its leaves and roughly a third step backwards.
 */
function leafPagesOutOfKeyOrder(filePath: string, table: string): { backwardSteps: number; leafPages: number } {
  const artifactDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    const leafPageNumbers = (
      artifactDb.prepare("SELECT pageno FROM dbstat WHERE name = ? AND pagetype = 'leaf' ORDER BY path").all(table) as {
        pageno: number;
      }[]
    ).map((row) => row.pageno);
    let backwardSteps = 0;
    for (let index = 1; index < leafPageNumbers.length; index += 1) {
      if (leafPageNumbers[index] < leafPageNumbers[index - 1]) {
        backwardSteps += 1;
      }
    }
    return { backwardSteps, leafPages: leafPageNumbers.length };
  } finally {
    artifactDb.close();
  }
}

/** The file's size after one more vacuum: equal to its current size only if it is already packed. */
function vacuumedSize(filePath: string, scratchPath: string): number {
  const artifactDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    artifactDb.prepare('VACUUM INTO ?').run(scratchPath);
  } finally {
    artifactDb.close();
  }
  return statSync(scratchPath).size;
}

/**
 * A layout big enough for storage to matter: `climbCount` climbs whose uuids
 * (md5 of a counter) are in an order unrelated to the order they are inserted
 * and streamed in, two stats rows and two grade rows each. That mismatch is the
 * production condition shape 2 exists for.
 */
async function seedShuffledLayout(climbCount: number): Promise<void> {
  await db.execute(sql`
    INSERT INTO board_climbs
      (uuid, board_type, layout_id, name, description, frames, is_draft, is_listed, compatible_size_ids, updated_at)
    SELECT md5(climb_number::text), ${BOARD_TYPE}, ${LAYOUT_ID}, 'Climb ' || climb_number,
           'Sit start, match the top. ' || climb_number, repeat('p1145r12p1146r13', 8), false, true,
           '{5,6}'::int[], '2026-05-01T00:00:00Z'::timestamp + climb_number * interval '1 second'
    FROM generate_series(1, ${climbCount}) AS climb_number
  `);
  await db.execute(sql`
    INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, display_difficulty, ascensionist_count, quality_average, fa_username, updated_at)
    SELECT ${BOARD_TYPE}, md5(climb_number::text), stat_angle, 20 + (climb_number % 10), climb_number, 2.5,
           'setter' || climb_number, '2026-05-02T00:00:00Z'::timestamp + climb_number * interval '1 second'
    FROM generate_series(1, ${climbCount}) AS climb_number
    CROSS JOIN (VALUES (40), (45)) AS angles(stat_angle)
  `);
  await db.execute(sql`
    INSERT INTO board_climb_grades
      (board_type, climb_uuid, angle, local_grade, universal_grade, grade_low, grade_high, confidence,
       ascensionist_count, model_version, coeff_version, computed_at)
    SELECT ${BOARD_TYPE}, md5(climb_number::text), grade_angle, 20.5, 19.25, 19, 22, 'high', climb_number,
           'test-model', 'test-coeff', '2026-05-03T00:00:00Z'::timestamp + climb_number * interval '1 second'
    FROM generate_series(1, ${climbCount}) AS climb_number
    CROSS JOIN (VALUES (40), (45)) AS angles(grade_angle)
  `);
}

async function exportInShape(
  artifactShape: SnapshotArtifactShape,
): Promise<{ filePath: string; gradesFilePath: string; result: Awaited<ReturnType<typeof exportLayoutSnapshot>> }> {
  const filePath = join(workDir, `shape-${artifactShape}.db`);
  const gradesFilePath = join(workDir, `shape-${artifactShape}-grades.db`);
  const result = await exportLayoutSnapshot({
    sqlClient: createPool(),
    boardType: BOARD_TYPE,
    layoutId: LAYOUT_ID,
    filePath,
    gradesFilePath,
    builtAt: BUILT_AT,
    stabilityWindowSeconds: 0,
    artifactShape,
  });
  return { filePath, gradesFilePath, result };
}

let workDir: string;

beforeEach(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'snapshot-golden-'));
  await db.execute(sql`TRUNCATE TABLE board_climbs, board_climb_stats, board_climb_grades RESTART IDENTITY CASCADE`);
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe('board-snapshot export ↔ live pull parity', () => {
  it('models a long-running delete older than the stability window and fails closed without activity visibility', () => {
    const boundary = selectDeletionReplayBoundary({
      artifactBuiltAt: '2026-06-01T11:59:50.000Z',
      exportTransactionStartedAt: '2026-06-01T12:00:00.000Z',
      // This DELETE began two minutes before the export. Its deleted_at can be
      // older than the ordinary 30-second stability boundary even though its
      // uncommitted row remains visible in the artifact snapshot.
      oldestActiveTransactionStartedAt: '2026-06-01T11:58:00.000Z',
      stabilityWindowSeconds: 30,
      visibilityEstablished: true,
    });
    expect(boundary).toBe('2026-06-01T11:58:00.000Z');

    expect(
      selectDeletionReplayBoundary({
        artifactBuiltAt: '2026-06-01T11:59:50.000Z',
        exportTransactionStartedAt: '2026-06-01T12:00:00.000Z',
        oldestActiveTransactionStartedAt: null,
        stabilityWindowSeconds: 30,
        visibilityEstablished: false,
      }),
    ).toBeNull();

    expect(
      selectDeletionReplayBoundary({
        artifactBuiltAt: new Date('invalid'),
        exportTransactionStartedAt: '2026-06-01T12:00:00.000Z',
        oldestActiveTransactionStartedAt: null,
        stabilityWindowSeconds: 30,
        visibilityEstablished: true,
      }),
    ).toBeNull();
  });

  it('samples an open delete transaction before fixing the artifact snapshot', async () => {
    await insertClimb({ uuid: 'open-delete', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });

    let releaseDeleteTransaction = (): void => {};
    const deleteTransactionRelease = new Promise<void>((resolve) => {
      releaseDeleteTransaction = resolve;
    });
    let resolveDeleteStarted!: (startedAt: string) => void;
    let rejectDeleteStarted!: (error: unknown) => void;
    const deleteStarted = new Promise<string>((resolve, reject) => {
      resolveDeleteStarted = resolve;
      rejectDeleteStarted = reject;
    });
    const deleteTransaction = createPool()
      .begin(async (transaction) => {
        await transaction.unsafe('DELETE FROM board_climbs WHERE uuid = $1', ['open-delete']);
        const startRows = await transaction.unsafe('SELECT transaction_timestamp() AS xact_start');
        const startRow = startRows[0] as unknown as { xact_start: unknown };
        resolveDeleteStarted(new Date(Date.parse(toIso(startRow.xact_start))).toISOString());
        await deleteTransactionRelease;
      })
      .catch((error: unknown) => {
        rejectDeleteStarted(error);
        throw error;
      });

    const deleteStartedAt = await deleteStarted;
    const builtAtRow = (await db.execute(sql`SELECT clock_timestamp() AS built_at`))[0] as { built_at: unknown };
    const artifactBuiltAt = toIso(builtAtRow.built_at);
    const filePath = join(workDir, 'open-delete-artifact.db');
    let replayBoundary: string | null = null;
    try {
      const result = await exportLayoutSnapshot({
        sqlClient: createPool(),
        boardType: BOARD_TYPE,
        layoutId: LAYOUT_ID,
        filePath,
        builtAt: artifactBuiltAt,
        stabilityWindowSeconds: 0,
      });

      // The uncommitted DELETE is invisible to the RR snapshot, so the row is
      // present in the artifact. The replay boundary must reach back to its
      // transaction start to catch the tombstone after commit. An older visible
      // peer transaction can safely move that boundary further back.
      expect(readArtifactRows(filePath, 'board_climbs', ['uuid'])).toEqual([{ uuid: 'open-delete' }]);
      const rawReplayBoundary = readArtifactMeta(filePath, 'sync_deletions')?.watermark_updated_at;
      replayBoundary = typeof rawReplayBoundary === 'string' ? rawReplayBoundary : null;
      expect(replayBoundary).not.toBeNull();
      expect(Date.parse(replayBoundary ?? '')).toBeLessThanOrEqual(Date.parse(deleteStartedAt));
      expect(result.deletionsReplayFrom).toBe(replayBoundary);
      expect(result.deletionsReplayFallbackReason).toBeNull();
    } finally {
      releaseDeleteTransaction();
      await deleteTransaction;
    }

    const tombstone = (
      await db.execute(sql`
        SELECT deleted_at
        FROM sync_deletions
        WHERE table_name = 'board_climbs' AND record_id = 'open-delete'
        ORDER BY id DESC
        LIMIT 1
      `)
    )[0] as { deleted_at: unknown };
    expect(Date.parse(replayBoundary ?? '')).toBeLessThanOrEqual(Date.parse(toIso(tombstone.deleted_at)));
  });

  it('produces byte-identical board_climbs / board_climb_stats rows via the export core and the real resolver pull', async () => {
    // Tricky shapes: booleans, int[] and text[] arrays, NULLs in arrays/text,
    // fractional-second timestamps, multi-angle stats, and a climb with no stats.
    await insertClimb({
      uuid: 'c1',
      name: 'Crimp Master',
      isHidden: true,
      description: 'a real description',
      isDraft: false,
      isListed: true,
      setterId: 42,
      compatibleSizeIds: [5, 6],
      requiredSetIds: [10, 20],
      characteristics: ['crimpy', 'powerful'],
      frames: 'p1145r12p1146r13',
      updatedAt: '2026-05-01T00:00:00Z',
    });
    // Unlisted, not a draft: a draft is in neither path (drafts-owner-only-sync.test.ts).
    await insertClimb({
      uuid: 'c2',
      name: 'Unlisted Problem',
      description: null,
      isDraft: false,
      isListed: false,
      compatibleSizeIds: [5],
      requiredSetIds: null,
      characteristics: null,
      frames: null,
      updatedAt: '2026-05-01T00:00:01.5Z', // fractional seconds
    });
    await insertClimb({
      uuid: 'c3',
      name: 'Über Sloper ✦',
      compatibleSizeIds: [5, 7],
      requiredSetIds: [10],
      characteristics: ['slopey'],
      frames: 'p900r15',
      updatedAt: '2026-05-02T09:30:00Z',
    });

    await insertStat({
      climbUuid: 'c1',
      angle: 40,
      displayDifficulty: 21.5,
      ascensionistCount: 1234,
      qualityAverage: 4.6,
      faUsername: 'setterfa',
      faAt: '2023-01-01T00:00:00Z',
      updatedAt: '2026-05-01T00:00:00Z',
    });
    await insertStat({
      climbUuid: 'c1',
      angle: 50,
      displayDifficulty: 24.0,
      ascensionistCount: 88,
      qualityAverage: null,
      faUsername: null,
      faAt: null,
      updatedAt: '2026-05-01T00:00:30Z',
    });
    await insertStat({
      climbUuid: 'c2',
      angle: 40,
      displayDifficulty: null,
      ascensionistCount: null,
      updatedAt: '2026-05-01T00:00:02Z',
    });
    // c3 deliberately has no stats — the stats table must still round-trip cleanly.

    // --- Path A: export core → SQLite artifact ---
    const filePath = join(workDir, 'artifact.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0, // match the resolvers' test window so row sets align
    });
    const artifactClimbs = readArtifactRows(filePath, 'board_climbs', CLIMB_COLUMNS);
    const artifactStats = readArtifactRows(filePath, 'board_climb_stats', STATS_COLUMNS);

    // --- Path B: real resolvers → real client upsert ---
    const clientDb = createTestDatabase();
    await runMigrations(clientDb);
    await pullSync(clientDb, noopQueryClient(), graphqlFetch, { enabledBoards: [SCOPE_KEY] });
    const pulledClimbs = await clientDb.getAllAsync<Record<string, unknown>>(
      `SELECT ${CLIMB_COLUMNS.join(', ')} FROM board_climbs ORDER BY uuid`,
    );
    const pulledStats = await clientDb.getAllAsync<Record<string, unknown>>(
      `SELECT ${STATS_COLUMNS.join(', ')} FROM board_climb_stats ORDER BY climb_uuid, angle`,
    );

    // The export and the live pull must agree exactly.
    expect(artifactClimbs).toEqual(pulledClimbs);
    expect(artifactStats).toEqual(pulledStats);

    // Sanity: they actually carry the seeded data (not both empty).
    expect(artifactClimbs.map((row) => row.uuid)).toEqual(['c1', 'c2', 'c3']);
    expect(artifactStats).toHaveLength(3);
    // Spot-check the tricky coercions landed as the manifest dictates.
    const c1 = artifactClimbs.find((row) => row.uuid === 'c1')!;
    expect(c1.is_draft).toBe(0);
    expect(c1.is_listed).toBe(1);
    expect(c1.is_hidden).toBe(1);
    expect(artifactClimbs.find((row) => row.uuid === 'c2')?.is_hidden).toBe(0);
    expect(c1.compatible_size_ids).toBe(JSON.stringify([5, 6]));
    expect(c1.characteristics).toBe(JSON.stringify(['crimpy', 'powerful']));
    expect(c1.updated_at).toBe('2026-05-01T00:00:00Z');
    const c2 = artifactClimbs.find((row) => row.uuid === 'c2')!;
    expect(c2.characteristics).toBeNull();
    expect(c2.updated_at).toBe('2026-05-01T00:00:01.5Z');
  });

  it('withholds authored climbs, FA names and grades from immutable public artifacts', async () => {
    await db.execute(
      sql`INSERT INTO users (id, name, email) VALUES (${USER_ID}, 'Private author', 'snapshot-private@example.test') ON CONFLICT DO NOTHING`,
    );
    await insertClimb({ uuid: 'imported-catalog', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertClimb({ uuid: 'authored-private', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await db.execute(sql`UPDATE board_climbs SET user_id = ${USER_ID} WHERE uuid = 'authored-private'`);
    await insertClimb({ uuid: 'deleted-public', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await db.execute(sql`UPDATE board_climbs SET is_boardsesh_authored = true WHERE uuid = 'deleted-public'`);
    await insertStat({
      climbUuid: 'imported-catalog',
      angle: 40,
      faUsername: 'Manufacturer FA',
      updatedAt: '2026-05-01T00:00:00Z',
    });
    await insertStat({
      climbUuid: 'authored-private',
      angle: 40,
      faUsername: 'Private author',
      updatedAt: '2026-05-01T00:00:00Z',
    });
    await insertGrade({ climbUuid: 'authored-private', angle: 40, computedAt: '2026-05-01T00:00:00Z' });
    const filePath = join(workDir, 'privacy-artifact.db');
    const gradesFilePath = join(workDir, 'privacy-grades.db');
    const result = await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });
    expect(readArtifactRows(filePath, 'board_climbs', CLIMB_COLUMNS).map((row) => row.uuid)).toEqual([
      'imported-catalog',
    ]);
    expect(readArtifactRows(filePath, 'board_climb_stats', STATS_COLUMNS).map((row) => row.fa_username)).toEqual([
      'Manufacturer FA',
    ]);
    expect(result.grades).toBeUndefined();
  });

  it('redacts withdrawn Quantum routes in a live delta and excludes their references from public snapshots', async () => {
    const boardType = 'quantum';
    const layoutId = 9101;
    const accountId = 'synthetic-catalogue';
    const previousAt = '2026-05-05T12:00:00.000Z';
    const withdrawnAt = '2026-05-06T12:00:00.000Z';
    const restoredAt = '2026-05-07T12:00:00.000Z';
    const previousId = '11111111-1111-4111-8111-111111111111';
    const retainedId = '22222222-2222-4222-8222-222222222222';
    const disabledId = '33333333-3333-4333-8333-333333333333';
    const unknownId = '44444444-4444-4444-8444-444444444444';
    const formerUuid = quantumCanonicalClimbUuid(layoutId, previousId);
    const retainedUuid = quantumCanonicalClimbUuid(layoutId, retainedId);
    const tickUuid = 'retained-quantum-tick';
    const [binding] = getQuantumSourceDiodeBindings(layoutId, 9203)!;
    const diode = { id: binding.diodeUuid, autocadId: binding.autocadId, profile: { marker: 'PRIVATE_DIODE_PROFILE' } };
    const changes = { upsert: [], deleted: [] };
    const account = {
      ascents: { ...changes, upsert: [{ id: 'PRIVATE_ASCENT_PROFILE' }] },
      favorites: changes,
      projects: changes,
    };
    const scope = (forcedType: string) => ({ board: '', forcedType });
    const approved = (id: string) => ({
      id,
      name: id === previousId ? 'Withdrawn public route' : 'Retained public route',
      type: 'small',
      disabled: false,
      grade: '[19]',
      angle: 35,
      ascents: 28,
      rating: 4.5,
      createdAt: previousAt,
      updatedAt: previousAt,
      lights: [{ diodeId: binding.diodeUuid, step: 1 }],
    });
    const unpublished = (id: string, disabled: unknown) => ({
      id,
      disabled,
      name: 'PRIVATE_WRONG_ROUTE',
      type: 'unsupported',
      lights: [{ diode: { id: 'PRIVATE_UNVERIFIED_ROUTE' }, step: 99 }],
    });
    async function apply(
      forcedType: string,
      checkpoint: string,
      baseCheckpoint: string | null,
      upsert: EwallsIdentifiedRecord[],
      importedAt: string,
    ) {
      const fields = { scope: scope(forcedType), checkpoint, routes: { ...changes, upsert }, account, diodes: [diode] };
      const batch: EwallsBootstrap | EwallsDelta =
        baseCheckpoint === null
          ? { ...fields, kind: 'bootstrap', baseCheckpoint }
          : { ...fields, kind: 'delta', baseCheckpoint };
      const now = () => new Date(importedAt);
      await importPreparedEwallsCatalog(
        {
          batch,
          ...prepareEwallsCatalog(batch, undefined, now()),
          upstreamAccountId: accountId,
          expectedCheckpoint: baseCheckpoint,
        },
        { now },
      );
    }
    await apply(
      'big',
      'xl bootstrap',
      null,
      [
        approved(previousId),
        approved(retainedId),
        { ...unpublished(disabledId, 1), updatedAt: withdrawnAt },
        unpublished(unknownId, undefined),
      ],
      previousAt,
    );
    await apply(
      'medium',
      'l bootstrap',
      null,
      [approved(previousId), approved(retainedId), approved(disabledId)],
      previousAt,
    );
    expect(await db.select({ uuid: boardClimbs.uuid }).from(boardClimbs)).toEqual(
      expect.arrayContaining([{ uuid: formerUuid }, { uuid: retainedUuid }]),
    );
    expect(await db.select().from(boardClimbs)).toHaveLength(2);
    const catalogState = await loadEwallsCatalogState(db, scope('big'), accountId);
    expect(catalogState?.diodes).toEqual([{ id: binding.diodeUuid, autocadId: binding.autocadId }]);
    expect(catalogState?.visibilityWithdrawals).toEqual({ [disabledId]: withdrawnAt, [unknownId]: previousAt });
    expect(JSON.stringify(catalogState)).not.toContain('PRIVATE_');

    await db
      .insert(users)
      .values({ id: USER_ID, name: 'Tick owner', email: 'snapshot-test-quantum-account@example.test' })
      .onConflictDoNothing();
    await db.insert(boardseshTicks).values({
      uuid: tickUuid,
      userId: USER_ID,
      boardType,
      climbUuid: formerUuid,
      angle: 35,
      status: 'send',
      climbedAt: previousAt,
    });
    await db
      .insert(boardBetaLinks)
      .values({ boardType, climbUuid: formerUuid, link: 'https://example.test/quantum-beta', isListed: true });
    await db.insert(boardClimbGrades).values(
      [formerUuid, retainedUuid].map((climbUuid) => ({
        boardType,
        climbUuid,
        angle: 35,
        localGrade: 20,
        confidence: 'provisional',
        modelVersion: 'test-model',
        coeffVersion: 'test-coeff',
        computedAt: previousAt,
      })),
    );
    await db
      .update(boardClimbStats)
      .set({
        upstreamAscensionistCount: 26,
        upstreamQualityAverage: 4.5,
        ascensionistCount: 27,
        boardseshAscensionistCount: 1,
        boardseshQualitySum: 3,
        boardseshQualityCount: 1,
        updatedAt: new Date(previousAt),
      })
      .where(eq(boardClimbStats.climbUuid, formerUuid));
    const detail = (uuid: string) =>
      getClimbByUuid({ board_name: boardType, layout_id: layoutId, size_id: 9203, angle: 35, climb_uuid: uuid });
    expect(await detail(previousId)).toMatchObject({ controllerRouteUuid: previousId });
    expect((await getStoredPublicBetaLinks(boardType, formerUuid)).links).toHaveLength(1);
    const playlistUuid = 'quantum-withdrawal-favorites';
    const [playlist] = await db
      .insert(playlists)
      .values({
        uuid: playlistUuid,
        boardType,
        layoutId,
        name: 'Quantum saved routes',
        isPublic: true,
      })
      .returning({ id: playlists.id });
    await db.insert(playlistOwnership).values({ playlistId: playlist.id, userId: USER_ID, role: 'owner' });
    await db.insert(playlistClimbs).values(
      [formerUuid, retainedUuid].map((climbUuid, position) => ({
        playlistId: playlist.id,
        climbUuid,
        position,
        angle: 35,
      })),
    );
    await db.insert(userFavorites).values(
      [formerUuid, retainedUuid].map((climbUuid) => ({
        userId: USER_ID,
        boardName: boardType,
        climbUuid,
        angle: 35,
      })),
    );
    const scoped = { boardName: boardType, layoutId, sizeId: 9203, setIds: '1', angle: 35, pageSize: 1 };
    const favoritesPage = () => favoriteClimbsQuery.userFavoriteClimbs(undefined, { input: scoped }, ctx());
    expect(await favoritesPage()).toMatchObject({ totalCount: 2, hasMore: true });

    const clientDb = createTestDatabase(join(workDir, 'quantum-client.db'));
    try {
      await runMigrations(clientDb);
      const fetchWithDeletions = async <T>(query: string, variables?: Record<string, unknown>): Promise<T> => {
        if (query.includes('syncDeletions')) {
          const args = variables as Parameters<typeof syncQueries.syncDeletions>[1];
          return { syncDeletions: await syncQueries.syncDeletions(undefined, args, ctx()) } as T;
        }
        return graphqlFetch<T>(query, variables);
      };
      const pull = () =>
        pullSync(clientDb, noopQueryClient(), fetchWithDeletions, { enabledBoards: ['quantum:9101:9203'] });
      await pull();
      expect(
        await clientDb.getFirstAsync('SELECT controller_route_uuid FROM board_climbs WHERE uuid = ?', [formerUuid]),
      ).toEqual({ controller_route_uuid: previousId });
      expect(
        await clientDb.getFirstAsync('SELECT ascensionist_count FROM board_climb_stats WHERE climb_uuid = ?', [
          formerUuid,
        ]),
      ).toEqual({ ascensionist_count: 27 });
      expect(
        await clientDb.getFirstAsync('SELECT local_grade FROM board_climb_grades WHERE climb_uuid = ?', [formerUuid]),
        'the initial public grade is mirrored',
      ).toEqual({ local_grade: 20 });
      await clientDb.runAsync(
        "INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, angle, status) VALUES (?, 'quantum', ?, 35, 'send')",
        [tickUuid, formerUuid],
      );
      const oldClimbArtifact = join(workDir, 'quantum-old-artifact.db');
      const oldGradesArtifact = join(workDir, 'quantum-old-grades.db');
      await exportLayoutSnapshot({
        sqlClient: createPool(),
        boardType,
        layoutId,
        filePath: oldClimbArtifact,
        gradesFilePath: oldGradesArtifact,
        builtAt: '2026-05-06T00:00:00.000Z',
        stabilityWindowSeconds: 0,
      });

      await apply(
        'big',
        'xl withdrawal',
        'xl bootstrap',
        [{ ...approved(previousId), name: 'Source route without holds', lights: [], updatedAt: withdrawnAt }],
        withdrawnAt,
      );
      await apply('medium', 'l stale active', 'l bootstrap', [approved(previousId)], '2026-05-06T12:30:00.000Z');
      await apply(
        'medium',
        'l equal active',
        'l stale active',
        [{ ...approved(previousId), updatedAt: withdrawnAt }],
        '2026-05-06T13:00:00.000Z',
      );
      await apply(
        'medium',
        'l undated active',
        'l equal active',
        [{ ...approved(previousId), updatedAt: undefined }],
        '2026-05-06T14:00:00.000Z',
      );
      expect((await loadEwallsCatalogState(db, scope('medium'), accountId))?.routeIds).toEqual([retainedId]);
      for (const sizeId of [9201, 9202, 9203]) {
        const args = {
          boardType,
          layoutId,
          sizeId,
          cursor: { updatedAt: previousAt, syncSeq: '99999999' },
          limit: 100,
        };
        const page = await syncQueries.syncClimbs(undefined, args, ctx());
        expect(page.documents).toEqual([
          expect.objectContaining({
            uuid: formerUuid,
            is_listed: false,
            is_hidden: true,
            name: '',
            frames: null,
            controller_route_uuid: null,
            compatible_size_ids: null,
          }),
        ]);
      }
      expect(await detail(previousId)).toBeNull();
      expect(await detail(formerUuid)).toBeNull();
      expect((await getStoredPublicBetaLinks(boardType, formerUuid)).links).toEqual([]);
      const savedPage = {
        totalCount: 1,
        hasMore: false,
        climbs: [expect.objectContaining({ uuid: retainedUuid, controllerRouteUuid: retainedId })],
      };
      await expect(favoritesPage()).resolves.toMatchObject(savedPage);
      for (const options of [{ pageSize: 1 }, scoped]) {
        await expect(
          queryPlaylistClimbs(undefined, { input: { playlistId: playlistUuid, ...options } }, ctx()),
        ).resolves.toMatchObject(savedPage);
      }
      expect(
        await db.select().from(boardClimbAliases).where(eq(boardClimbAliases.canonicalUuid, formerUuid)),
      ).toHaveLength(2);
      expect(await db.select().from(boardClimbHolds).where(eq(boardClimbHolds.climbUuid, formerUuid))).toHaveLength(1);
      expect(await db.select().from(boardseshTicks).where(eq(boardseshTicks.uuid, tickUuid))).toMatchObject([
        { climbUuid: formerUuid },
      ]);
      expect(await db.select().from(boardClimbStats).where(eq(boardClimbStats.climbUuid, formerUuid))).toMatchObject([
        {
          upstreamAscensionistCount: null,
          upstreamQualityAverage: null,
          ascensionistCount: 1,
          qualityAverage: 3,
        },
      ]);
      expect(await db.select().from(boardClimbs).where(eq(boardClimbs.uuid, formerUuid))).toMatchObject([
        {
          controllerRouteUuid: previousId,
          name: 'Withdrawn public route',
          isListed: false,
        },
      ]);

      await pull();
      // Opening a second size can re-import the previous immutable artifact
      // before its delta. It must leave the first size's retirement in place.
      const secondScope = { boardType, layoutId, sizeId: 9202 };
      const scopeKey = 'quantum:9101:9202';
      await bootstrapScopeFromSnapshot({ db: clientDb, scope: secondScope, scopeKey, filePath: oldClimbArtifact });
      await bootstrapScopeGradesFromSnapshot({
        db: clientDb,
        scope: secondScope,
        scopeKey,
        filePath: oldGradesArtifact,
      });
      expect(
        await clientDb.getFirstAsync(
          'SELECT name, frames, controller_route_uuid, is_listed FROM board_climbs WHERE uuid = ?',
          [formerUuid],
        ),
      ).toEqual({ name: '', frames: null, controller_route_uuid: null, is_listed: 0 });
      expect(
        await clientDb.getFirstAsync('SELECT climb_uuid FROM board_climb_stats WHERE climb_uuid = ?', [formerUuid]),
      ).toBeNull();
      expect(
        await clientDb.getFirstAsync('SELECT climb_uuid FROM board_climb_grades WHERE climb_uuid = ?', [formerUuid]),
      ).toBeNull();
      expect(await clientDb.getFirstAsync('SELECT climb_uuid FROM boardsesh_ticks WHERE uuid = ?', [tickUuid])).toEqual(
        { climb_uuid: formerUuid },
      );

      const filePath = join(workDir, 'quantum-artifact.db');
      const gradesFilePath = join(workDir, 'quantum-grades.db');
      await exportLayoutSnapshot({
        sqlClient: createPool(),
        boardType,
        layoutId,
        filePath,
        gradesFilePath,
        builtAt: BUILT_AT,
        stabilityWindowSeconds: 0,
      });
      expect(readArtifactRows(filePath, 'board_climbs', CLIMB_COLUMNS)).toEqual([
        expect.objectContaining({
          uuid: retainedUuid,
          controller_route_uuid: retainedId,
        }),
      ]);
      expect(readArtifactRows(filePath, 'board_climb_stats', STATS_COLUMNS)).toEqual([
        expect.objectContaining({ climb_uuid: retainedUuid }),
      ]);
      expect(readArtifactRows(gradesFilePath, 'board_climb_grades', GRADES_COLUMNS)).toEqual([
        expect.objectContaining({ climb_uuid: retainedUuid }),
      ]);

      await apply(
        'medium',
        'l newly public',
        'l undated active',
        [{ ...approved(previousId), updatedAt: restoredAt, name: 'Restored public title', grade: '[26]' }],
        restoredAt,
      );
      await apply(
        'big',
        'xl stale metadata',
        'xl withdrawal',
        [{ ...approved(previousId), updatedAt: '2026-05-06T18:00:00.000Z', name: 'Older public title', grade: '[15]' }],
        '2026-05-08T12:00:00.000Z',
      );
      await apply(
        'big',
        'xl duplicate revision',
        'xl stale metadata',
        [{ ...approved(previousId), updatedAt: restoredAt, name: 'Conflicting duplicate title', grade: '[14]' }],
        '2026-05-09T12:00:00.000Z',
      );
      await apply(
        'big',
        'xl stale withdrawal',
        'xl duplicate revision',
        [{ ...unpublished(previousId, true), updatedAt: withdrawnAt }],
        '2026-05-10T12:00:00.000Z',
      );
      expect((await loadEwallsCatalogState(db, scope('big'), accountId))?.routeIds).toContain(previousId);
      expect(await db.select().from(boardClimbs).where(eq(boardClimbs.uuid, formerUuid))).toMatchObject([
        {
          name: 'Restored public title',
          isListed: true,
          sourceMetadata: { updatedAt: restoredAt },
        },
      ]);
      expect(await db.select().from(boardClimbStats).where(eq(boardClimbStats.climbUuid, formerUuid))).toMatchObject([
        { displayDifficulty: 28, ascensionistCount: 1 },
      ]);
      await pull();
      expect(
        await clientDb.getFirstAsync('SELECT controller_route_uuid FROM board_climbs WHERE uuid = ?', [formerUuid]),
      ).toEqual({ controller_route_uuid: previousId });
      expect(
        await clientDb.getFirstAsync('SELECT ascensionist_count FROM board_climb_stats WHERE climb_uuid = ?', [
          formerUuid,
        ]),
      ).toEqual({ ascensionist_count: 1 });
      expect(
        await clientDb.getFirstAsync('SELECT local_grade FROM board_climb_grades WHERE climb_uuid = ?', [formerUuid]),
        'the restored grade is mirrored again',
      ).toEqual({ local_grade: 20 });
    } finally {
      clientDb.close();
      await db
        .delete(boardBetaLinks)
        .where(and(eq(boardBetaLinks.boardType, boardType), eq(boardBetaLinks.climbUuid, formerUuid)));
      await db.delete(boardseshTicks).where(eq(boardseshTicks.uuid, tickUuid));
      await db
        .delete(userFavorites)
        .where(and(eq(userFavorites.userId, USER_ID), eq(userFavorites.boardName, boardType)));
      await db.delete(playlists).where(eq(playlists.id, playlist.id));
    }
  });

  it('records snapshot_meta watermarks equal to the max keyset cursor of the exported rows', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertClimb({ uuid: 'c2', compatibleSizeIds: [5], updatedAt: '2026-05-02T09:30:00Z' });
    await insertStat({ climbUuid: 'c1', angle: 40, updatedAt: '2026-05-01T00:00:00Z' });
    await insertStat({ climbUuid: 'c2', angle: 40, updatedAt: '2026-05-03T00:00:00Z' });

    const filePath = join(workDir, 'artifact.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    // Expected watermark = the greatest (updated_at, sync_seq) among the scoped rows.
    const climbWatermarkRow = (
      await db.execute(sql`
        SELECT updated_at, sync_seq FROM board_climbs
        WHERE board_type = ${BOARD_TYPE} AND layout_id = ${LAYOUT_ID}
        ORDER BY updated_at DESC, sync_seq DESC LIMIT 1
      `)
    )[0] as { updated_at: unknown; sync_seq: unknown };
    const statsWatermarkRow = (
      await db.execute(sql`
        SELECT s.updated_at, s.sync_seq FROM board_climb_stats s
        WHERE s.board_type = ${BOARD_TYPE}
          AND EXISTS (SELECT 1 FROM board_climbs bc WHERE bc.uuid = s.climb_uuid AND bc.layout_id = ${LAYOUT_ID})
        ORDER BY s.updated_at DESC, s.sync_seq DESC LIMIT 1
      `)
    )[0] as { updated_at: unknown; sync_seq: unknown };

    const climbMeta = readArtifactMeta(filePath, 'board_climbs')!;
    expect(climbMeta.row_count).toBe(2);
    expect(climbMeta.watermark_updated_at).toBe(toIso(climbWatermarkRow.updated_at));
    expect(climbMeta.watermark_sync_seq).toBe(String(climbWatermarkRow.sync_seq));
    expect(climbMeta.schema_version).toBeGreaterThanOrEqual(1);
    expect(climbMeta.format_version).toBe(2);

    const statsMeta = readArtifactMeta(filePath, 'board_climb_stats')!;
    expect(statsMeta.row_count).toBe(2);
    expect(statsMeta.watermark_updated_at).toBe(toIso(statsWatermarkRow.updated_at));
    expect(statsMeta.watermark_sync_seq).toBe(String(statsWatermarkRow.sync_seq));
  });

  it('derives the in-stream watermark exactly: sub-second precision, trailing zeros and sync_seq ties', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertClimb({ uuid: 'c2', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    // Explicit sync_seq values so heap (stream) order disagrees with keyset
    // order. The winner is streamed FIRST; a later row ties it on the timestamp
    // with a lower seq; another later row has a higher seq but an earlier
    // timestamp that renders WITHOUT a fraction, so a string compare of the ISO
    // forms ('…00Z' > '…00.5Z') would pick it.
    const statRows: Array<{ climbUuid: string; angle: number; updatedAt: string; syncSeq: number }> = [
      { climbUuid: 'c1', angle: 40, updatedAt: '2026-05-03 00:00:00.500000', syncSeq: 900 },
      { climbUuid: 'c1', angle: 45, updatedAt: '2026-05-03 00:00:00.5', syncSeq: 100 },
      { climbUuid: 'c2', angle: 40, updatedAt: '2026-05-03 00:00:00', syncSeq: 5000 },
      { climbUuid: 'c2', angle: 45, updatedAt: '2026-05-02 23:59:59.999999', syncSeq: 6000 },
    ];
    for (const statRow of statRows) {
      await db.execute(sql`
        INSERT INTO board_climb_stats (board_type, climb_uuid, angle, updated_at, sync_seq)
        VALUES (${BOARD_TYPE}, ${statRow.climbUuid}, ${statRow.angle}, ${statRow.updatedAt}::timestamp, ${statRow.syncSeq})
      `);
    }

    const filePath = join(workDir, 'artifact-precision.db');
    const result = await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    const expected = (
      await db.execute(sql`
        SELECT updated_at, sync_seq FROM board_climb_stats
        WHERE board_type = ${BOARD_TYPE}
        ORDER BY updated_at DESC, sync_seq DESC LIMIT 1
      `)
    )[0] as { updated_at: unknown; sync_seq: unknown };
    expect(String(expected.sync_seq)).toBe('900');

    const statsMeta = readArtifactMeta(filePath, 'board_climb_stats')!;
    expect(statsMeta.row_count).toBe(4);
    expect(statsMeta.watermark_updated_at).toBe(toIso(expected.updated_at));
    expect(statsMeta.watermark_updated_at).toBe('2026-05-03T00:00:00.5Z');
    expect(statsMeta.watermark_sync_seq).toBe('900');
    expect(result.tables.board_climb_stats).toEqual({
      rowCount: 4,
      watermarkUpdatedAt: '2026-05-03T00:00:00.5Z',
      watermarkSyncSeq: '900',
    });
    // The helper column that orders the watermark never reaches the artifact.
    const artifactDb = new DatabaseSync(filePath);
    try {
      const statsColumns = (artifactDb.prepare('PRAGMA table_info(board_climb_stats)').all() as { name: string }[]).map(
        (column) => column.name,
      );
      expect(statsColumns).not.toContain('watermark_cursor_micros');
    } finally {
      artifactDb.close();
    }
  });

  it('records a deletion replay boundary from the export transaction clock minus the stability window', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    const stabilityWindowSeconds = 30;
    const beforeRow = (
      await db.execute(sql`
        SELECT
          clock_timestamp() AS built_at,
          clock_timestamp() - (${stabilityWindowSeconds} * INTERVAL '1 second') AS replay_from
      `)
    )[0] as { built_at: unknown; replay_from: unknown };
    const artifactBuiltAt = toIso(beforeRow.built_at);

    const filePath = join(workDir, 'artifact-deletion-replay.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: artifactBuiltAt,
      stabilityWindowSeconds,
    });

    const afterRow = (
      await db.execute(sql`
        SELECT clock_timestamp() - (${stabilityWindowSeconds} * INTERVAL '1 second') AS replay_from
      `)
    )[0] as { replay_from: unknown };
    const deletionMeta = readArtifactMeta(filePath, 'sync_deletions')!;
    const replayFromMs = Date.parse(String(deletionMeta.watermark_updated_at));

    expect(replayFromMs).toBeGreaterThanOrEqual(Date.parse(toIso(beforeRow.replay_from)));
    expect(replayFromMs).toBeLessThanOrEqual(Date.parse(toIso(afterRow.replay_from)));
    expect(deletionMeta).toMatchObject({
      table_name: 'sync_deletions',
      watermark_sync_seq: '0',
      row_count: 0,
      built_at: artifactBuiltAt,
      schema_version: expect.any(Number),
      format_version: 2,
    });
  });

  it('excludes a row inside the stability window from both the artifact and its watermark', async () => {
    // Old rows are well outside any window; the recent row is inside a 30s window.
    await insertClimb({ uuid: 'old-1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertClimb({ uuid: 'old-2', compatibleSizeIds: [5], updatedAt: '2026-05-02T00:00:00Z' });
    // updated_at = now() → inside a 30s stability window.
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, compatible_size_ids, updated_at)
      VALUES ('recent', ${BOARD_TYPE}, ${LAYOUT_ID}, '{5}'::int[], now())
    `);

    const filePath = join(workDir, 'artifact.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 30,
    });

    const artifactClimbs = readArtifactRows(filePath, 'board_climbs', ['uuid']);
    const uuids = artifactClimbs.map((row) => row.uuid);
    expect(uuids).toEqual(['old-1', 'old-2']); // 'recent' excluded
    expect(uuids).not.toContain('recent');

    // The watermark stops at the newest STABLE row, never covering the excluded one.
    const stableWatermarkRow = (
      await db.execute(sql`
        SELECT sync_seq FROM board_climbs
        WHERE board_type = ${BOARD_TYPE} AND layout_id = ${LAYOUT_ID} AND uuid = 'old-2'
      `)
    )[0] as { sync_seq: unknown };
    const recentRow = (await db.execute(sql`SELECT sync_seq FROM board_climbs WHERE uuid = 'recent'`))[0] as {
      sync_seq: unknown;
    };

    const climbMeta = readArtifactMeta(filePath, 'board_climbs')!;
    expect(climbMeta.row_count).toBe(2);
    expect(climbMeta.watermark_sync_seq).toBe(String(stableWatermarkRow.sync_seq));
    expect(Number(climbMeta.watermark_sync_seq)).toBeLessThan(Number(recentRow.sync_seq));
  });
});

// The SEPARATE per-layout grades artifact (issue #4310). Boardsesh grades are
// the one per-board table the whole-layout artifact never carried, so every
// Kilter/Tension download paid hundreds of serial authenticated GraphQL pages
// for them — which is why a MoonBoard layout of the same byte size finishes
// roughly six times faster.
describe('board_climb_grades snapshot artifact', () => {
  it('produces byte-identical grade rows via the export core and the real syncClimbGrades pull', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertClimb({ uuid: 'c2', compatibleSizeIds: [5, 7], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({
      climbUuid: 'c1',
      angle: 40,
      localGrade: 21.5,
      universalGrade: 19.25,
      gradeLow: 20,
      gradeHigh: 23,
      confidence: 'high',
      ascensionistCount: 1234,
      computedAt: '2026-05-01T00:00:00Z',
    });
    await insertGrade({
      climbUuid: 'c1',
      angle: 50,
      localGrade: null,
      universalGrade: null,
      confidence: 'low',
      ascensionistCount: 0,
      computedAt: '2026-05-01T00:00:01.5Z', // fractional seconds
    });
    await insertGrade({ climbUuid: 'c2', angle: 40, localGrade: 15, computedAt: '2026-05-02T09:30:00Z' });

    const filePath = join(workDir, 'artifact.db');
    const gradesFilePath = join(workDir, 'artifact-grades.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });
    const artifactGrades = readArtifactRows(gradesFilePath, 'board_climb_grades', GRADES_COLUMNS);

    const clientDb = createTestDatabase();
    await runMigrations(clientDb);
    await pullSync(clientDb, noopQueryClient(), graphqlFetch, { enabledBoards: [SCOPE_KEY] });
    const pulledGrades = await clientDb.getAllAsync<Record<string, unknown>>(
      `SELECT ${GRADES_COLUMNS.join(', ')} FROM board_climb_grades ORDER BY climb_uuid, angle`,
    );

    expect(artifactGrades).toEqual(pulledGrades);
    expect(artifactGrades).toHaveLength(3);
  });

  it('adds deletion replay metadata without changing the whole-layout data tables', async () => {
    // Every already-shipped binary queries its two required snapshot_meta rows
    // by name rather than requiring an exact row count. The metadata-only
    // sync_deletions row is therefore ignored by old clients, while the file's
    // actual board data tables remain byte-compatible.
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });

    const filePath = join(workDir, 'artifact.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      gradesFilePath: join(workDir, 'artifact-grades.db'),
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    expect(readArtifactMetaTableNames(filePath)).toEqual(['board_climb_stats', 'board_climbs', 'sync_deletions']);
    // The exact data-table list every shipped binary depends on. The device-derived
    // holds index (DEVICE_ONLY_TABLES) must never appear here.
    expect(readArtifactTableNames(filePath)).toEqual(['board_climb_stats', 'board_climbs', 'snapshot_meta']);
    expect(readArtifactTableNames(filePath)).not.toContain('board_climb_grades');
    expect(readArtifactTableNames(filePath)).not.toContain('sync_deletions');
  });

  it('surfaces a bounded fallback reason when a second observer connection is unavailable', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });

    const primaryPool = createPool();
    const singleConnectionObserverView = new Proxy(primaryPool, {
      get(target, property) {
        if (property === 'options') {
          return { ...target.options, max: 1 };
        }
        return Reflect.get(target, property, target);
      },
    });
    const filePath = join(workDir, 'observer-fallback-artifact.db');
    const result = await exportLayoutSnapshot({
      sqlClient: singleConnectionObserverView,
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    expect(result.deletionsReplayFrom).toBeNull();
    expect(result.deletionsReplayFallbackReason).toBe('observer-pool-capacity');
    expect(readArtifactMetaTableNames(filePath)).toEqual(['board_climb_stats', 'board_climbs']);
  });

  it('carries ONLY board_climb_grades and its own one-row snapshot_meta', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });

    const gradesFilePath = join(workDir, 'artifact-grades.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    const tables = readArtifactTableNames(gradesFilePath);
    expect(tables).toContain('board_climb_grades');
    expect(tables).not.toContain('board_climbs');
    expect(tables).not.toContain('board_climb_stats');
    expect(readArtifactMetaTableNames(gradesFilePath)).toEqual(['board_climb_grades']);
  });

  it('cursors the grades watermark on computed_at, not updated_at (the column grades do not have)', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 50, localGrade: 22, computedAt: '2026-05-04T00:00:00Z' });

    const gradesFilePath = join(workDir, 'artifact-grades.db');
    const result = await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    const latest = (
      await db.execute(sql`
        SELECT computed_at, sync_seq FROM board_climb_grades
        WHERE board_type = ${BOARD_TYPE}
        ORDER BY computed_at DESC, sync_seq DESC LIMIT 1
      `)
    )[0] as { computed_at: unknown; sync_seq: unknown };

    const meta = readArtifactMeta(gradesFilePath, 'board_climb_grades')!;
    expect(meta.row_count).toBe(2);
    expect(meta.watermark_updated_at).toBe(toIso(latest.computed_at));
    expect(meta.watermark_sync_seq).toBe(String(latest.sync_seq));
    expect(result.grades?.tables.board_climb_grades.rowCount).toBe(2);
  });

  it('excludes a grade inside the stability window from the artifact AND its watermark', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });
    await db.execute(sql`
      INSERT INTO board_climb_grades
        (board_type, climb_uuid, angle, local_grade, confidence, model_version, coeff_version, computed_at)
      VALUES (${BOARD_TYPE}, 'c1', 50, 22, 'low', 'test-model', 'test-coeff', now())
    `);

    const gradesFilePath = join(workDir, 'artifact-grades.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 30,
    });

    const angles = readArtifactRows(gradesFilePath, 'board_climb_grades', ['angle']).map((row) => row.angle);
    expect(angles).toEqual([40]);
    const meta = readArtifactMeta(gradesFilePath, 'board_climb_grades')!;
    expect(meta.row_count).toBe(1);
  });

  it('scopes grades to the layout’s climbs — a grade for another layout never lands', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, compatible_size_ids, updated_at)
      VALUES ('other-layout', ${BOARD_TYPE}, 99, '{5}'::int[], '2026-05-01T00:00:00Z'::timestamp)
    `);
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'other-layout', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });

    const gradesFilePath = join(workDir, 'artifact-grades.db');
    await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      gradesFilePath,
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    const uuids = readArtifactRows(gradesFilePath, 'board_climb_grades', ['climb_uuid']).map((row) => row.climb_uuid);
    expect(uuids).toEqual(['c1']);
  });

  it('publishes NO grades result for a layout with zero grade rows (every MoonBoard layout)', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });

    const result = await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      gradesFilePath: join(workDir, 'artifact-grades.db'),
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    expect(result.grades).toBeUndefined();
  });

  it('omits grades entirely when no gradesFilePath is requested (the identity rollback pass)', async () => {
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    await insertGrade({ climbUuid: 'c1', angle: 40, localGrade: 20, computedAt: '2026-05-01T00:00:00Z' });

    const result = await exportLayoutSnapshot({
      sqlClient: createPool(),
      boardType: BOARD_TYPE,
      layoutId: LAYOUT_ID,
      filePath: join(workDir, 'artifact.db'),
      builtAt: BUILT_AT,
      stabilityWindowSeconds: 0,
    });

    expect(result.grades).toBeUndefined();
  });
});

// The two artifact shapes (SnapshotArtifactShape). Same rows, same snapshot_meta,
// different storage: shape 2 is `WITHOUT ROWID` with no secondary index, and
// vacuumed so the file is packed and in primary-key order.
describe('artifact shapes', () => {
  const CLIMB_COUNT = 1500;
  const SECONDARY_INDEXES = ['idx_climbs_search', 'idx_stats_difficulty', 'idx_stats_lookup'];
  const DATA_META_COLUMNS = [
    'table_name',
    'watermark_updated_at',
    'watermark_sync_seq',
    'row_count',
    'built_at',
    'schema_version',
    'format_version',
  ];

  it('carries identical rows and identical data-table snapshot_meta in both shapes', async () => {
    await seedShuffledLayout(CLIMB_COUNT);
    const shape1 = await exportInShape(1);
    const shape2 = await exportInShape(2);

    const shape2Climbs = readArtifactRows(shape2.filePath, 'board_climbs', CLIMB_COLUMNS);
    const shape2Stats = readArtifactRows(shape2.filePath, 'board_climb_stats', STATS_COLUMNS);
    const shape2Grades = readArtifactRows(shape2.gradesFilePath, 'board_climb_grades', GRADES_COLUMNS);
    expect(shape2Climbs).toEqual(readArtifactRows(shape1.filePath, 'board_climbs', CLIMB_COLUMNS));
    expect(shape2Stats).toEqual(readArtifactRows(shape1.filePath, 'board_climb_stats', STATS_COLUMNS));
    expect(shape2Grades).toEqual(readArtifactRows(shape1.gradesFilePath, 'board_climb_grades', GRADES_COLUMNS));
    expect(shape2Climbs).toHaveLength(CLIMB_COUNT);
    expect(shape2Stats).toHaveLength(CLIMB_COUNT * 2);
    expect(shape2Grades).toHaveLength(CLIMB_COUNT * 2);

    // snapshot_meta is what the client verifies before it imports a row. The
    // sync_deletions row is left out: its boundary is each export
    // transaction's own clock, so two exports never share it.
    for (const [shape1Path, shape2Path, table] of [
      [shape1.filePath, shape2.filePath, 'board_climbs'],
      [shape1.filePath, shape2.filePath, 'board_climb_stats'],
      [shape1.gradesFilePath, shape2.gradesFilePath, 'board_climb_grades'],
    ]) {
      const shape2Meta = readArtifactMeta(shape2Path, table);
      expect(Object.keys(shape2Meta ?? {})).toEqual(DATA_META_COLUMNS);
      expect(shape2Meta).toEqual(readArtifactMeta(shape1Path, table));
    }
    expect(shape2.result.tables).toEqual(shape1.result.tables);
    expect(shape2.result.grades?.tables).toEqual(shape1.result.grades?.tables);
    expect(readArtifactMetaTableNames(shape2.filePath)).toEqual(readArtifactMetaTableNames(shape1.filePath));
  });

  it('stores shape 2 WITHOUT ROWID with no secondary index, and shape 1 exactly as before', async () => {
    await seedShuffledLayout(50);
    const shape1 = await exportInShape(1);
    const shape2 = await exportInShape(2);

    expect(readArtifactStorage(shape2.filePath)).toEqual({
      withoutRowid: { board_climb_stats: true, board_climbs: true, snapshot_meta: false },
      indexes: ['sqlite_autoindex_snapshot_meta_1'],
      quickCheck: 'ok',
      freePages: 0,
    });
    expect(readArtifactStorage(shape2.gradesFilePath)).toEqual({
      withoutRowid: { board_climb_grades: true, snapshot_meta: false },
      indexes: ['sqlite_autoindex_snapshot_meta_1'],
      quickCheck: 'ok',
      freePages: 0,
    });

    expect(readArtifactStorage(shape1.filePath)).toEqual({
      withoutRowid: { board_climb_stats: false, board_climbs: false, snapshot_meta: false },
      indexes: [
        ...SECONDARY_INDEXES,
        'sqlite_autoindex_board_climb_stats_1',
        'sqlite_autoindex_board_climbs_1',
        'sqlite_autoindex_snapshot_meta_1',
      ],
      quickCheck: 'ok',
      freePages: 0,
    });
    expect(readArtifactStorage(shape1.gradesFilePath).withoutRowid).toEqual({
      board_climb_grades: false,
      snapshot_meta: false,
    });

    expect(shape2.result.artifactShape).toBe(2);
    expect(shape2.result.vacuumMs).toEqual(expect.any(Number));
    expect(shape1.result.artifactShape).toBe(1);
    // Shape 1 has no vacuum step at all, not a fast one.
    expect(shape1.result.vacuumMs).toBeNull();
  });

  it('leaves a shape-2 file packed and in primary-key order, where shape 1 is neither', async () => {
    await seedShuffledLayout(CLIMB_COUNT);
    const shape1 = await exportInShape(1);
    const shape2 = await exportInShape(2);

    // Packed: vacuuming it again cannot make it smaller.
    for (const artifactPath of [shape2.filePath, shape2.gradesFilePath]) {
      expect(vacuumedSize(artifactPath, `${artifactPath}.again`)).toBe(statSync(artifactPath).size);
    }

    // In key order on disk: walking a table by key reads its pages front to
    // back. SQLite renumbers sibling pages when it rebalances, so a handful of
    // leaves may still sit one step out; 2% is far below the unvacuumed third.
    for (const [artifactPath, table] of [
      [shape2.filePath, 'board_climbs'],
      [shape2.filePath, 'board_climb_stats'],
      [shape2.gradesFilePath, 'board_climb_grades'],
    ]) {
      const { backwardSteps, leafPages } = leafPagesOutOfKeyOrder(artifactPath, table);
      expect(leafPages, table).toBeGreaterThan(10);
      expect(backwardSteps / leafPages, table).toBeLessThan(0.02);
    }

    // What that order replaces. Shape 1's primary-key index is filled in the
    // order rows arrive, and md5 uuids arrive in no key order at all, so its
    // leaves are allocated wherever the last split happened to land.
    const shape1KeyIndex = leafPagesOutOfKeyOrder(shape1.filePath, 'sqlite_autoindex_board_climb_stats_1');
    expect(shape1KeyIndex.backwardSteps).toBeGreaterThan(0);

    // And the bytes: no index b-trees and no slack. The real layouts save about
    // a quarter; this fixture's rows are small, so its indexes weigh more.
    expect(statSync(shape2.filePath).size).toBeLessThan(statSync(shape1.filePath).size * 0.85);
    expect(statSync(shape2.gradesFilePath).size).toBeLessThan(statSync(shape1.gradesFilePath).size * 0.85);
  });

  it('leaves nothing but the artifacts in the work directory', async () => {
    await seedShuffledLayout(50);
    const shape2 = await exportInShape(2);

    // No `.packed` sibling from the vacuum, no rollback journal.
    expect(readdirSync(workDir).sort()).toEqual(
      [shape2.filePath, shape2.gradesFilePath].map((artifactPath) => artifactPath.slice(workDir.length + 1)).sort(),
    );
  });

  it('clears what a failed vacuum left behind before it vacuums again', async () => {
    // A vacuum that dies without cleaning up (the process killed mid-copy) leaves
    // a packed copy, and perhaps its journal, beside the artifact. VACUUM INTO
    // refuses to write over an existing file, so the next attempt has to clear
    // them first or it can never succeed at that path.
    await seedShuffledLayout(50);
    for (const artifactName of ['shape-2.db', 'shape-2-grades.db']) {
      writeFileSync(join(workDir, `${artifactName}.packed`), 'half a packed copy');
      writeFileSync(join(workDir, `${artifactName}.packed-journal`), 'and its journal');
    }

    const shape2 = await exportInShape(2);

    expect(readdirSync(workDir).sort()).toEqual(['shape-2-grades.db', 'shape-2.db']);
    expect(readArtifactStorage(shape2.filePath).quickCheck).toBe('ok');
    expect(readArtifactRows(shape2.filePath, 'board_climbs', ['uuid'])).toHaveLength(50);
    expect(readArtifactRows(shape2.gradesFilePath, 'board_climb_grades', ['climb_uuid'])).toHaveLength(100);
  });

  it('a vacuum that fails part-way throws, leaves the unpacked file as it was and nothing beside it', async () => {
    // The failure that matters in production is the scratch volume filling up
    // while two copies of a layout exist. That cannot be staged here, so this
    // breaks the vacuum another way: one page of the built file is overwritten,
    // and the copy stops when it reaches it, with the packed file already begun.
    await seedShuffledLayout(CLIMB_COUNT);
    const shape2 = await exportInShape(2);
    const pageSize = 4096;
    const damagedPage = Math.floor(statSync(shape2.filePath).size / pageSize) - 3;
    const artifactFile = openSync(shape2.filePath, 'r+');
    writeSync(artifactFile, Buffer.alloc(pageSize, 0xff), 0, pageSize, damagedPage * pageSize);
    closeSync(artifactFile);
    const bytesBefore = readFileSync(shape2.filePath);

    expect(() => vacuumArtifactFile(shape2.filePath)).toThrow(/malformed/);

    // No half-written `.packed` file and no journal: both would otherwise sit in
    // the scratch directory for the rest of the run, on a volume that may be full.
    expect(readdirSync(workDir).sort()).toEqual(['shape-2-grades.db', 'shape-2.db']);
    // The original is what the caller reports as failed and deletes. It was not
    // replaced by a partial copy.
    expect(readFileSync(shape2.filePath).equals(bytesBefore)).toBe(true);
  });

  it('skips the vacuum for a grades file that will never be published', async () => {
    // No grade rows: the grades file exists on disk but the result omits it, so
    // it is deleted by the caller and there is nothing to pack.
    await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });
    const shape2 = await exportInShape(2);

    expect(shape2.result.grades).toBeUndefined();
    expect(readArtifactStorage(shape2.filePath).withoutRowid.board_climbs).toBe(true);
    expect(readdirSync(workDir).some((fileName) => fileName.endsWith('.packed'))).toBe(false);
  });

  describe('SNAPSHOT_ARTIFACT_SHAPE', () => {
    const originalValue = process.env.SNAPSHOT_ARTIFACT_SHAPE;
    afterEach(() => {
      if (originalValue === undefined) {
        delete process.env.SNAPSHOT_ARTIFACT_SHAPE;
      } else {
        process.env.SNAPSHOT_ARTIFACT_SHAPE = originalValue;
      }
    });

    async function exportWithConfiguredShape(fileName: string): Promise<string> {
      const filePath = join(workDir, fileName);
      await exportLayoutSnapshot({
        sqlClient: createPool(),
        boardType: BOARD_TYPE,
        layoutId: LAYOUT_ID,
        filePath,
        builtAt: BUILT_AT,
        stabilityWindowSeconds: 0,
      });
      return filePath;
    }

    it('builds shape 2 when unset and rolls the build back to shape 1 when set to 1', async () => {
      await insertClimb({ uuid: 'c1', compatibleSizeIds: [5], updatedAt: '2026-05-01T00:00:00Z' });

      delete process.env.SNAPSHOT_ARTIFACT_SHAPE;
      const defaultStorage = readArtifactStorage(await exportWithConfiguredShape('default.db'));
      expect(defaultStorage.withoutRowid.board_climbs).toBe(true);
      expect(defaultStorage.indexes).toEqual(['sqlite_autoindex_snapshot_meta_1']);

      process.env.SNAPSHOT_ARTIFACT_SHAPE = '1';
      const rolledBackStorage = readArtifactStorage(await exportWithConfiguredShape('rolled-back.db'));
      expect(rolledBackStorage.withoutRowid.board_climbs).toBe(false);
      for (const indexName of SECONDARY_INDEXES) {
        expect(rolledBackStorage.indexes).toContain(indexName);
      }
    });

    it('refuses an unknown value before it creates a file', async () => {
      process.env.SNAPSHOT_ARTIFACT_SHAPE = '3';

      await expect(exportWithConfiguredShape('typo.db')).rejects.toThrow(/SNAPSHOT_ARTIFACT_SHAPE must be 1 or 2/);
      expect(readdirSync(workDir)).toEqual([]);
    });
  });
});
