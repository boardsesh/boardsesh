import { randomUUID } from 'node:crypto';
import type { DbInstance } from '@boardsesh/db/client';
import { BACKGROUND_JOB_QUEUES } from '@boardsesh/db/background-jobs';
import { claimBackgroundJobRun, settleBackgroundJobRun, type BackgroundJobTransaction } from '@boardsesh/db/queries';
import type { PgBoss, JobWithMetadata } from 'pg-boss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../utils/logger';
import { BackgroundJobError, requireFamily } from '../families';
import { executeBackgroundJob, type BackgroundJobPayload } from '../jobs';

vi.mock('@boardsesh/db/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/db/queries')>()),
  claimBackgroundJobRun: vi.fn(),
  settleBackgroundJobRun: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

async function failCatalog(
  family: 'kilter-catalog-sync' | 'quantum-catalog-sync',
  error: Error,
  state: 'retry' | 'failed' | 'cancelled',
  committed = true,
) {
  const runId = randomUUID();
  const queue = BACKGROUND_JOB_QUEUES['routine-provider'];
  const database = {
    select: () => ({ from: () => ({ where: async () => [{ family, payload: {} }] }) }),
  } as unknown as DbInstance;
  const boss = {
    cancel: async () => ({ affected: 1 }),
    fail: async () => ({ affected: 1 }),
    getJobById: async () => ({ state }),
  } as unknown as PgBoss;
  const job = {
    id: runId,
    data: { runId },
    name: queue,
    startedOn: new Date(),
    expireInSeconds: 600,
    retryCount: state === 'failed' ? 1 : 0,
  } as JobWithMetadata<BackgroundJobPayload>;
  const warn = vi.spyOn(logger, 'warn');
  vi.mocked(claimBackgroundJobRun).mockResolvedValueOnce('attempt');
  vi.mocked(settleBackgroundJobRun).mockImplementationOnce(async (_db, _id, _token, settle) => {
    const result = await settle({} as BackgroundJobTransaction);
    expect(result.status).toBe(state === 'retry' ? 'retrying' : 'failed');
    expect(warn).not.toHaveBeenCalled();
    return committed;
  });
  const handler = {
    role: 'routine-provider' as const,
    queue,
    resolveFamily: () => ({
      ...requireFamily(family),
      execute: async () => {
        throw error;
      },
    }),
  };
  const outcome = await executeBackgroundJob(database, boss, job, handler, new AbortController().signal);
  expect(outcome).toBe(committed ? 'failed' : 'stale');
  return { warn, runId };
}

describe('catalogue failure alerts', () => {
  it('records a terminal retry with the family and bounded code only', async () => {
    const family = 'quantum-catalog-sync';
    const { warn, runId } = await failCatalog(family, new Error('private provider response'), 'failed');
    expect(warn).toHaveBeenCalledExactlyOnceWith('[worker] catalog sync failed', {
      runId,
      family,
      code: 'ATTEMPT_FAILED',
    });
  });

  it('reports permanent failures without waiting for a retry', async () => {
    const family = 'kilter-catalog-sync';
    const code = 'CATALOG_SYNC_FAILED';
    const { warn, runId } = await failCatalog(family, new BackgroundJobError(code, { retryable: false }), 'cancelled');
    expect(warn).toHaveBeenCalledExactlyOnceWith('[worker] catalog sync failed', { runId, family, code });
  });

  it.each([
    ['retry', true],
    ['failed', false],
  ] as const)('stays quiet for state %s with committed=%s', async (state, committed) => {
    const { warn } = await failCatalog('kilter-catalog-sync', new Error('timeout'), state, committed);
    expect(warn).not.toHaveBeenCalled();
  });
});
