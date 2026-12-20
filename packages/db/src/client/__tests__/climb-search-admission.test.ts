import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { ClimbSearchAdmission } from '../climb-search-admission';

function occupy(admission: ClimbSearchAdmission, signal?: AbortSignal) {
  let release!: () => void;
  const work = admission.run(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    signal,
  );
  return async () => {
    release();
    await work;
  };
}

void describe('climb search admission', () => {
  void it('protects at least half of a shared pool and leaves replica and single-connection setups alone', () => {
    assert.equal(new ClimbSearchAdmission(true, 5).limit, 2);
    assert.equal(new ClimbSearchAdmission(true, 2).limit, 1);
    assert.equal(new ClimbSearchAdmission(true, 10).limit, 5);
    assert.equal(new ClimbSearchAdmission(true, 1).limit, undefined);
    assert.equal(new ClimbSearchAdmission(false, 5).limit, undefined);
  });

  void it('serves waiters in order and returns a slot on failure without sharing results', async () => {
    const admission = new ClimbSearchAdmission(true, 2);
    const release = occupy(admission);
    const order: number[] = [];
    const calls = [1, 2, 3, 4].map((index) =>
      admission.run(async () => {
        order.push(index);
        if (index === 2) {
          throw new Error('database rejected transaction');
        }
        return index;
      }),
    );
    const settled = Promise.allSettled(calls);
    assert.equal(admission.queued, 4);
    await assert.rejects(
      admission.run(async () => 5),
      { reason: 'full' },
    );
    await release();
    assert.deepEqual(order.slice(0, 1), [1]);
    assert.deepEqual(
      (await settled).map((result) => (result.status === 'fulfilled' ? result.value : 'error')),
      [1, 'error', 3, 4],
    );
    assert.deepEqual(order, [1, 2, 3, 4]);
    assert.equal(admission.queued, 0);
    assert.equal(await admission.run(async () => 6), 6);
  });

  void it('removes cancelled waiters but keeps running work charged until settlement', async () => {
    const admission = new ClimbSearchAdmission(true, 2);
    const active = new AbortController();
    const release = occupy(admission, active.signal);
    active.abort();
    const controller = new AbortController();
    const never = async () => assert.fail('cancelled work started');
    const pending = admission.run(never, controller.signal);
    assert.equal(admission.queued, 1);
    controller.abort();
    await assert.rejects(pending, { reason: 'cancelled' });
    assert.equal(admission.queued, 0);
    await assert.rejects(admission.run(never, controller.signal), { reason: 'cancelled' });
    const next = admission.run(async () => 'next');
    assert.equal(admission.queued, 1);
    await release();
    assert.equal(await next, 'next');
  });

  void it('rechecks the deadline when a release beats an overdue timer', async (context) => {
    const admission = new ClimbSearchAdmission(true, 2);
    const release = occupy(admission);
    const start = performance.now();
    const pending = admission.run(async () => assert.fail('expired work started'));
    context.mock.method(performance, 'now', () => start + 2500);
    await release();
    await assert.rejects(pending, { reason: 'timeout' });
    assert.equal(admission.queued, 0);
    assert.equal(await admission.run(async () => 1), 1);
  });
});
