import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RolloutError } from '../../climb-opinion-rollout';
import { createLiveOpinionPace } from '../live-pace';
import { BusyTickBatch, retryOpinionBatch } from '../retry-batch';

function fixture() {
  let now = 0;
  const sleeps: number[] = [];
  const messages: string[] = [];
  const pace = createLiveOpinionPace((message) => messages.push(message), {
    now: () => now,
    async sleep(ms) {
      sleeps.push(ms);
      now += ms;
    },
  });
  return {
    pace,
    sleeps,
    messages,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

void test('yield for a second per commit without charging the pause to the next batch', async () => {
  const { pace, sleeps, messages, advance } = fixture();
  for (let batch = 0; batch < 50; batch++) {
    advance(4_999);
    pace.check();
    await pace.afterCommit();
  }
  assert.deepEqual(sleeps, Array(50).fill(1_000));
  assert.deepEqual(messages, ['Committed 50 batches in this run.']);
});

void test('a slow page stops before a write and a slow commit stops before the next batch', async () => {
  const { pace, sleeps, advance } = fixture();
  advance(5_000);
  assert.throws(() => pace.check(), RolloutError);
  assert.deepEqual(sleeps, []);

  const batch = fixture();
  batch.advance(2_000);
  batch.pace.check();
  batch.advance(3_000);
  await assert.rejects(batch.pace.afterCommit(), RolloutError);
  assert.deepEqual(batch.sleeps, []);
});

void test('do not start another transaction when an earlier attempt exhausts the budget', async () => {
  const { pace, sleeps, advance } = fixture();
  let attempts = 0;
  await assert.rejects(
    retryOpinionBatch(pace, async () => {
      attempts++;
      advance(5_000);
      throw new BusyTickBatch();
    }),
    RolloutError,
  );
  assert.equal(attempts, 1);
  assert.deepEqual(sleeps, []);
});
