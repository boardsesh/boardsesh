import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CONTRIBUTION_POINTS_QUEUE,
  CONTRIBUTION_POINTS_QUEUE_OPTIONS,
  CONTRIBUTION_POINTS_QUEUES,
} from '../contribution-points-queue';
import { CONTRIBUTION_POINTS_QUEUE as reExportedQueue, CRON_JOB_DELETE_AFTER_SECONDS } from '../job-queue-schema';

const RUN_BUDGET_SECONDS = 25 * 60;

describe('contribution points queue', () => {
  it('is one exclusive queue the migrator creates and the backend can import from job-queue-schema', () => {
    assert.equal(CONTRIBUTION_POINTS_QUEUE, 'contribution-points');
    assert.equal(reExportedQueue, CONTRIBUTION_POINTS_QUEUE);
    assert.equal(CONTRIBUTION_POINTS_QUEUE_OPTIONS.policy, 'exclusive');
    assert.deepEqual(CONTRIBUTION_POINTS_QUEUES, [[CONTRIBUTION_POINTS_QUEUE, CONTRIBUTION_POINTS_QUEUE_OPTIONS]]);
  });

  it('expires a run only after its 25-minute budget, so pg-boss never starts a second writer', () => {
    assert.ok(CONTRIBUTION_POINTS_QUEUE_OPTIONS.expireInSeconds > RUN_BUDGET_SECONDS);
  });

  it('keeps completed jobs as long as the other once-a-minute crons', () => {
    assert.equal(CONTRIBUTION_POINTS_QUEUE_OPTIONS.deleteAfterSeconds, CRON_JOB_DELETE_AFTER_SECONDS);
  });
});
