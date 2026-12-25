import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PgBoss } from 'pg-boss';
import { MOONBOARD_OPINION_REPAIR_QUEUE } from '@boardsesh/db/job-queue-schema';
import { climbOpinionReadsEnabled, repairMoonBoardOpinions } from '@boardsesh/db/queries';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { jobQueueErrorDiagnostics } from '../job-queue-errors';
import { startMoonBoardOpinionRepair } from '../moonboard-opinion-repair';

vi.mock('@boardsesh/db/queries', () => ({
  climbOpinionReadsEnabled: vi.fn(),
  repairMoonBoardOpinions: vi.fn(),
}));
vi.mock('../../db/client', () => ({ db: {} }));
vi.mock('../../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

const schedule = vi.fn();
const work = vi.fn<(queue: string, run: () => Promise<void>) => Promise<void>>();
const boss = { schedule, work } as unknown as PgBoss;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(climbOpinionReadsEnabled).mockReturnValue(true);
});

describe('MoonBoard opinion repair', () => {
  it('stays off before read mode', async () => {
    vi.mocked(climbOpinionReadsEnabled).mockReturnValue(false);
    await startMoonBoardOpinionRepair(boss);
    expect(schedule).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it('only runs on a scheduled job and logs counts when something changed', async () => {
    await startMoonBoardOpinionRepair(boss);
    expect(schedule).toHaveBeenCalledWith(MOONBOARD_OPINION_REPAIR_QUEUE, '*/5 * * * *', null, { tz: 'UTC' });
    expect(work).toHaveBeenCalledWith(MOONBOARD_OPINION_REPAIR_QUEUE, expect.any(Function));
    expect(repairMoonBoardOpinions).not.toHaveBeenCalled();
    const run = work.mock.calls[0][1];
    vi.mocked(repairMoonBoardOpinions)
      .mockResolvedValueOnce({ changedOpinions: 7, repairedStats: 2 })
      .mockResolvedValueOnce({ changedOpinions: 0, repairedStats: 0 });
    await run();
    expect(repairMoonBoardOpinions).toHaveBeenCalledWith(db);
    expect(logger.info).toHaveBeenCalledWith('[MoonBoardOpinions] Repaired', { changedOpinions: 7, repairedStats: 2 });
    await run();
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('leaves queued work alone after a rollback', async () => {
    await startMoonBoardOpinionRepair(boss);
    vi.mocked(climbOpinionReadsEnabled).mockReturnValue(false);
    await work.mock.calls[0][1]();
    expect(repairMoonBoardOpinions).not.toHaveBeenCalled();
  });

  it('allows retries without exposing private details to logs or pg-boss', async () => {
    await startMoonBoardOpinionRepair(boss);
    const failure = Object.assign(new Error('private SQL'), { code: '57014' });
    vi.mocked(repairMoonBoardOpinions).mockRejectedValueOnce(failure);
    await expect(work.mock.calls[0][1]()).rejects.toThrow(/^MoonBoard opinion repair failed$/);
    expect(logger.error).toHaveBeenCalledWith('[MoonBoardOpinions] Repair failed', {
      code: '57014',
      errorType: 'Error',
      queue: 'unknown',
      failure: 'query_canceled',
    });
    expect(jobQueueErrorDiagnostics({ queue: MOONBOARD_OPINION_REPAIR_QUEUE }).queue).toBe(
      MOONBOARD_OPINION_REPAIR_QUEUE,
    );
  });
});
