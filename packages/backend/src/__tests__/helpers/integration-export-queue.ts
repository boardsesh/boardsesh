import postgres from 'postgres';
import { beforeAll, beforeEach, afterAll, expect } from 'vite-plus/test';
import { BACKGROUND_JOB_QUEUES } from '@boardsesh/db/background-jobs';
import { backgroundJobRuns } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { requireJobQueue, startJobQueue, stopJobQueue } from '../../services/job-queue';
import { executeBackgroundJob, handlerForRole, type BackgroundJobPayload } from '../../workers/jobs';
import { ensureBackgroundJobSchema } from '../../workers/families/__tests__/provider-sync-fixtures';

export const INTEGRATION_EXPORT_QUEUE = BACKGROUND_JOB_QUEUES['maintenance-delivery'];

/** Real pg-boss enqueue/dispatch, while each test supplies its fake remote provider. */
export function installIntegrationExportQueue(): void {
  beforeAll(async () => {
    const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    try {
      await ensureBackgroundJobSchema(owner);
    } finally {
      await owner.end();
    }
    await startJobQueue();
  });
  beforeEach(async () => {
    await requireJobQueue().deleteAllJobs(INTEGRATION_EXPORT_QUEUE);
    await db.delete(backgroundJobRuns);
  });
  afterAll(stopJobQueue);
}

export async function executeNextIntegrationExport(): Promise<string> {
  const boss = requireJobQueue();
  const [job] = await boss.fetch<BackgroundJobPayload>(INTEGRATION_EXPORT_QUEUE, {
    includeMetadata: true,
    batchSize: 1,
  });
  expect(job).toBeDefined();
  return executeBackgroundJob(db, boss, job, handlerForRole('maintenance-delivery'), new AbortController().signal);
}

export async function executeAllIntegrationExports(): Promise<void> {
  const boss = requireJobQueue();
  for (let index = 0; index < 100; index++) {
    const [job] = await boss.fetch<BackgroundJobPayload>(INTEGRATION_EXPORT_QUEUE, {
      includeMetadata: true,
      batchSize: 1,
    });
    if (!job) {
      return;
    }
    await executeBackgroundJob(db, boss, job, handlerForRole('maintenance-delivery'), new AbortController().signal);
  }
  throw new Error('Integration fixture exceeded its job bound');
}
