import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OfflineDatabase, SqlExecutor } from '../../database';
import { runCoordinatedWrite } from '../../db/write-coordinator';
import { beginSnapshotImport, runSnapshotTransaction, SnapshotYieldedError } from '../snapshot-transaction';
import {
  resetBackgroundGuardForTests,
  setBackgrounded,
  setBackgroundHold,
  shouldYield,
} from '../../mutation-queue/background-guard';

const HELD = 'kilter:1:5';

beforeEach(resetBackgroundGuardForTests);
afterEach(resetBackgroundGuardForTests);

it('sends no SQL when the hold ends while the batch waits behind another writer', async () => {
  const db = {} as OfflineDatabase;
  const execAsync = vi.fn(async () => undefined);
  const write = vi.fn(async () => undefined);
  setBackgroundHold(new Set([HELD]));
  setBackgrounded(true);

  let finishOtherWriter = (): void => undefined;
  const otherWriter = runCoordinatedWrite(
    db,
    { site: 'pull-page', priority: 'background', deadlineMs: Date.now() + 5000 },
    () => new Promise<void>((resolve) => (finishOtherWriter = resolve)),
  );
  const batch = runSnapshotTransaction(
    {
      db,
      txn: { execAsync } as unknown as SqlExecutor,
      site: 'snapshot-import',
      guard: beginSnapshotImport('kilter:1', () => shouldYield(HELD)),
      sleep: async () => undefined,
    },
    write,
  );
  const batchStopped = expect(batch).rejects.toBeInstanceOf(SnapshotYieldedError);

  setBackgroundHold(null);
  finishOtherWriter();
  await otherWriter;
  await batchStopped;

  expect(execAsync).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});
