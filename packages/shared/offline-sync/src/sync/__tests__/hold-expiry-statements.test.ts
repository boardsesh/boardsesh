// What SQLite is still sent once the system takes a held app's time away, and
// what is never started while only a hold keeps the app running. The engine and
// its guard as they are, on a FILE database that writes down every statement.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfflineDatabase, QueryInvalidator, SqlExecutor } from '../../database';
import { runMigrations } from '../../db/migrations';
import {
  isWaitingForForeground,
  setBackgrounded,
  setBackgroundHold,
  shouldYield,
} from '../../mutation-queue/background-guard';
import { __resetDrainerStateForTests } from '../../mutation-queue/drainer';
import { ensureMutationQueueTable } from '../../mutation-queue/schema';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { DELETIONS_COVERAGE_KEY } from '../deletions-coverage';
import { pullSync, type SyncOptions } from '../pull-client';
import { upsertDocuments } from '../pull-page';
import {
  bootstrapScopeFromSnapshot,
  isBootstrapDone,
  SNAPSHOT_IMPORT_HELD_BATCH_ROWS,
  SnapshotYieldedError,
} from '../snapshot-bootstrap';
import { buildArtifact } from './snapshot-artifact-fixtures';

const HELD = 'kilter:1:5';
const SCOPE = { boardType: 'kilter', layoutId: 1, sizeId: 5 };
const WATERMARK = { updatedAt: '2026-05-02T00:00:00.000Z', syncSeq: '20' };
const CLIMBS = SNAPSHOT_IMPORT_HELD_BATCH_ROWS * 2 + 200;

let workDir: string;
let file: TestSqliteDb;
let db: OfflineDatabase;
let sent: string[];
let interrupted: number;
/** Runs right before the statement it matches is sent, once. */
let before: { pattern: Pick<RegExp, 'test'>; happens: () => void; isRunning?: boolean } | null;
/** The statement that runs until it is interrupted (`isRunning`). */
let cutOff: (() => void) | null;
/** What the transaction's own ROLLBACK said. */
let rollbackErrors: string[];

/** expo-sqlite 58: the wrapper's ROLLBACK may fail, and the task's error is still the one that is thrown. */
async function asExpoDoes(transaction: SqlExecutor, task: (transaction: SqlExecutor) => Promise<void>) {
  try {
    await task(recorded(transaction));
  } catch (error) {
    await transaction.execAsync('ROLLBACK').catch((cleanupError: Error) => rollbackErrors.push(cleanupError.message));
    // For the ROLLBACK of the double, which would throw its own error instead.
    await transaction.execAsync('BEGIN');
    throw error;
  }
}

function recorded<Executor extends SqlExecutor>(connection: Executor): Executor {
  return new Proxy(connection, {
    get(target, name) {
      if (name === 'interruptSync') {
        return () => {
          interrupted += 1;
          cutOff?.();
          cutOff = null;
        };
      }
      if (name === 'withExclusiveTransactionAsync') {
        return (task: (transaction: SqlExecutor) => Promise<void>) =>
          (target as unknown as OfflineDatabase).withExclusiveTransactionAsync((transaction) =>
            asExpoDoes(transaction, task),
          );
      }
      const method: unknown = Reflect.get(target, name);
      return typeof method !== 'function'
        ? method
        : (source: string, ...params: unknown[]) => {
            sent.push(source.replace(/\s+/g, ' ').trim());
            if (before?.pattern.test(source)) {
              const { happens, isRunning } = before;
              before = null;
              if (isRunning) {
                return new Promise((_resolve, reject) => {
                  // As sqlite3_interrupt does: a write that is cut off takes its whole transaction with it.
                  cutOff = () =>
                    void target
                      .execAsync('ROLLBACK')
                      .catch(() => {})
                      .then(() => reject(new Error('Error code 9: interrupted')));
                  happens();
                });
              }
              happens();
            }
            return method.call(target, source, ...params) as unknown;
          };
    },
  });
}

const count = async (table: string) =>
  (await file.getFirstAsync<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`))?.total;
const sentAfter = (pattern: RegExp) => sent.slice(sent.findIndex((source) => pattern.test(source)) + 1);
const lockPhone = () => {
  setBackgroundHold(new Set([HELD]));
  setBackgrounded(true);
};
const timeIsUp = () => setBackgroundHold(null);
const runImport = () =>
  bootstrapScopeFromSnapshot({
    db,
    scope: SCOPE,
    scopeKey: HELD,
    filePath: join(workDir, 'artifact.db'),
    recordBootstrap: { healed: false },
    holdLapsed: () => shouldYield(HELD),
  });

type Page = { documents: Record<string, unknown>[]; cursor: typeof WATERMARK; hasMore: boolean };
const tail: Page = { documents: [], cursor: WATERMARK, hasMore: false };
async function pull(pages: Record<string, unknown> = {}, options: SyncOptions = {}) {
  const interruptedFrames: boolean[] = [];
  const fetch = async <Result>(query: string): Promise<Result> => {
    const name = query.match(/\{\s*(sync[A-Za-z]+)\(/)?.[1] ?? 'unknown';
    const empty = name === 'syncDeletions' ? { ...tail, deletions: [] } : tail;
    const page = pages[name];
    delete pages[name];
    return { [name]: page ?? empty } as Result;
  };
  await pullSync(db, { invalidateQueries: vi.fn() } as unknown as QueryInvalidator, fetch, {
    enabledBoards: [HELD],
    onProgress: ({ phase, interrupted: isInterrupted }) => {
      if (phase === 'idle') {
        interruptedFrames.push(isInterrupted === true);
      }
    },
    ...options,
  });
  return interruptedFrames.at(-1);
}

beforeEach(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'hold-expiry-'));
  file = createTestDatabase(join(workDir, 'client.db'));
  await runMigrations(file);
  await ensureMutationQueueTable(file);
  __resetDrainerStateForTests();
  buildArtifact({
    filePath: join(workDir, 'artifact.db'),
    climbs: Array.from({ length: CLIMBS }, (_, index) => ({
      uuid: `climb-${String(index).padStart(5, '0')}`,
      boardType: 'kilter',
      layoutId: 1,
      compatibleSizeIds: [5],
    })),
    stats: [{ climbUuid: 'climb-00000', boardType: 'kilter' }],
    climbsWatermark: WATERMARK,
    statsWatermark: WATERMARK,
  });
  sent = [];
  interrupted = 0;
  before = null;
  cutOff = null;
  rollbackErrors = [];
  db = recorded(file);
});
afterEach(() => {
  __resetDrainerStateForTests();
  setBackgroundHold(null);
  setBackgrounded(false);
  file.close();
  rmSync(workDir, { recursive: true, force: true });
});

describe('when time runs out inside a transaction', () => {
  it.each([
    ['a batch of climbs', /INSERT OR REPLACE INTO main\.board_climbs/, 1],
    ['a batch of stats', /INSERT OR REPLACE INTO main\.board_climb_stats/, 1],
    ['the checkpoints', /INSERT OR REPLACE INTO sync_meta/, 1],
    ['the check of the whole file, which has no transaction', /quick_check/, 0],
    ['the list of climbs to bring over', /INSERT OR IGNORE INTO temp\./, 0],
  ])('sends nothing but ROLLBACK after %s, and starts again in front', async (_name, pattern, rollbacks) => {
    lockPhone();
    before = { pattern, happens: timeIsUp };
    await expect(runImport()).rejects.toBeInstanceOf(SnapshotYieldedError);

    expect(sentAfter(pattern)).toEqual(Array(rollbacks).fill('ROLLBACK'));
    expect(interrupted).toBe(1);
    expect(await isBootstrapDone(file, HELD)).toBe(false);

    setBackgrounded(false);
    await runImport();
    expect(await count('board_climbs')).toBe(CLIMBS);
    expect(await isBootstrapDone(file, HELD)).toBe(true);
  });

  it('takes an interrupted batch for the end of the hold, not for a failure', async () => {
    lockPhone();
    before = { pattern: /INTO main\.board_climbs /, happens: timeIsUp, isRunning: true };
    await expect(runImport()).rejects.toBeInstanceOf(SnapshotYieldedError);

    // The batch's own ROLLBACK and the wrapper's both find no transaction. Neither hides the reason, nothing is retried.
    expect(sentAfter(/INTO main\.board_climbs /)).toEqual(['ROLLBACK']);
    expect(rollbackErrors).toEqual([expect.stringContaining('no transaction is active')]);
    expect(await count('board_climbs')).toBe(0);
    expect(await count("sync_meta WHERE key LIKE 'checkpoint:%'")).toBe(0);
    expect(await isBootstrapDone(file, HELD)).toBe(false);

    setBackgrounded(false);
    await runImport();
    expect(await count('board_climbs')).toBe(CLIMBS);
  });

  it('takes an interrupted page for one that was not written', async () => {
    const afterUpsert = vi.fn(async () => {});
    const documents = [{ uuid: 'one', board_type: 'kilter', layout_id: 1, name: 'one', sync_seq: 1 }];
    const columns = ['uuid', 'board_type', 'layout_id', 'name', 'sync_seq'];
    const page = { canWrite: () => true, scopeKey: HELD, afterUpsert, preserveNewerRows: false };
    const write = () => upsertDocuments(db, 'board_climbs', documents, columns, [], undefined, page);
    lockPhone();
    before = { pattern: /INTO board_climbs/, happens: timeIsUp, isRunning: true };
    expect(await write()).toBe(false);
    expect(sentAfter(/INTO board_climbs/)).toEqual([]);
    expect(rollbackErrors).toEqual([expect.stringContaining('no transaction is active')]);
    // The cursor is written there.
    expect(afterUpsert).not.toHaveBeenCalled();

    setBackgrounded(false);
    expect(await write()).toBe(true);
    expect(await count('board_climbs')).toBe(1);
  });

  it('keeps an import whose last transaction is in', async () => {
    lockPhone();
    // The wrapper's own, the reconcile, three batches of climbs, one of stats, the checkpoints.
    const isLastCommit = (source: string) =>
      source === 'COMMIT' && sent.filter((earlier) => earlier === 'COMMIT').length === 7;
    before = { pattern: { test: isLastCommit }, happens: timeIsUp };
    await expect(runImport()).resolves.toMatchObject({ climbsImported: CLIMBS });
    expect(sent.at(-1)).toBe('COMMIT');
    expect(interrupted).toBe(1);
    expect(await isBootstrapDone(file, HELD)).toBe(true);
  });

  it('drops a page half way, and its cursor with it', async () => {
    const row = (uuid: string) => ({ uuid, board_type: 'kilter', layout_id: 1, name: uuid, sync_seq: 1 });
    lockPhone();
    before = { pattern: /INTO board_climbs/, happens: timeIsUp };
    const wasInterrupted = await pull({ syncClimbs: { ...tail, documents: [row('one'), row('two')] } });
    expect(wasInterrupted).toBe(true);
    expect(sentAfter(/INTO board_climbs/)).toEqual([]);
    expect(await count('board_climbs')).toBe(0);
  });

  it('drops a page of deletions half way', async () => {
    await file.execAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id) VALUES ('one','kilter',1),('two','kilter',1)`,
    );
    const deletion = (recordId: string) => ({ tableName: 'board_climbs', recordId, deletedAt: WATERMARK.updatedAt });
    lockPhone();
    before = { pattern: /DELETE FROM board_climbs/, happens: timeIsUp };
    await pull({ syncDeletions: { deletions: [deletion('one'), deletion('two')], cursor: WATERMARK, hasMore: false } });
    expect(sentAfter(/DELETE FROM board_climbs/)).toEqual([]);
    expect(await count('board_climbs')).toBe(2);
  });
});

describe('while only a hold keeps the app running', () => {
  it('brings a first download over in small batches, and in front in one', async () => {
    const batches = () => sent.filter((source) => /INTO main\.board_climbs /.test(source)).length;
    lockPhone();
    await runImport();
    expect(batches()).toBe(3);
    expect(sent.some((source) => source.startsWith('DELETE FROM main.'))).toBe(false);

    sent = [];
    setBackgrounded(false);
    await runImport();
    expect(batches()).toBe(1);
  });

  it('changes to small batches when the phone is locked half way', async () => {
    before = { pattern: /INTO main\.board_climbs /, happens: lockPhone };
    const batchRows = 700;
    await bootstrapScopeFromSnapshot({
      db,
      scope: SCOPE,
      scopeKey: HELD,
      filePath: join(workDir, 'artifact.db'),
      batchRows,
    });
    // 700 in front, then the 500 that are left.
    expect(sent.filter((source) => /INTO main\.board_climbs /.test(source))).toHaveLength(2);
    expect(await count('board_climbs')).toBe(CLIMBS);
  });

  it('leaves the one big delete for the app, says so, and does it in front', async () => {
    await file.execAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, compatible_size_ids, updated_at, sync_seq)
       VALUES ('gone', 'kilter', 1, '[5]', '2026-01-01T00:00:00.000Z', 1)`,
    );
    lockPhone();
    await expect(runImport()).rejects.toBeInstanceOf(SnapshotYieldedError);
    expect(sent.some((source) => source.startsWith('DELETE FROM main.'))).toBe(false);
    expect(await count('board_climbs')).toBe(1);

    // Whoever asks for the hold again gets none, so nothing tries it again either.
    setBackgroundHold(new Set([HELD]));
    expect([isWaitingForForeground(HELD), shouldYield(HELD), shouldYield()]).toEqual([true, true, true]);

    setBackgrounded(false);
    expect(isWaitingForForeground(HELD)).toBe(false);
    await runImport();
    expect(sent.some((source) => source.startsWith('DELETE FROM main.board_climbs'))).toBe(true);
    expect(await count('board_climbs')).toBe(CLIMBS);
  });

  it('builds no index, and builds it in the next sync in front', async () => {
    const parseHoldRows = vi.fn(() => [{ holdId: 1, holdState: 'HAND' }]);
    const climb = {
      uuid: 'one',
      board_type: 'kilter',
      layout_id: 1,
      frames: 'p1r12',
      is_listed: 1,
      is_draft: 0,
      sync_seq: 1,
    };
    const withSize = { ...climb, compatible_size_ids: [5], is_hidden: 0, updated_at: WATERMARK.updatedAt };
    lockPhone();
    await pull({ syncClimbs: { ...tail, documents: [withSize] } }, { holdIndex: { parseHoldRows } });
    expect(await count('board_climbs')).toBe(1);
    expect(parseHoldRows).not.toHaveBeenCalled();
    setBackgrounded(false);
    await pull({}, { holdIndex: { parseHoldRows } });
    expect(parseHoldRows).toHaveBeenCalled();
  });

  it('never empties the user tables, and does so in front', async () => {
    const old = Date.now() - 200 * 86_400_000;
    await file.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      DELETIONS_COVERAGE_KEY,
      String(old),
    ]);
    const wasEmptied = () => sent.includes('DELETE FROM boardsesh_ticks');
    lockPhone();
    expect(await pull()).toBe(true);
    expect(wasEmptied()).toBe(false);
    expect(isWaitingForForeground(HELD)).toBe(true);
    setBackgrounded(false);
    await pull();
    expect(wasEmptied()).toBe(true);
  });

  it('puts the user tables back when emptying them began in front and time runs out', async () => {
    const old = String(Date.now() - 200 * 86_400_000);
    await file.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [DELETIONS_COVERAGE_KEY, old]);
    before = {
      pattern: /^DELETE FROM boardsesh_ticks$/,
      happens: () => {
        lockPhone();
        timeIsUp();
        // Back before it has unwound: the sync still doesn't go on as if the tables had been emptied.
        setBackgrounded(false);
      },
    };
    expect(await pull()).toBe(true);
    // The transaction's own ROLLBACK is the wrapper's, not one the engine sends.
    expect(sentAfter(/^DELETE FROM boardsesh_ticks$/)).toEqual([]);
    const marker = 'SELECT value FROM sync_meta WHERE key = ?';
    expect(await file.getFirstAsync(marker, [DELETIONS_COVERAGE_KEY])).toEqual({ value: old });
  });
});

it('without a hold, a page that began in front is still written when the app is left', async () => {
  const climb = { uuid: 'one', board_type: 'kilter', layout_id: 1, name: 'one', sync_seq: 1 };
  before = { pattern: /INTO board_climbs/, happens: () => setBackgrounded(true) };
  await pull({ syncClimbs: { ...tail, documents: [climb] } });
  expect(await count('board_climbs')).toBe(1);
  expect(interrupted).toBe(0);
});
