import type { TaskRecord } from '@boardsesh/long-tasks';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEndNotices } from '../end-notices';
import { failed, fakePhone, launch, NOW, stopped, task } from './task-fixture';

const MINUTE = 60_000;
const kind = 'video-import';
const started = { kind, createdAt: NOW - MINUTE } as const;
const running = (over: Partial<TaskRecord> = {}) => task('one', { ...started, ...over });
const done = (over: Partial<TaskRecord> = {}) => running({ state: { is: 'done' }, endedAt: NOW, ...over });
const asks = () => running({ state: { is: 'waiting', reason: 'climber-answer' } });

const settle = () => new Promise((resolve) => setTimeout(resolve));
function follow({ told = new Set<string>(), tasks = launch(fakePhone(), 'alex') } = {}) {
  const phone = { isAway: true, maySay: true, takes: true, beforeAnswer: () => {} };
  const show = vi.fn(async (_record: TaskRecord) => phone.takes);
  const notices = connectEndNotices({
    kind,
    tasks,
    isAway: () => phone.isAway,
    mayShow: async () => {
      phone.beforeAnswer();
      return phone.maySay;
    },
    show,
    told,
  });
  return { ...notices, tasks, phone, show, told };
}
let one: ReturnType<typeof follow>;
beforeEach(() => {
  one = follow();
});

describe('the message that a task ended', () => {
  it.each([
    ['is done', done()],
    ['needs them', asks()],
    ['failed', failed('one', started)],
  ])('is shown once when it %s with the climber away', async (_what, record) => {
    one.tasks.upsert(running());
    expect(one.show).not.toHaveBeenCalled();
    one.tasks.upsert(record);
    await settle();
    expect(one.show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'one', state: record.state }));
    // It can go on after an answer, and end again.
    one.tasks.upsert(running({ updatedAt: NOW + 1 }));
    one.tasks.upsert(done({ updatedAt: NOW + 2 }));
    await settle();
    expect(one.show).toHaveBeenCalledOnce();
  });

  it('stays away with the app in front, and for a climber who came back while the phone was asked', async () => {
    one.phone.isAway = false;
    one.tasks.upsert(running());
    one.tasks.upsert(done());
    await settle();
    const back = follow();
    back.phone.beforeAnswer = () => {
      back.phone.isAway = false;
    };
    back.tasks.upsert(running());
    back.tasks.upsert(done());
    await settle();
    expect(one.show).not.toHaveBeenCalled();
    expect(back.show).not.toHaveBeenCalled();
  });

  it.each([
    ['was stopped', stopped('one', started)],
    ['took no time', done({ createdAt: NOW - 1000 })],
    ['waits for signal', running({ state: { is: 'waiting', reason: 'signal' } })],
    ['is paused', running({ state: { is: 'paused', by: 'system' } })],
  ])('is not there for one that %s', async (_what, record) => {
    one.tasks.upsert(running({ createdAt: record.createdAt }));
    one.tasks.upsert(record);
    await settle();
    expect(one.show).not.toHaveBeenCalled();
  });

  it('is not there for another kind, one that was over before, or one that was told before a restart', async () => {
    one.tasks.upsert(task('post', { createdAt: NOW - MINUTE }));
    one.tasks.upsert(task('post', { state: { is: 'done' }, createdAt: NOW - MINUTE, endedAt: NOW }));
    one.tasks.upsert(done());
    const before = follow({ told: new Set(['one']) });
    before.tasks.upsert(running());
    before.tasks.upsert(done());
    await settle();
    expect(one.show).not.toHaveBeenCalled();
    expect(before.show).not.toHaveBeenCalled();
  });

  it('is told only once the phone took it, and without permission nobody is', async () => {
    one.phone.maySay = false;
    one.tasks.upsert(running());
    one.tasks.upsert(asks());
    await settle();
    expect(one.show).not.toHaveBeenCalled();
    one.phone.maySay = true;
    one.phone.takes = false;
    one.tasks.upsert(running({ updatedAt: NOW + 1 }));
    one.tasks.upsert(done({ updatedAt: NOW + 2 }));
    await settle();
    expect(one.show).toHaveBeenCalledOnce();
    expect(one.told.size).toBe(0);
  });

  it('goes with an account that signs out', async () => {
    one.tasks.upsert(running());
    one.phone.beforeAnswer = () => one.tasks.setOwner('sam');
    one.tasks.upsert(done());
    await settle();
    expect(one.show).not.toHaveBeenCalled();
  });
});

describe('who waits for the message', () => {
  it('is let go once it is out, and at once for a task that is not going', async () => {
    await one.settled('one');
    one.tasks.upsert(running());
    const order: string[] = [];
    one.show.mockImplementation(async () => {
      order.push('shown');
      return true;
    });
    const waiting = one.settled('one').then(() => order.push('let go'));
    await settle();
    expect(order).toEqual([]);
    one.tasks.upsert(done());
    // Also for who asks right after the end.
    const late = one.settled('one').then(() => order.push('late'));
    await Promise.all([waiting, late]);
    expect(order[0]).toBe('shown');
    expect(order.slice(1).toSorted()).toEqual(['late', 'let go']);
  });

  it.each(['its row goes', 'nobody listens any more'])('is let go when %s', async (what) => {
    one.tasks.upsert(running());
    const waiting = one.settled('one');
    if (what === 'its row goes') {
      one.tasks.remove('one');
    } else {
      one.leave();
    }
    await waiting;
    expect(one.show).not.toHaveBeenCalled();
  });
});
