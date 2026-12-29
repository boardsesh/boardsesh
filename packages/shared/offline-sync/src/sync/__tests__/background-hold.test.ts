// A background hold end to end: a board download the climber started keeps
// ingesting while the OS keeps the process alive, and stops cleanly when that
// ends. FILE-backed, so each transaction runs on its own connection as on a phone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { QueryInvalidator } from '../../database';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../../db/migrations';
import { setBackgroundHold } from '../../mutation-queue/background-guard';
import {
  __resetDrainerStateForTests,
  beginScopePurge,
  setBackgrounded,
  setSigningOut,
} from '../../mutation-queue/drainer';
import { ensureMutationQueueTable } from '../../mutation-queue/schema';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { EMPTY_BOOTSTRAP_RETRY_STATE, readBootstrapRetryState } from '../bootstrap-retry';
import { getCheckpoint, getCheckpointKey, isScopeDownloadComplete } from '../checkpoints';
import { pullSync, type SyncOptions, type SyncProgress } from '../pull-client';
import { isBootstrapDone, type SnapshotSource } from '../snapshot-bootstrap';
import type { SnapshotManifestEntry } from '../snapshot-manifest';
import { buildArtifact, buildGradesArtifact, type Cursor } from './snapshot-artifact-fixtures';

const HELD = 'kilter:1:5';
const OTHER = 'tension:11:8';
const BUILT_AT = '2026-06-01T00:00:00.000Z';
const WATERMARK: Cursor = { updatedAt: '2026-05-02T00:00:00.000Z', syncSeq: '20' };
const EPOCH: Cursor = { updatedAt: '1970-01-01T00:00:00.000Z', syncSeq: '0' };

type Page = { documents: Record<string, unknown>[]; cursor: Cursor; hasMore: boolean };

let workDir: string;
let db: TestSqliteDb;

/** Every resolver at its tail, unless `page` answers for that query and board. */
function makeFetch(page: (queryName: string, boardType: unknown, call: number) => Page | null = () => null) {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const fetch = async <Result>(query: string, variables?: Record<string, unknown>): Promise<Result> => {
    const queryName = query.match(/\{\s*(sync[A-Za-z]+)\(/)?.[1] ?? 'unknown';
    const boardType = variables?.boardType;
    const label = typeof boardType === 'string' ? `${queryName}:${boardType}` : queryName;
    calls.push(label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    if (queryName === 'syncDeletions') {
      return { syncDeletions: { deletions: [], cursor: EPOCH, hasMore: false } } as Result;
    }
    const answer = page(queryName, boardType, counts.get(label) ?? 1);
    return { [queryName]: answer ?? { documents: [], cursor: variables?.cursor ?? EPOCH, hasMore: false } } as Result;
  };
  return { fetch, calls };
}

function climbPage(uuid: string, syncSeq: number, hasMore: boolean): Page {
  const updatedAt = '2026-05-01T00:00:00.000Z';
  return {
    documents: [
      { uuid, board_type: 'kilter', layout_id: 1, name: uuid, updated_at: updatedAt, sync_seq: syncSeq, is_listed: 1 },
    ],
    cursor: { updatedAt, syncSeq: String(syncSeq) },
    hasMore,
  };
}

function makeEntry(boardType: string, layoutId: number): SnapshotManifestEntry {
  const table = { watermarkUpdatedAt: WATERMARK.updatedAt, watermarkSyncSeq: WATERMARK.syncSeq, rowCount: 1 };
  const file = { contentEncoding: 'gzip', builtAt: BUILT_AT, schemaVersion: LATEST_SCHEMA_VERSION } as const;
  const key = `${boardType}/${layoutId}`;
  return {
    ...file,
    boardType,
    layoutId,
    key: `${key}.db`,
    url: `https://example.test/${key}.db`,
    bytes: 4096,
    tables: { board_climbs: table, board_climb_stats: table },
    grades: {
      ...file,
      key: `${key}-grades.db`,
      url: `https://example.test/${key}-grades.db`,
      bytes: 1024,
      tables: { board_climb_grades: table },
    },
  } as SnapshotManifestEntry;
}

/** A retaining source over real artifacts; `during` runs while a layout's transfer is in flight. */
function makeSource(during: (boardType: string) => void = () => {}) {
  const retained = new Set<string>();
  const released: { filePath: string; imported: boolean }[] = [];
  const downloads: { boardType: string; reused: boolean }[] = [];
  for (const [boardType, layoutId, sizeId] of [
    ['kilter', 1, 5],
    ['tension', 11, 8],
  ] as const) {
    const climbUuid = `${boardType}-climb`;
    buildArtifact({
      filePath: join(workDir, `${boardType}.db`),
      climbs: [{ uuid: climbUuid, boardType, layoutId, compatibleSizeIds: [sizeId] }],
      stats: [{ climbUuid, boardType }],
      climbsWatermark: WATERMARK,
      statsWatermark: WATERMARK,
    });
    buildGradesArtifact({
      filePath: join(workDir, `${boardType}-grades.db`),
      grades: [{ climbUuid, boardType }],
      watermark: WATERMARK,
    });
  }
  const source: SnapshotSource = {
    fetchManifest: vi.fn(async () => ({
      formatVersion: 2,
      generatedAt: BUILT_AT,
      entries: [makeEntry('kilter', 1), makeEntry('tension', 11)],
    })),
    downloadArtifact: vi.fn(async (entry: SnapshotManifestEntry) => {
      const filePath = join(workDir, `${entry.boardType}.db`);
      const reused = retained.has(filePath);
      downloads.push({ boardType: entry.boardType, reused });
      during(entry.boardType);
      return { filePath, reused };
    }),
    downloadGradesArtifact: vi.fn(async ({ key }: { key: string }) => ({
      filePath: join(workDir, `${key.split('/')[0]}-grades.db`),
    })),
    deleteArtifact: vi.fn(async () => {}),
    releaseArtifact: vi.fn(async (filePath: string, { imported }: { imported: boolean }) => {
      released.push({ filePath, imported });
      if (!imported) {
        retained.add(filePath);
      }
    }),
  } as unknown as SnapshotSource;
  return { source, released, downloads };
}

async function pull(fetch: ReturnType<typeof makeFetch>['fetch'], options: SyncOptions) {
  const frames: SyncProgress[] = [];
  const failed = vi.fn();
  const completed = vi.fn();
  // One second per read, so the progress throttle never swallows a frame.
  let clock = 1_800_000_000_000;
  await pullSync(db, { invalidateQueries: vi.fn() } as unknown as QueryInvalidator, fetch, {
    ...options,
    now: () => (clock += 1000),
    random: () => 0,
    onSnapshotBootstrapError: failed,
    onScopeDownloadComplete: completed,
    onProgress(progress) {
      frames.push(progress);
      options.onProgress?.(progress);
    },
  });
  return { lastFrame: frames.at(-1), failed, completed };
}

async function countRows(table: string, boardType: string): Promise<number> {
  const row = await db.getFirstAsync<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table} WHERE board_type = ?`, [
    boardType,
  ]);
  return row?.total ?? 0;
}

const climbsCheckpoint = (scopeKey: string) => getCheckpoint(db, getCheckpointKey('board_climbs', scopeKey));
const retryState = async (scopeKey: string) =>
  (await readBootstrapRetryState(db, scopeKey, { now: 0, random: () => 0 }, false)).state;

beforeEach(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'background-hold-'));
  db = createTestDatabase(join(workDir, 'client.db'));
  await runMigrations(db);
  await ensureMutationQueueTable(db);
  __resetDrainerStateForTests();
});

afterEach(() => {
  __resetDrainerStateForTests();
  db.close();
  rmSync(workDir, { recursive: true, force: true });
});

describe('while the hold is on', () => {
  it('imports a transfer that lands in the background, grades and delta included, and completes', async () => {
    setBackgroundHold(new Set([HELD]));
    const { source, released } = makeSource(() => setBackgrounded(true));
    const { fetch, calls } = makeFetch();

    const { lastFrame, failed, completed } = await pull(fetch, { enabledBoards: [HELD], snapshotSource: source });

    expect(await countRows('board_climbs', 'kilter')).toBe(1);
    expect(await countRows('board_climb_grades', 'kilter')).toBe(1);
    expect(calls).toContain('syncDeletions');
    expect(calls).toContain('syncTicks');
    expect(calls).toContain('syncClimbGrades:kilter');
    expect(await isScopeDownloadComplete(db, HELD)).toBe(true);
    expect(completed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scopeKey: HELD, method: 'snapshot', backgroundHeld: true }),
    );
    expect(completed.mock.calls[0][0]).not.toHaveProperty('holdExpired');
    expect(failed).not.toHaveBeenCalled();
    expect(released).toEqual([{ filePath: join(workDir, 'kilter.db'), imported: true }]);
    expect(lastFrame).not.toHaveProperty('interrupted');
  });

  it('carries a paged crawl on to its tail', async () => {
    setBackgroundHold(new Set([HELD]));
    const { fetch } = makeFetch((queryName, _boardType, call) => {
      if (queryName !== 'syncClimbs') {
        return null;
      }
      setBackgrounded(true);
      return call <= 3 ? climbPage(`climb-${call}`, call, call < 3) : null;
    });

    const { completed } = await pull(fetch, { enabledBoards: [HELD] });

    expect(await countRows('board_climbs', 'kilter')).toBe(3);
    expect(completed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ method: 'paged', backgroundHeld: true }),
    );
  });

  it('starts a cycle that was triggered in the background', async () => {
    setBackgroundHold(new Set([HELD]));
    setBackgrounded(true);
    await pull(makeFetch().fetch, { enabledBoards: [HELD], snapshotSource: makeSource().source });
    expect(await isScopeDownloadComplete(db, HELD)).toBe(true);
  });

  it('leaves out the automatic board in flight, finishes the held one, and does not claim a full sync', async () => {
    setBackgroundHold(new Set([HELD]));
    const { source, released } = makeSource((boardType) => {
      if (boardType === 'tension') {
        setBackgrounded(true);
      }
    });
    const { fetch, calls } = makeFetch();

    const { lastFrame, failed } = await pull(fetch, { enabledBoards: [OTHER, HELD], snapshotSource: source });

    expect(await isScopeDownloadComplete(db, HELD)).toBe(true);
    expect(await countRows('board_climbs', 'tension')).toBe(0);
    expect(await climbsCheckpoint(OTHER)).toBeNull();
    expect(calls.filter((label) => label.endsWith(':tension'))).toEqual([]);
    expect(released).toContainEqual({ filePath: join(workDir, 'tension.db'), imported: false });
    expect(failed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scopeKey: OTHER, reason: 'aborted-background', aborted: true, attempt: 0 }),
    );
    expect(failed.mock.calls[0][0]).not.toHaveProperty('backgroundHeld');
    expect(lastFrame).toMatchObject({ phase: 'idle', interrupted: true });
  });

  it('does not crawl a board the bootstrap left behind, even if the app is back by then', async () => {
    setBackgroundHold(new Set([HELD]));
    const { source } = makeSource((boardType) => setBackgrounded(boardType === 'tension'));
    const { fetch, calls } = makeFetch();

    const { lastFrame } = await pull(fetch, { enabledBoards: [OTHER, HELD], snapshotSource: source });

    // A first page would stamp a checkpoint and turn the next snapshot into a heal.
    expect(calls.filter((label) => label.endsWith(':tension'))).toEqual([]);
    expect(await climbsCheckpoint(OTHER)).toBeNull();
    expect(lastFrame).toMatchObject({ interrupted: true });
  });

  it('stops an automatic paged crawl mid-page and still finishes the held board', async () => {
    setBackgroundHold(new Set([HELD]));
    const { fetch, calls } = makeFetch((queryName, boardType) => {
      if (queryName !== 'syncClimbs' || boardType !== 'tension') {
        return null;
      }
      setBackgrounded(true);
      return climbPage('tension-page', 1, true);
    });

    const { lastFrame } = await pull(fetch, { enabledBoards: [OTHER, HELD] });

    expect(await climbsCheckpoint(OTHER)).toBeNull();
    expect(calls.filter((label) => label.endsWith(':tension'))).toHaveLength(1);
    expect(await isScopeDownloadComplete(db, HELD)).toBe(true);
    expect(lastFrame).toMatchObject({ phase: 'idle', interrupted: true });
  });

  it('charges a network failure as a real one: the process was awake', async () => {
    setBackgroundHold(new Set([HELD]));
    const { source } = makeSource(() => {
      setBackgrounded(true);
      throw new Error('The network connection was lost.');
    });

    const { failed } = await pull(makeFetch().fetch, { enabledBoards: [HELD], snapshotSource: source });

    expect(failed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'network', aborted: false, attempt: 1, backgroundHeld: true }),
    );
    expect(await retryState(HELD)).toMatchObject({ transportFailures: 1, backgroundPauses: 0 });
  });

  it.each([
    ['a sign-out', () => setSigningOut(true)],
    ['a removal of the board', () => void beginScopePurge('kilter:1')],
  ])('gives way to %s', async (_label, tearDown) => {
    setBackgroundHold(new Set([HELD]));
    const { source } = makeSource(() => {
      setBackgrounded(true);
      tearDown();
    });

    const { failed } = await pull(makeFetch().fetch, { enabledBoards: [HELD], snapshotSource: source });

    expect(await countRows('board_climbs', 'kilter')).toBe(0);
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'aborted-wipe' }));
  });
});

describe('when the hold ends in the background', () => {
  it('drops the page on the wire and leaves the cursor where it was', async () => {
    setBackgroundHold(new Set([HELD]));
    const { fetch, calls } = makeFetch((queryName, _boardType, call) => {
      if (queryName !== 'syncClimbs') {
        return null;
      }
      setBackgrounded(true);
      if (call === 2) {
        setBackgroundHold(null);
      }
      return climbPage(`climb-${call}`, call, true);
    });

    const { lastFrame, completed } = await pull(fetch, { enabledBoards: [HELD] });

    expect(await countRows('board_climbs', 'kilter')).toBe(1);
    expect(await climbsCheckpoint(HELD)).toMatchObject({ syncSeq: '1' });
    expect(calls.at(-1)).toBe('syncClimbs:kilter');
    expect(completed).not.toHaveBeenCalled();
    expect(lastFrame).toMatchObject({ phase: 'idle', interrupted: true });
  });

  it.each([
    ['still in the background', false],
    ['and the app is back before the stop is handled', true],
  ])('stops an import between batches without a checkpoint or a charge, %s', async (_label, returns) => {
    setBackgroundHold(new Set([HELD]));
    const { source, released, downloads } = makeSource(() => setBackgrounded(true));
    let releasedHold = false;

    const { failed, lastFrame } = await pull(makeFetch().fetch, {
      enabledBoards: [HELD],
      snapshotSource: source,
      onProgress({ snapshot }) {
        // The first batch, the climbs, has committed. The stats have not.
        if (!releasedHold && snapshot?.stage === 'import' && (snapshot.fraction ?? 0) > 0) {
          releasedHold = true;
          setBackgroundHold(null);
          if (returns) {
            // After the import's next guard read, before the phase handles it.
            const open = db.withExclusiveTransactionAsync.bind(db);
            vi.spyOn(db, 'withExclusiveTransactionAsync').mockImplementation((task) =>
              open(task).finally(() => setBackgrounded(false)),
            );
          }
        }
      },
    });

    expect(releasedHold).toBe(true);
    expect(await countRows('board_climbs', 'kilter')).toBe(1);
    expect(await countRows('board_climb_stats', 'kilter')).toBe(0);
    expect(await climbsCheckpoint(HELD)).toBeNull();
    expect(await isBootstrapDone(db, HELD)).toBe(false);
    expect(await retryState(HELD)).toEqual(EMPTY_BOOTSTRAP_RETRY_STATE);
    expect(failed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        stage: 'import',
        reason: 'aborted-background',
        aborted: true,
        attempt: 0,
        backgroundHeld: true,
        holdExpired: true,
      }),
    );
    expect(released).toEqual([{ filePath: join(workDir, 'kilter.db'), imported: false }]);
    expect(lastFrame).toMatchObject({ interrupted: true });

    // Next foreground cycle: the same file, no second transfer, and it completes.
    vi.restoreAllMocks();
    setBackgrounded(false);
    const next = await pull(makeFetch().fetch, {
      enabledBoards: [HELD],
      snapshotSource: {
        ...source,
        downloadArtifact: async () => ({ filePath: join(workDir, 'kilter.db'), reused: true }),
      } as SnapshotSource,
    });
    expect(downloads).toHaveLength(1);
    expect(next.completed.mock.calls[0][0]).not.toHaveProperty('backgroundHeld');
    expect(await isScopeDownloadComplete(db, HELD)).toBe(true);
  });

  it('reports a board whose next step waits for the app as put off, not as out of time', async () => {
    await db.runAsync("INSERT INTO board_climbs (uuid, board_type, layout_id) VALUES ('mine', 'kilter', 1)", []);
    setBackgroundHold(new Set([HELD]));
    const { source } = makeSource(() => setBackgrounded(true));

    const { failed, lastFrame } = await pull(makeFetch().fetch, { enabledBoards: [HELD], snapshotSource: source });

    expect(failed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ stage: 'import', reason: 'aborted-background', deferredToForeground: true }),
    );
    expect(failed.mock.calls[0][0]).not.toHaveProperty('holdExpired');
    expect(await retryState(HELD)).toEqual(EMPTY_BOOTSTRAP_RETRY_STATE);
    expect(lastFrame).toMatchObject({ interrupted: true });
  });

  it('does not import grades after the hold ended, although their transfer began in front', async () => {
    setBackgroundHold(new Set([HELD]));
    const { source } = makeSource();
    source.downloadGradesArtifact = vi.fn(async () => {
      // Resolved once the layout is in: a macrotask later than its last commit.
      while (!(await isBootstrapDone(db, HELD))) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      setBackgrounded(true);
      setBackgroundHold(null);
      return { filePath: join(workDir, 'kilter-grades.db') };
    });

    const { failed } = await pull(makeFetch().fetch, { enabledBoards: [HELD], snapshotSource: source });

    expect(await countRows('board_climb_grades', 'kilter')).toBe(0);
    expect(failed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ stage: 'grades-download', reason: 'aborted-background', holdExpired: true }),
    );
  });
});

it('without a hold, an import that started in front still runs on in the background', async () => {
  let backgroundedInImport = false;
  const { failed } = await pull(makeFetch().fetch, {
    enabledBoards: [HELD],
    snapshotSource: makeSource().source,
    onProgress({ snapshot }) {
      if (snapshot?.stage === 'import' && (snapshot.fraction ?? 0) > 0) {
        backgroundedInImport = true;
        setBackgrounded(true);
      }
    },
  });

  expect(backgroundedInImport).toBe(true);
  expect(await countRows('board_climb_stats', 'kilter')).toBe(1);
  expect(await isBootstrapDone(db, HELD)).toBe(true);
  expect(failed).not.toHaveBeenCalled();
});
