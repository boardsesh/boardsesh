import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../../db/migrations';
import { __resetDrainerStateForTests, beginGlobalPurge } from '../../mutation-queue/drainer';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import {
  DELETIONS_CHECKPOINT_KEY,
  getCheckpoint,
  getCheckpointKey,
  isScopeDownloadComplete,
  setCheckpoint,
  SNAPSHOT_SUPPLEMENT_START,
} from '../checkpoints';
import { pullSync } from '../pull-client';
import { bootstrapScopeFromSnapshot, isBootstrapDone, type SnapshotSource } from '../snapshot-bootstrap';
import { SNAPSHOT_MANIFEST_FORMAT_VERSION } from '../snapshot-manifest';
import { buildArtifact, buildGradesArtifact } from './snapshot-artifact-fixtures';

const scope = { boardType: 'kilter', layoutId: 1, sizeId: 5 };
const scopeKey = 'kilter:1:5';
const viewerUserId = 'climber';
const cursor = { updatedAt: '2026-05-01T00:00:00.000Z', syncSeq: '500' };
const builtAt = '2026-06-01T00:00:00.000Z';
const climbsKey = getCheckpointKey('board_climbs', scopeKey);
const gradesKey = getCheckpointKey('board_climb_grades', scopeKey);
const table = { watermarkUpdatedAt: cursor.updatedAt, watermarkSyncSeq: cursor.syncSeq, rowCount: 1 };

let directory: string;
let db: TestSqliteDb;

function layoutFile() {
  return join(directory, 'layout.db');
}

function createSource() {
  const artifact = {
    builtAt,
    privacyVersion: 1,
    contentEncoding: 'identity',
    bytes: 4096,
    schemaVersion: LATEST_SCHEMA_VERSION,
  } as const;
  return {
    fetchManifest: async () => ({
      formatVersion: SNAPSHOT_MANIFEST_FORMAT_VERSION,
      generatedAt: builtAt,
      entries: [
        {
          ...artifact,
          boardType: scope.boardType,
          layoutId: scope.layoutId,
          key: 'layout.db',
          url: 'https://example.test/layout.db',
          tables: { board_climbs: table, board_climb_stats: table },
          grades: {
            ...artifact,
            key: 'grades.db',
            url: 'https://example.test/grades.db',
            tables: { board_climb_grades: table },
          },
        },
      ],
    }),
    downloadArtifact: vi.fn(async () => ({ filePath: layoutFile() })),
    downloadGradesArtifact: vi.fn(async () => ({ filePath: join(directory, 'grades.db') })),
    deleteArtifact: vi.fn(async () => {}),
  } satisfies SnapshotSource;
}

function makeFetch() {
  const gradeRequests: Record<string, unknown>[] = [];
  async function fetch<Result>(query: string, variables: Record<string, unknown> = {}): Promise<Result> {
    const field = query.match(/\{\s*(sync\w+)\(/)?.[1];
    if (!field) {
      throw new Error('Unexpected sync query');
    }
    if (field === 'syncClimbGrades') {
      gradeRequests.push(variables);
    }
    const rows = field === 'syncDeletions' ? { deletions: [] } : { documents: [] };
    return { [field]: { ...rows, cursor: variables.cursor ?? SNAPSHOT_SUPPLEMENT_START, hasMore: false } } as Result;
  }
  return { gradeRequests, fetch };
}

beforeEach(async () => {
  __resetDrainerStateForTests();
  directory = mkdtempSync(join(tmpdir(), 'snapshot-grades-recovery-'));
  db = createTestDatabase(join(directory, 'client.db'));
  await runMigrations(db);
  buildArtifact({
    filePath: layoutFile(),
    climbs: [{ uuid: 'crimp', compatibleSizeIds: [5] }],
    stats: [{ climbUuid: 'crimp' }],
    climbsWatermark: cursor,
    statsWatermark: cursor,
  });
  buildGradesArtifact({
    filePath: join(directory, 'grades.db'),
    grades: [{ climbUuid: 'crimp' }],
    watermark: cursor,
  });
});

afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
  __resetDrainerStateForTests();
});

describe('interrupted layout to grades handoff', () => {
  it.each(['start marker', 'layout transfer', 'retrofit manifest', 'grades transfer'])(
    'keeps received files and defers new transfers when Wi-Fi drops during the %s',
    async (handoff) => {
      const snapshotSource = createSource();
      const { fetch, gradeRequests } = makeFetch();
      const onSnapshotBootstrapError = vi.fn();
      const onScopeDownloadLifecycle = vi.fn();
      const onScopeDownloadComplete = vi.fn();
      let metered = false;
      if (handoff === 'retrofit manifest') {
        await bootstrapScopeFromSnapshot({
          db,
          scope,
          scopeKey,
          filePath: layoutFile(),
          replayFromEpoch: true,
          snapshotSupplementViewerId: viewerUserId,
          recordBootstrap: { healed: false },
        });
        const fetchManifest = snapshotSource.fetchManifest;
        vi.spyOn(snapshotSource, 'fetchManifest').mockImplementationOnce(async () => {
          const manifest = await fetchManifest();
          metered = true;
          return manifest;
        });
      }
      if (handoff === 'layout transfer') {
        snapshotSource.downloadArtifact.mockImplementationOnce(async () => {
          metered = true;
          return { filePath: layoutFile() };
        });
      }
      if (handoff === 'grades transfer') {
        snapshotSource.downloadGradesArtifact.mockImplementationOnce(async () => {
          metered = true;
          return { filePath: join(directory, 'grades.db') };
        });
      }
      const queryClient = { invalidateQueries: vi.fn() };
      const options = {
        enabledBoards: [scopeKey],
        viewerUserId,
        snapshotSource,
        onSnapshotBootstrapError,
        onScopeDownloadLifecycle,
        onScopeDownloadComplete,
        getScopeDownloadContext: () => ({ requestId: 'automatic', attemptId: '1' }),
        shouldDeferDownload: () => metered,
        onScopeDownloadStart: () => {
          if (handoff === 'start marker') {
            metered = true;
          }
        },
      };
      await pullSync(db, queryClient, fetch, options);
      expect(snapshotSource.downloadArtifact).toHaveBeenCalledTimes(
        handoff === 'layout transfer' || handoff === 'grades transfer' ? 1 : 0,
      );
      expect(snapshotSource.downloadGradesArtifact).toHaveBeenCalledTimes(handoff === 'grades transfer' ? 1 : 0);
      expect(await isBootstrapDone(db, scopeKey)).toBe(handoff !== 'start marker');
      expect((await getCheckpoint(db, gradesKey)) !== null).toBe(handoff === 'grades transfer');
      expect(gradeRequests).toHaveLength(0);
      expect(onSnapshotBootstrapError).not.toHaveBeenCalled();
      expect(onScopeDownloadLifecycle).toHaveBeenCalledWith(
        expect.objectContaining({ state: 'deferred', reason: 'metered' }),
      );
      expect(await isScopeDownloadComplete(db, scopeKey)).toBe(false);

      metered = false;
      await pullSync(db, queryClient, fetch, options);
      expect(snapshotSource.downloadArtifact).toHaveBeenCalledTimes(handoff === 'retrofit manifest' ? 0 : 1);
      expect(snapshotSource.downloadGradesArtifact).toHaveBeenCalledTimes(1);
      expect(await isScopeDownloadComplete(db, scopeKey)).toBe(true);
      expect(onScopeDownloadComplete).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['same viewer', 'another viewer', 'different export', 'legacy checkpoint', 'inconsistent cursor'])(
    'supplements grades only for a verified matching layout after relaunch (%s)',
    async (scenario) => {
      await bootstrapScopeFromSnapshot({
        db,
        scope,
        scopeKey,
        filePath: layoutFile(),
        replayFromEpoch: true,
        snapshotSupplementViewerId: viewerUserId,
        recordBootstrap: { healed: false },
      });
      if (scenario === 'legacy checkpoint' || scenario === 'different export' || scenario === 'inconsistent cursor') {
        const saved = await getCheckpoint(db, climbsKey);
        if (!saved?.snapshotSupplement) {
          throw new Error('expected a pending layout supplement');
        }
        const pending = { ...saved.snapshotSupplement };
        if (scenario === 'inconsistent cursor') {
          pending.climbWatermark = { ...cursor, syncSeq: '501' };
        } else {
          pending.artifactBuiltAt = scenario === 'different export' ? '2026-05-31T00:00:00.000Z' : undefined;
        }
        await setCheckpoint(db, climbsKey, { ...saved, snapshotSupplement: pending });
      }
      db.close();
      db = createTestDatabase(join(directory, 'client.db'));
      const { fetch, gradeRequests } = makeFetch();
      const snapshotSource = createSource();
      await pullSync(db, { invalidateQueries: vi.fn() }, fetch, {
        enabledBoards: [scopeKey],
        viewerUserId: scenario === 'another viewer' ? 'other' : viewerUserId,
        snapshotSource,
      });
      expect(snapshotSource.downloadArtifact).not.toHaveBeenCalled();
      expect(snapshotSource.downloadGradesArtifact).toHaveBeenCalledTimes(1);
      expect(gradeRequests[0].cursor).toEqual(SNAPSHOT_SUPPLEMENT_START);
      if (scenario === 'same viewer') {
        expect(gradeRequests[0].audience).toBe('SNAPSHOT_SUPPLEMENTAL');
        expect(gradeRequests[1].cursor).toEqual(cursor);
      } else {
        expect(gradeRequests[0].audience).toBeUndefined();
        expect(gradeRequests).toHaveLength(1);
      }
    },
  );

  it('cannot commit a checkpoint without the layout marker or deletion rewind', async () => {
    const deletions = { updatedAt: builtAt, syncSeq: '5' };
    await setCheckpoint(db, DELETIONS_CHECKPOINT_KEY, deletions);
    await db.execAsync(`CREATE TRIGGER fail_layout_marker BEFORE INSERT ON sync_meta
      WHEN NEW.key = 'bootstrap-done:kilter:1:5'
      BEGIN SELECT RAISE(ABORT, 'marker interrupted'); END;`);
    await expect(
      bootstrapScopeFromSnapshot({
        db,
        scope,
        scopeKey,
        filePath: layoutFile(),
        recordBootstrap: { healed: false },
      }),
    ).rejects.toThrow('marker interrupted');
    expect(await getCheckpoint(db, climbsKey)).toBeNull();
    expect(await getCheckpoint(db, getCheckpointKey('board_climb_stats', scopeKey))).toBeNull();
    expect(await getCheckpoint(db, DELETIONS_CHECKPOINT_KEY)).toEqual(deletions);
    expect(await isBootstrapDone(db, scopeKey)).toBe(false);
    expect(await isScopeDownloadComplete(db, scopeKey)).toBe(false);
  });

  it('resumes after both transfers and a committed layout, then reports availability once', async () => {
    const snapshotSource = createSource();
    const { fetch, gradeRequests } = makeFetch();
    const onScopeDownloadComplete = vi.fn();
    const onScopeDownloadLifecycle = vi.fn();
    let attempt = 0;
    const options = {
      enabledBoards: [scopeKey],
      viewerUserId,
      snapshotSource,
      onScopeDownloadComplete,
      onScopeDownloadLifecycle,
      getScopeDownloadContext: () => ({ requestId: 'same-request', attemptId: String(++attempt) }),
    };
    const queryClient = { invalidateQueries: vi.fn() };
    const exec = db.execAsync.bind(db);
    vi.spyOn(db, 'execAsync').mockImplementation(async (statement) => {
      // A compaction stops the pull at the end of the layout transaction.
      if (statement === 'DETACH DATABASE bs_snapshot') {
        beginGlobalPurge('compaction');
      }
      return exec(statement);
    });
    await pullSync(db, queryClient, fetch, options);
    expect(snapshotSource.downloadGradesArtifact).toHaveBeenCalledTimes(1);
    expect(await getCheckpoint(db, climbsKey)).toBeTruthy();
    expect(await getCheckpoint(db, gradesKey)).toBeNull();
    expect(await isScopeDownloadComplete(db, scopeKey)).toBe(false);
    expect(onScopeDownloadComplete).not.toHaveBeenCalled();

    db.close();
    db = createTestDatabase(join(directory, 'client.db'));
    await pullSync(db, queryClient, fetch, options);
    expect(snapshotSource.downloadArtifact).toHaveBeenCalledTimes(1);
    expect(gradeRequests).toEqual([
      expect.objectContaining({ audience: 'SNAPSHOT_SUPPLEMENTAL', snapshotClimbWatermark: cursor }),
      expect.objectContaining({ cursor }),
    ]);
    expect(await getCheckpoint(db, gradesKey)).toEqual(cursor);
    expect(await db.getAllAsync(`SELECT uuid FROM board_climbs JOIN board_climb_grades ON uuid=climb_uuid`)).toEqual([
      { uuid: 'crimp' },
    ]);
    expect(await isScopeDownloadComplete(db, scopeKey)).toBe(true);
    expect(onScopeDownloadComplete).toHaveBeenCalledTimes(1);
    expect(
      onScopeDownloadLifecycle.mock.calls.flatMap(([event]) => (event.state === 'completed' ? [event] : [])),
    ).toEqual([
      {
        scopeKey,
        state: 'completed',
        completionSource: 'download',
        context: { requestId: 'same-request', attemptId: '2' },
      },
    ]);
  });
});
