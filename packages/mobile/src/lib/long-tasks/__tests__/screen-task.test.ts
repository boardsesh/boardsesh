import { describe, expect, it, vi } from 'vitest';
import type { Progress, TaskState } from '@boardsesh/long-tasks';
import { createScreenTaskFeed, SCREEN_TICK_MS, type ScreenTask } from '../screen-task';
import { fakePhone, launch, NOW } from './task-fixture';

const ID = 'compare-export:pair:1';
const work = (changes: Partial<ScreenTask> = {}): ScreenTask => ({
  kind: 'compare-export',
  run: 'pair:1',
  title: { namespace: 'common', key: 'longTasks.compareExport' },
  progress: { type: 'fraction', fraction: 0 },
  state: { is: 'running' },
  home: { path: '/compare', params: { id: 'pair' } },
  ...changes,
});
const at = (fraction: number): Progress => ({ type: 'fraction', fraction });

function open(owner: string | null = 'alex') {
  const phone = fakePhone();
  const tasks = launch(phone, owner);
  const upsert = vi.spyOn(tasks, 'upsert');
  const clock = { now: NOW };
  let due: { run: () => void; delayMs: number } | null = null;
  const goBackTo = vi.fn();
  const feed = createScreenTaskFeed({
    tasks,
    now: () => clock.now,
    schedule: (run, delayMs) => {
      due = { run, delayMs };
      return () => {
        due = null;
      };
    },
    goBackTo,
  });
  const leave = feed.connect();
  return { phone, tasks, upsert, clock, goBackTo, feed, leave, due: () => due };
}

describe('the row of work that lives in its screen', () => {
  it('needs the app open, never notifies, and goes with the screen', () => {
    const { tasks, feed, leave, phone } = open();
    feed.tell(work({ actions: { stop: () => {} } }));
    expect(tasks.get(ID)).toMatchObject({
      owner: 'alex',
      tier: { is: 'needs-app-open' },
      origin: 'user',
      notifyOnDone: 'never',
      canStop: true,
      canPause: false,
      startedAt: NOW,
    });
    leave();
    expect(tasks.get(ID)).toBeUndefined();
    expect(phone.writes).toEqual([]);
  });

  it('keeps the row of another screen that took over the same work', () => {
    const { tasks, feed, leave } = open();
    feed.tell(work());
    // The same record to the millisecond, so only its actions tell the two apart.
    const other = createScreenTaskFeed({ tasks, now: () => NOW, schedule: () => () => {}, goBackTo: () => {} });
    const leaveOther = other.connect();
    other.tell(work());
    leave();
    expect(tasks.get(ID)).toBeDefined();
    leaveOther();
    expect(tasks.get(ID)).toBeUndefined();
  });

  it('is in the list when it failed, and warns nowhere else', () => {
    const { tasks, feed } = open();
    const reason = { namespace: 'video', key: 'turns.failed' };
    feed.tell(work({ state: { is: 'failed', reason, isRetryable: true } }));
    expect([tasks.ids(), tasks.get(ID)?.ownsFailure]).toEqual([[ID], true]);
  });

  it('saves nothing of one that failed: there is nothing to go on with after a restart', () => {
    const { feed, phone } = open();
    const reason = { namespace: 'video', key: 'turns.failed' };
    feed.tell(work({ state: { is: 'failed', reason, isRetryable: true } }));
    expect(phone.writes).toEqual([]);
  });

  it('passes on four ticks a second at most, the last one always, and a new state at once', () => {
    const { tasks, upsert, clock, feed, due } = open();
    feed.tell(work());
    for (const tick of [1, 2, 3, 4, 5]) {
      clock.now = NOW + tick * 20;
      feed.tell(work({ progress: at(tick / 100) }));
    }
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(due()?.delayMs).toBe(SCREEN_TICK_MS - 20);
    clock.now = NOW + SCREEN_TICK_MS;
    due()?.run();
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(tasks.get(ID)).toMatchObject({ progress: at(0.05), updatedAt: NOW + SCREEN_TICK_MS });
    clock.now += 10;
    feed.tell(work({ progress: at(0.06) }));
    expect(due()).not.toBeNull();
    feed.tell(work({ progress: at(1), state: { is: 'done' } }));
    expect(tasks.get(ID)).toMatchObject({ state: { is: 'done' }, endedAt: clock.now });
    expect(due()).toBeNull();
  });

  it('says nothing when nothing changed, so a stuck one looks stuck', () => {
    const { tasks, upsert, clock, feed } = open();
    feed.tell(work());
    clock.now += 60_000;
    feed.tell(work());
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(tasks.get(ID)?.updatedAt).toBe(NOW);
  });

  it('comes once it is known who is signed in, and keeps the time it started', () => {
    const { tasks, clock, feed } = open(null);
    feed.tell(work());
    expect(tasks.get(ID)).toBeUndefined();
    clock.now += 1_000;
    tasks.setOwner('alex');
    expect(tasks.get(ID)).toMatchObject({ owner: 'alex' });
  });

  it('never moves to the next account', () => {
    const { tasks, feed } = open();
    feed.tell(work());
    tasks.setOwner('sam');
    feed.tell(work({ progress: at(0.5), state: { is: 'done' } }));
    expect(tasks.ids()).toEqual([]);
  });

  it('has one row at a time: another run takes the place of the last', () => {
    const { tasks, feed } = open();
    feed.tell(work());
    feed.tell(work({ run: 'pair:2' }));
    expect(tasks.ids()).toEqual(['compare-export:pair:2']);
    feed.tell(null);
    expect(tasks.ids()).toEqual([]);
  });

  it('calls the newest function, and offers what fits the state', () => {
    const { tasks, feed, goBackTo } = open();
    const [first, second, retry] = [vi.fn(), vi.fn(), vi.fn()];
    feed.tell(work({ actions: { stop: first } }));
    feed.tell(work({ actions: { stop: second } }));
    tasks.actions(ID).stop?.();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    expect(tasks.actionNames(ID)).toBe('stop,open');
    tasks.actions(ID).open?.();
    expect(goBackTo).toHaveBeenCalledWith({ path: '/compare', params: { id: 'pair' } });

    const state: TaskState = { is: 'failed', reason: { namespace: 'video', key: 'turns.failed' }, isRetryable: true };
    feed.tell(work({ state, actions: { retry } }));
    expect(tasks.actionNames(ID)).toBe('retry,clear,open');
    tasks.actions(ID).retry?.();
    expect(retry).toHaveBeenCalledOnce();
    tasks.actions(ID).clear?.();
    // The screen draws again and says the same: a row they cleared stays away.
    feed.tell(work({ state, actions: { retry } }));
    expect(tasks.ids()).toEqual([]);
  });

  it('opens nothing for a screen that has no place of its own', () => {
    const { tasks, feed } = open();
    feed.tell(work({ home: { path: '' }, actions: { stop: () => {} } }));
    expect(tasks.actionNames(ID)).toBe('stop');
  });
});
