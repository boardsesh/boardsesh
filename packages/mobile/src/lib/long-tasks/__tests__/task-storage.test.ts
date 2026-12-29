import { describe, expect, it, vi } from 'vitest';
import { MAX_SAVED_TASKS, SAVED_TASK_LIFE_MS } from '../saved-tasks';
import { createTaskStorage } from '../task-storage';
import { failed, fakePhone, NOW, stopped, task } from './task-fixture';

const KEY = 'account:alex';
const readAfter = (change: (saved: { version: unknown; tasks: Record<string, unknown>[] }) => void) => {
  const phone = fakePhone();
  phone.storage().write('alex', [failed('one'), stopped('two')]);
  const saved = JSON.parse(phone.disk.get(KEY) ?? '');
  change(saved);
  phone.disk.set(KEY, JSON.stringify(saved));
  return phone
    .storage()
    .read('alex')
    .map(({ id }) => id);
};

describe('what is kept of a task', () => {
  it('comes back with all a row shows and nothing to stop, pause or announce', () => {
    const phone = fakePhone();
    const record = failed('one', {
      subtitle: { namespace: 'common', key: 'longTasks.byWifi' },
      progress: { type: 'units', done: 3, total: 12, unit: 'videos' },
      startedAt: NOW - 4_000,
      canPause: true,
      confirmStop: true,
    });
    phone.storage().write('alex', [record]);
    expect(phone.storage().read('alex')).toEqual([
      {
        ...record,
        tier: { is: 'needs-app-open' },
        canStop: false,
        canPause: false,
        confirmStop: false,
        notifyOnDone: 'never',
      },
    ]);
  });

  it('keeps how far the phases got as one number', () => {
    const phone = fakePhone();
    const phase = (id: string) => ({ id, weight: 1, words: { namespace: 'common', key: id } });
    const progress = { type: 'phases', phases: [phase('a'), phase('b')], current: 1, phaseFraction: 0.5 } as const;
    phone.storage().write('alex', [failed('one', { progress })]);
    expect(phone.storage().read('alex')[0]?.progress).toEqual({ type: 'fraction', fraction: 0.75 });
  });

  it('is only for tasks that failed or were stopped', () => {
    const phone = fakePhone();
    const others = [task('a'), task('b', { state: { is: 'done' } }), task('c', { state: { is: 'queued' } })];
    phone.storage().write('alex', [...others, stopped('d')]);
    expect(
      phone
        .storage()
        .read('alex')
        .map(({ id }) => id),
    ).toEqual(['d']);
    phone.storage().write('alex', others);
    expect(phone.disk.size).toBe(0);
  });

  it('is the newest 50', () => {
    const phone = fakePhone();
    const many = Array.from({ length: MAX_SAVED_TASKS + 5 }, (_, at) => failed(`t${at}`, { endedAt: NOW - 100 + at }));
    phone.storage().write('alex', many);
    const ids = phone
      .storage()
      .read('alex')
      .map(({ id }) => id);
    expect(ids).toHaveLength(MAX_SAVED_TASKS);
    expect(ids).toContain('t54');
    expect(ids).not.toContain('t4');
  });

  it('goes after a week', () => {
    const phone = fakePhone();
    phone.storage().write('alex', [failed('old', { endedAt: NOW - 1_000 }), failed('new')]);
    phone.setTime(NOW - 1_000 + SAVED_TASK_LIFE_MS);
    expect(
      phone
        .storage()
        .read('alex')
        .map(({ id }) => id),
    ).toEqual(['new']);
  });

  it('is a list per owner, and nobody is an owner too', () => {
    const phone = fakePhone();
    phone.storage().write('alex', [failed('hers')]);
    phone.storage().write(null, [failed('nobodys', { owner: null })]);
    expect(phone.storage().read('sam')).toEqual([]);
    expect(phone.storage().read(null)).toMatchObject([{ id: 'nobodys', owner: null }]);
    phone.storage().forgetAccounts(null);
    expect([...phone.disk.keys()]).toEqual(['device']);
  });
});

describe('reading what is on the phone', () => {
  it.each([
    '',
    '{',
    'null',
    '[]',
    '42',
    '{"version":1}',
    '{"version":1,"tasks":{}}',
    '{"version":1,"tasks":[null,7,[]]}',
  ])('finds nothing in %j', (saved) => {
    const phone = fakePhone();
    phone.disk.set(KEY, saved);
    expect(phone.storage().read('alex')).toEqual([]);
  });

  it('leaves the list of another version', () => {
    expect(readAfter((saved) => (saved.version = 0))).toEqual([]);
    expect(readAfter((saved) => (saved.version = 2))).toEqual([]);
  });

  it.each([
    ['a kind it does not know', { kind: 'moon-landing' }],
    ['a kind that is a name every object has', { kind: 'toString' }],
    ['no id', { id: '' }],
    ['no title', { title: { key: 'x' } }],
    ['a title with something else in it', { title: { namespace: 'common', key: 'x', params: { climb: {} } } }],
    ['a state that is not an end', { state: { is: 'running' } }],
    ['a failure without a reason', { state: { is: 'failed' } }],
    ['no screen to open', { home: { path: 'https://example.com' } }],
    ['a time that is not one', { updatedAt: 'yesterday' }],
  ])('drops only the row with %s', (_what, changes) => {
    expect(readAfter(({ tasks }) => Object.assign(tasks[0] ?? {}, changes))).toEqual(['two']);
  });

  it('keeps a row whose progress or second line it cannot read', () => {
    expect(readAfter(({ tasks }) => Object.assign(tasks[0] ?? {}, { progress: 9, subtitle: 'x' }))).toEqual([
      'one',
      'two',
    ]);
  });

  it('goes on without storage', () => {
    const open = vi.fn(() => {
      throw new Error('no storage');
    });
    const storage = createTaskStorage(() => NOW, open);
    expect(open).not.toHaveBeenCalled();
    storage.write('alex', [failed('one')]);
    storage.forgetAccounts(null);
    expect(storage.read('alex')).toEqual([]);
  });
});
