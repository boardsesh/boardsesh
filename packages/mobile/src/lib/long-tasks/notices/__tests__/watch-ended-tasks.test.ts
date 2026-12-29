import type { TaskRecord } from '@boardsesh/long-tasks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));

import { failed as failedTask, fakePhone, launch, NOW, stopped, task } from '../../__tests__/task-fixture';
import { fakeApp } from '../../background/__tests__/fake-app';
import { watchEndedTasks } from '../watch-ended-tasks';

const HALF_A_MINUTE = 30_000;
const RAN_LONG = { startedAt: NOW - HALF_A_MINUTE, endedAt: NOW };
const done = (id: string, changes: Partial<TaskRecord> = {}) =>
  task(id, { state: { is: 'done' }, ...RAN_LONG, ...changes });
const failed = (id: string, changes: Partial<TaskRecord> = {}) => failedTask(id, changes);

const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

function phone({ isAway = true, isAllowed = true } = {}) {
  const now = { isAway, isAllowed };
  const tasks = launch(fakePhone(), 'alex');
  const say = vi.fn();
  const watch = () =>
    watchEndedTasks({ tasks, isAway: () => now.isAway, hasPermission: async () => now.isAllowed, say });
  return { now, tasks, watch, told: () => say.mock.calls.map(([{ id }, how]) => `${id} ${how}`) };
}

/** Seen at work, then over. */
async function endWith(record: TaskRecord, options?: Parameters<typeof phone>[0]) {
  const { tasks, watch, told } = phone(options);
  watch();
  tasks.upsert({ ...record, state: { is: 'running' }, endedAt: undefined });
  tasks.upsert(record);
  await settle();
  return told();
}

describe('which end is told', () => {
  it.each<[string, TaskRecord, Parameters<typeof phone>[0], string[]]>([
    ['a long task that is done', done('a'), {}, ['a success']],
    ['one just under half a minute', done('a', { startedAt: NOW - HALF_A_MINUTE + 1 }), {}, []],
    ['one done in front of them', done('a'), { isAway: false }, []],
    ['one done without permission', done('a'), { isAllowed: false }, []],
    ['a failure, however quick', failed('a', { startedAt: NOW }), {}, ['a failure']],
    ['a failure in front of them', failed('a'), { isAway: false }, []],
    ['a failure without permission', failed('a'), { isAllowed: false }, []],
    ['a stop', stopped('a'), {}, []],
    ['done with a push that says so', done('a', { notifyOnDone: 'failure-only' }), {}, []],
    ['a failure that no push tells', failed('a', { notifyOnDone: 'failure-only' }), {}, ['a failure']],
    ['a failure with a notice of its own', failed('a', { notifyOnDone: 'never' }), {}, []],
    ['work nobody asked for', failed('a', { origin: 'automatic' }), {}, []],
  ])('%s', async (_name, record, options, expected) => {
    expect(await endWith(record, options)).toEqual(expected);
  });

  it('goes by where they were when it ended, not a moment later', async () => {
    const { now, tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    now.isAway = false;
    await settle();
    expect(told()).toEqual(['a failure']);
  });

  it('tells one that is gone right after it ended', async () => {
    const { tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(done('a'));
    tasks.remove('a');
    await settle();
    expect(told()).toEqual(['a success']);
  });
});

describe('once', () => {
  it('says nothing of a task that was over at the first look', async () => {
    const { tasks, watch, told } = phone();
    tasks.upsert(failed('before'));
    watch();
    tasks.upsert(done('new'));
    tasks.upsert(failed('before', { endedAt: NOW + 1, updatedAt: NOW + 1 }));
    await settle();
    expect(told()).toEqual([]);
  });

  it('does not say it again while an engine tries again by itself', async () => {
    const { tasks, watch, told } = phone();
    watch();
    for (const _go of [1, 2, 3]) {
      tasks.upsert(task('a'));
      tasks.upsert(failed('a'));
    }
    await settle();
    tasks.upsert(task('a'));
    tasks.upsert(done('a'));
    await settle();
    expect(told()).toEqual(['a failure']);
  });

  it('tells a new run, once they were back and tried again', async () => {
    const { now, tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    await settle();
    now.isAway = false;
    tasks.upsert(task('a'));
    now.isAway = true;
    tasks.upsert(done('a'));
    await settle();
    expect(told()).toEqual(['a failure', 'a success']);
  });

  it('says nothing after it left', async () => {
    const { tasks, watch, told } = phone();
    const leave = watch();
    tasks.upsert(task('a'));
    tasks.upsert(task('b'));
    tasks.upsert(failed('a'));
    leave();
    tasks.upsert(failed('b'));
    await settle();
    expect(told()).toEqual([]);
  });
});

describe('a kind on the system card with a notice of its own', () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it.each(['video-post', 'ending-scan'] as const)('%s tells it once, before the card goes', async (kind) => {
    const order: string[] = [];
    const listeners = new Set<(message: () => void) => void>();
    const notices = (say: (message: () => void) => void) => {
      listeners.add(say);
      return () => void listeners.delete(say);
    };
    const app = await fakeApp(kind === 'video-post' ? { posts: { notices } } : { scan: { notices } });
    const said = vi.fn();
    watchEndedTasks({ tasks: app.tasks, isAway: () => true, hasPermission: async () => true, say: said });
    app.native.end.mockImplementation(() => void order.push('card gone'));
    const own = { kind, notifyOnDone: 'never' } as const;
    app.tasks.upsert(task('one', { ...own, createdAt: NOW }));
    if (kind === 'video-post') {
      await app.ask();
    }
    await app.settle();
    expect(app.begins()).toBe(1);
    await app.go('background');
    listeners.forEach((say) => say(() => void order.push('own notice')));
    app.tasks.upsert(done('one', own));
    await app.settle();
    expect(order).toEqual(['own notice', 'card gone']);
    expect(said).not.toHaveBeenCalled();
    app.stop();
  });
});
