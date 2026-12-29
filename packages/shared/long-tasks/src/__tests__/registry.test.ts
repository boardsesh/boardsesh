import { describe, expect, it, vi } from 'vitest';
import { createTaskRegistry } from '../registry';
import type { Progress, TaskRecord } from '../types';
import { fakeClock, fraction, task, words } from './task-fixture';

function setUp() {
  const clock = fakeClock();
  return { clock, registry: createTaskRegistry(clock) };
}

describe('upsert', () => {
  it('tells only the task that ticked', () => {
    const { registry } = setUp();
    registry.upsert(task('one'));
    registry.upsert(task('two'));
    const heardOne = vi.fn();
    const heardTwo = vi.fn();
    const heardIds = vi.fn();
    registry.subscribeTask('one', heardOne);
    registry.subscribeTask('two', heardTwo);
    registry.subscribeIds(heardIds);
    registry.upsert(task('one', { progress: fraction(0.5) }));
    expect(heardOne).toHaveBeenCalledTimes(1);
    expect(heardTwo).not.toHaveBeenCalled();
    expect(heardIds).not.toHaveBeenCalled();
  });

  const phases = (current: number, phaseFraction: number | null): Progress => ({
    type: 'phases',
    phases: [
      { id: 'cut', weight: 1, words: words('cut') },
      { id: 'send', weight: 1, words: words('send') },
    ],
    current,
    phaseFraction,
  });
  const bytes = (done: number, total = 1_000): Progress => ({ type: 'units', done, total, unit: 'bytes' });
  const videos = (done: number, total = 1_000): Progress => ({ type: 'units', done, total, unit: 'videos' });

  it.each<[string, Partial<TaskRecord>, Partial<TaskRecord>, boolean]>([
    ['the same whole percent', { progress: fraction(0.421) }, { progress: fraction(0.429), updatedAt: 5_000 }, false],
    ['the next percent', { progress: fraction(0.42) }, { progress: fraction(0.43) }, true],
    ['the last percent', { progress: fraction(0.99) }, { progress: fraction(1) }, true],
    ['bytes within a percent', { progress: bytes(421) }, { progress: bytes(429) }, false],
    ['one more video within a percent', { progress: videos(421) }, { progress: videos(422) }, true],
    ['another unit', { progress: videos(5) }, { progress: { ...videos(5), unit: 'files' } as Progress }, true],
    ['unknown twice', { progress: { type: 'unknown' } }, { progress: { type: 'unknown' } }, false],
    ['unknown to known', { progress: { type: 'unknown' } }, { progress: fraction(0) }, true],
    ['a total that is found out', { progress: bytes(0, 0) }, { progress: bytes(0) }, true],
    ['equal phases built again', { progress: phases(1, 0.2) }, { progress: phases(1, 0.201) }, false],
    ['the next phase at the same percent', { progress: phases(0, 1) }, { progress: phases(1, 0) }, true],
    ['a phase that starts to know', { progress: phases(1, null) }, { progress: phases(1, 0) }, true],
    ['equal words built again', { subtitle: words('a') }, { subtitle: words('a') }, false],
    ['other words', { subtitle: words('a') }, { subtitle: { ...words('a'), params: { count: 1 } } }, true],
    ['an undefined key', {}, { subtitle: undefined }, false],
    ['another state', {}, { state: { is: 'paused', by: 'heat' } }, true],
    [
      'another reason to wait',
      { state: { is: 'waiting', reason: 'wifi' } },
      { state: { is: 'waiting', reason: 'signal' } },
      true,
    ],
    ['another tier', {}, { tier: { is: 'needs-app-open' } }, true],
  ])('%s', (_name, before, after, isTold) => {
    const { registry } = setUp();
    registry.upsert(task('one', before));
    const snapshot = registry.get('one');
    const heard = vi.fn();
    registry.subscribeTask('one', heard);
    registry.upsert(task('one', after));
    expect(heard).toHaveBeenCalledTimes(isTold ? 1 : 0);
    expect(registry.get('one') === snapshot).toBe(!isTold);
  });

  it('adds up small ticks until they show, and knows when the last one came', () => {
    const { registry } = setUp();
    registry.upsert(task('one', { progress: fraction(0.4), updatedAt: 1 }));
    const heard = vi.fn();
    registry.subscribeTask('one', heard);
    for (let tick = 1; tick <= 10; tick += 1) {
      registry.upsert(task('one', { progress: fraction(0.4 + tick / 1_000), updatedAt: 1 + tick }));
    }
    expect(heard).toHaveBeenCalledTimes(1);
    registry.upsert(task('one', { progress: fraction(0.411), updatedAt: 90 }));
    expect(registry.get('one')?.updatedAt).toBe(11);
    expect(registry.tickedAt('one')).toBe(90);
  });

  it('keeps the actions it has when none are given, and takes new ones without a word', () => {
    const { registry } = setUp();
    const stop = vi.fn();
    const pause = vi.fn();
    registry.upsert(task('one'), { stop });
    const heard = vi.fn();
    registry.subscribeTask('one', heard);
    registry.upsert(task('one', { progress: fraction(0.5) }));
    expect(registry.actions('one')).toEqual({ stop });
    registry.upsert(task('one', { progress: fraction(0.5) }), { pause });
    expect(registry.actions('one')).toEqual({ pause });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(registry.actions('nobody')).toBe(registry.actions('nobody either'));
  });
});

describe('the list', () => {
  it('stays the same array until a task is added, removed or moves', () => {
    const { registry } = setUp();
    expect(registry.ids()).toBe(registry.ids());
    registry.upsert(task('one'));
    registry.upsert(task('two', { createdAt: 2_000 }));
    const heard = vi.fn();
    registry.subscribeIds(heard);
    const before = registry.ids();
    registry.upsert(task('one', { progress: fraction(0.5) }));
    expect(registry.ids()).toBe(before);
    expect(heard).not.toHaveBeenCalled();
    registry.upsert(task('one', { state: { is: 'paused', by: 'user' } }));
    expect(registry.ids()).toEqual(['two', 'one']);
    registry.remove('two');
    expect(registry.ids()).toEqual(['one']);
    registry.remove('two');
    expect(heard).toHaveBeenCalledTimes(2);
    expect(before).toEqual(['one', 'two']);
  });

  it('orders running by start, then waiting, needs a look and finished', () => {
    const { registry } = setUp();
    const add = (id: string, changes: Partial<TaskRecord>) => registry.upsert(task(id, changes));
    add('done', { state: { is: 'done' }, createdAt: 1 });
    add('failed', { state: { is: 'failed', reason: words('x'), isRetryable: false }, createdAt: 9 });
    add('asks', { state: { is: 'waiting', reason: 'climber-answer' }, createdAt: 5 });
    add('stopped', { state: { is: 'stopped' }, createdAt: 7 });
    add('hot', { state: { is: 'paused', by: 'heat' }, createdAt: 4 });
    add('held', { state: { is: 'paused', by: 'system' }, createdAt: 3 });
    add('mine', { state: { is: 'paused', by: 'user' }, createdAt: 7 });
    add('queued', { state: { is: 'queued' }, createdAt: 8 });
    add('no-wifi', { state: { is: 'waiting', reason: 'wifi' }, createdAt: 6 });
    add('late', { createdAt: 1, startedAt: 50 });
    add('tie-b', { createdAt: 3, startedAt: 40 });
    add('tie-a', { createdAt: 4, startedAt: 40 });
    expect(registry.ids()).toEqual([
      'tie-a',
      'tie-b',
      'late',
      'no-wifi',
      'mine',
      'queued',
      'held',
      'hot',
      'asks',
      'stopped',
      'failed',
      'done',
    ]);
  });

  it('puts what nobody asked for last in its section', () => {
    const { registry } = setUp();
    registry.upsert(task('automatic', { origin: 'automatic', startedAt: 1 }));
    registry.upsert(task('mine', { startedAt: 2 }));
    registry.upsert(task('waits', { state: { is: 'queued' } }));
    expect(registry.ids()).toEqual(['mine', 'automatic', 'waits']);
  });
});

describe('what nobody asked for', () => {
  it('is last in its section', () => {
    const { registry } = setUp();
    registry.upsert(task('automatic', { origin: 'automatic', startedAt: 1 }));
    registry.upsert(task('mine', { startedAt: 2 }));
    registry.upsert(task('waits', { state: { is: 'queued' } }));
    expect(registry.ids()).toEqual(['mine', 'automatic', 'waits']);
  });
});

describe('what nobody asked for', () => {
  it('is last in its section', () => {
    const { registry } = setUp();
    registry.upsert(task('automatic', { origin: 'automatic', startedAt: 1 }));
    registry.upsert(task('mine', { startedAt: 2 }));
    registry.upsert(task('waits', { state: { is: 'queued' } }));
    expect(registry.ids()).toEqual(['mine', 'automatic', 'waits']);
  });
});

describe('listeners', () => {
  it('find everything in place when they are told', () => {
    const { registry } = setUp();
    const seen: unknown[] = [];
    registry.subscribeTask('one', () => seen.push([registry.get('one')?.id, registry.ids()]));
    registry.subscribeIds(() => seen.push([registry.get('one')?.id, registry.ids()]));
    registry.upsert(task('one'));
    registry.remove('one');
    expect(seen).toEqual([
      ['one', ['one']],
      ['one', ['one']],
      [undefined, []],
      [undefined, []],
    ]);
  });

  it('hear once when one of them changes a task while they are told', () => {
    const { registry } = setUp();
    const seen: string[] = [];
    registry.subscribeTask('one', () => {
      registry.upsert(task('two', { createdAt: 2_000 }));
      registry.upsert(task('one', { progress: fraction(0.5) }));
    });
    registry.subscribeTask('one', () => seen.push(`one at ${registry.get('one')?.progress.type}`));
    registry.subscribeTask('two', () => seen.push('two'));
    registry.subscribeIds(() => seen.push(registry.ids().join()));
    registry.upsert(task('one'));
    expect(seen).toEqual(['one at fraction', 'two', 'one,two']);
  });

  it('of the list hear once each when the first of them adds a task', () => {
    const { registry } = setUp();
    const heardFirst = vi.fn(() => registry.upsert(task('two', { createdAt: 2_000 })));
    const seenBySecond: (readonly string[])[] = [];
    const heardTask = vi.fn();
    registry.subscribeIds(heardFirst);
    registry.subscribeIds(() => seenBySecond.push(registry.ids()));
    registry.subscribeTask('two', heardTask);
    registry.upsert(task('one'));
    expect(seenBySecond).toEqual([['one', 'two']]);
    expect(heardTask).toHaveBeenCalledTimes(1);
    // The one that made the change hears of it, since it may have read the list before.
    expect(heardFirst).toHaveBeenCalledTimes(2);
  });

  it('are told of the next change after one of them throws', () => {
    const { registry } = setUp();
    const leave = registry.subscribeIds(() => {
      throw new Error('broken screen');
    });
    const heard = vi.fn();
    registry.subscribeIds(heard);
    expect(() => registry.upsert(task('one'))).toThrow('broken screen');
    leave();
    registry.upsert(task('two'));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(registry.ids()).toEqual(['one', 'two']);
  });

  it('can leave while they are told, and hear nothing after', () => {
    const { registry } = setUp();
    const second = vi.fn();
    let leaveSecond = () => {};
    const leaveFirst = registry.subscribeTask('one', () => {
      leaveFirst();
      leaveSecond();
    });
    leaveSecond = registry.subscribeTask('one', second);
    registry.upsert(task('one'));
    expect(second).not.toHaveBeenCalled();
    const third = vi.fn();
    registry.subscribeTask('one', third);
    leaveFirst();
    registry.remove('one');
    expect(third).toHaveBeenCalledTimes(1);
  });
});

describe('reset', () => {
  const fill = (registry: ReturnType<typeof setUp>['registry']) => {
    registry.upsert(task('mine-1', { owner: 'me' }), { stop: () => {} });
    registry.upsert(task('mine-2', { owner: 'me' }));
    registry.upsert(task('theirs', { owner: 'them' }));
    registry.upsert(task('nobodys', { owner: null }));
  };

  it('drops one owner with one word to the list', () => {
    const { registry } = setUp();
    fill(registry);
    const heardIds = vi.fn();
    const heardMine = vi.fn();
    const heardTheirs = vi.fn();
    registry.subscribeIds(heardIds);
    registry.subscribeTask('mine-1', heardMine);
    registry.subscribeTask('theirs', heardTheirs);
    registry.reset('me');
    expect(registry.ids()).toEqual(['nobodys', 'theirs']);
    expect(registry.get('mine-1')).toBeUndefined();
    expect(registry.tickedAt('mine-1')).toBeUndefined();
    expect(registry.actions('mine-1')).toEqual({});
    expect(heardIds).toHaveBeenCalledTimes(1);
    expect(heardMine).toHaveBeenCalledTimes(1);
    expect(heardTheirs).not.toHaveBeenCalled();
  });

  it('drops tasks of nobody with null, and every task without an owner', () => {
    const { registry } = setUp();
    fill(registry);
    registry.reset(null);
    expect(registry.ids()).toEqual(['mine-1', 'mine-2', 'theirs']);
    registry.reset();
    expect(registry.ids()).toEqual([]);
  });
});
