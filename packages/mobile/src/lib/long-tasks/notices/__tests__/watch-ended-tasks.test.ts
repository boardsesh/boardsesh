import type { TaskKind, TaskRecord } from '@boardsesh/long-tasks';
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

type Phone = { isAway?: boolean; isAllowed?: boolean; onCard?: TaskKind };

function phone({ isAway = true, isAllowed = true, onCard }: Phone = {}) {
  const now = { isAway, isAllowed, onCard };
  const tasks = launch(fakePhone(), 'alex');
  const say = vi.fn();
  const takeBack = vi.fn();
  const watch = () =>
    watchEndedTasks({
      tasks,
      isAway: () => now.isAway,
      hasPermission: () => now.isAllowed,
      hasOwnNotice: (kind) => kind === now.onCard,
      say,
      takeBack,
    });
  return { now, tasks, watch, takeBack, told: () => say.mock.calls.map(([{ id }, how]) => `${id} ${how}`) };
}

/** Seen at work, then over. */
function endWith(record: TaskRecord, options?: Phone) {
  const { tasks, watch, told } = phone(options);
  watch();
  tasks.upsert({ ...record, state: { is: 'running' }, endedAt: undefined });
  tasks.upsert(record);
  return told();
}

describe('which end is told', () => {
  it.each<[string, TaskRecord, Phone, string[]]>([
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
    ['a kind on the system card', done('a'), { onCard: 'video-post' }, []],
    ['a failure of a kind on the card', failed('a'), { onCard: 'video-post' }, []],
    ['one with another kind on the card', done('a'), { onCard: 'ending-scan' }, ['a success']],
    ['work nobody asked for', failed('a', { origin: 'automatic' }), {}, []],
  ])('%s', (_name, record, options, expected) => {
    expect(endWith(record, options)).toEqual(expected);
  });

  it('says it before the call that ends it is over, so never with them back in front', () => {
    const { now, tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    expect(told()).toEqual(['a failure']);
    tasks.upsert(task('b'));
    now.isAway = false;
    tasks.upsert(failed('b'));
    expect(told()).toEqual(['a failure']);
  });

  it('tells one that is gone right after it ended', () => {
    const { tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(done('a'));
    tasks.remove('a');
    expect(told()).toEqual(['a success']);
  });
});

describe('once', () => {
  it('says nothing of a task that was over at the first look', () => {
    const { tasks, watch, told } = phone();
    tasks.upsert(failed('before'));
    watch();
    tasks.upsert(done('new'));
    tasks.upsert(failed('before', { endedAt: NOW + 1, updatedAt: NOW + 1 }));
    expect(told()).toEqual([]);
  });

  it('does not say it again while an engine tries again by itself', () => {
    const { tasks, watch, told } = phone();
    watch();
    for (const _go of [1, 2, 3]) {
      tasks.upsert(task('a'));
      tasks.upsert(failed('a'));
    }
    expect(told()).toEqual(['a failure']);
  });

  it('says once that it went well after a failure, however quick that was', () => {
    const { tasks, watch, told, takeBack } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    for (const _go of [1, 2]) {
      tasks.upsert(task('a'));
      tasks.upsert(done('a', { startedAt: NOW }));
    }
    expect(told()).toEqual(['a failure', 'a success']);
    expect(takeBack).not.toHaveBeenCalled();
  });

  it.each<[string, (run: ReturnType<typeof phone>) => void]>([
    [
      'a push tells that it went well',
      ({ tasks }) => {
        tasks.upsert(task('a', { notifyOnDone: 'failure-only' }));
        tasks.upsert(done('a', { notifyOnDone: 'failure-only' }));
      },
    ],
    [
      'they saw it go well',
      ({ now, tasks }) => {
        now.isAway = false;
        tasks.upsert(task('a'));
        tasks.upsert(done('a'));
      },
    ],
    ['its row is gone', ({ tasks }) => tasks.remove('a')],
  ])('takes a failure back when %s', (_name, goOn) => {
    const run = phone();
    run.watch();
    run.tasks.upsert(task('a'));
    run.tasks.upsert(failed('a'));
    goOn(run);
    expect(run.told()).toEqual(['a failure']);
    expect(run.takeBack).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('forgets a task that is gone, and tells a new one with its name', () => {
    const { tasks, watch, told, takeBack } = phone();
    watch();
    for (const _run of [1, 2]) {
      tasks.upsert(task('a'));
      tasks.upsert(done('a'));
      tasks.remove('a');
    }
    expect(told()).toEqual(['a success', 'a success']);
    expect(takeBack).not.toHaveBeenCalled();
  });

  it('tells a new run, once they were back and tried again', () => {
    const { now, tasks, watch, told } = phone();
    watch();
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    now.isAway = false;
    tasks.upsert(task('a'));
    now.isAway = true;
    tasks.upsert(done('a'));
    expect(told()).toEqual(['a failure', 'a success']);
  });

  it('says nothing after it left', () => {
    const { tasks, watch, told } = phone();
    const leave = watch();
    tasks.upsert(task('a'));
    tasks.upsert(task('b'));
    tasks.upsert(failed('a'));
    leave();
    tasks.upsert(failed('b'));
    expect(told()).toEqual(['a failure']);
  });
});

describe('a kind on the system card with a notice of its own', () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it.each([
    ['video-post', 'never'],
    ['ending-scan', 'never'],
    // It has to say `never`. One that forgot is kept quiet by its place on the card.
    ['ending-scan', 'when-away'],
  ] as const)('%s (%s) tells it once, before the card goes', async (kind, notifyOnDone) => {
    const order: string[] = [];
    const listeners = new Set<(message: () => void) => void>();
    const notices = (say: (message: () => void) => void) => {
      listeners.add(say);
      return () => void listeners.delete(say);
    };
    const app = await fakeApp(kind === 'video-post' ? { posts: { notices } } : { scan: { notices } });
    const said = vi.fn();
    watchEndedTasks({
      tasks: app.tasks,
      isAway: () => true,
      hasPermission: () => true,
      hasOwnNotice: app.cardKinds.has,
      say: said,
      takeBack: vi.fn(),
    });
    app.native.end.mockImplementation(() => void order.push('card gone'));
    const own = { kind, notifyOnDone } as const;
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
    expect(app.cardKinds.has(kind)).toBe(false);
    app.stop();
  });
});
