import { describe, expect, it, vi } from 'vitest';
import { failed, fakePhone, launch, NOW, stopped, task } from './task-fixture';

const NOBODYS = { owner: null, kind: 'wled-install' } as const;

describe('what outlives a restart', () => {
  it('writes when a task ends badly and when it is over with, never on a tick', () => {
    const phone = fakePhone();
    const tasks = launch(phone, 'alex');
    phone.writes.length = 0;
    for (let percent = 0; percent < 50; percent += 1) {
      const progress = { type: 'fraction', fraction: percent / 100 } as const;
      tasks.upsert(task('one', { progress, updatedAt: NOW + percent }));
    }
    expect(phone.writes).toEqual([]);

    tasks.upsert(failed('one'));
    tasks.upsert(failed('one', { updatedAt: NOW + 90 }));
    expect(phone.writes).toEqual(['account:alex']);
    expect(launch(phone, 'alex').ids()).toEqual(['one']);

    tasks.upsert(task('one', { state: { is: 'queued' } }));
    expect(phone.writes).toHaveLength(2);
    expect(launch(phone, 'alex').ids()).toEqual([]);
  });

  it('writes again when what a kept row says changes', () => {
    const phone = fakePhone();
    const tasks = launch(phone, 'alex');
    tasks.upsert(failed('one'));
    phone.writes.length = 0;
    const noSpace = {
      is: 'failed',
      reason: { namespace: 'common', key: 'longTasks.noSpace' },
      isRetryable: false,
    } as const;
    tasks.upsert(failed('one', { state: noSpace }));
    tasks.upsert(failed('one', { state: noSpace, title: { namespace: 'common', key: 'longTasks.renamed' } }));
    tasks.upsert(
      failed('one', { state: noSpace, title: { namespace: 'common', key: 'longTasks.renamed' }, canStop: false }),
    );
    expect(phone.writes).toHaveLength(2);
    const back = launch(phone, 'alex').get('one');
    expect([back?.state, back?.title.key]).toEqual([noSpace, 'longTasks.renamed']);
  });

  it('writes nothing in a launch with the flag off, but still reads and forgets', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'));
    phone.writes.length = 0;
    const tasks = launch(phone, 'alex', () => false);
    expect(tasks.ids()).toEqual(['one']);
    tasks.upsert(failed('two'));
    tasks.remove('one');
    expect(phone.writes).toEqual([]);
    tasks.forgetAccounts();
    expect(phone.disk.size).toBe(0);
  });

  it('drops the rows of a kind that its engine no longer knows, for good', () => {
    const phone = fakePhone();
    const before = launch(phone, 'alex');
    ['ghost', 'listed', 'told', 'adopted'].forEach((id) => before.upsert(failed(id)));
    before.upsert(failed('other', { kind: 'data-export' }));
    const tasks = launch(phone, 'alex');
    tasks.upsert(failed('told'));
    tasks.upsert(failed('new'));
    tasks.adopt('adopted', { retry: vi.fn() });
    tasks.dropUnclaimed('video-post', ['listed']);
    const left = ['adopted', 'listed', 'new', 'other', 'told'];
    expect([...tasks.ids()].sort()).toEqual(left);
    expect([...launch(phone, 'alex').ids()].sort()).toEqual(left);
  });

  it('brings a row back with nothing to do but clear it, for good', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'), { retry: vi.fn(), stop: vi.fn() });
    const tasks = launch(phone, 'alex');
    expect(tasks.actionNames('one')).toBe('clear');
    tasks.actions('one').clear?.();
    expect(tasks.ids()).toEqual([]);
    expect(launch(phone, 'alex').ids()).toEqual([]);
  });

  it('lets an adapter take over a row that came back', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'));
    const tasks = launch(phone, 'alex');
    const heard = vi.fn();
    tasks.subscribeActions(heard);
    const retry = vi.fn(() => tasks.upsert(task('one', { state: { is: 'queued' } }), {}));

    expect(tasks.adopt('one', { retry })).toBe(true);
    expect(tasks.actionNames('one')).toBe('retry,clear');
    expect(heard).toHaveBeenCalledTimes(1);
    tasks.actions('one').retry?.();
    expect(tasks.get('one')?.state.is).toBe('queued');
    expect(tasks.actionNames('one')).toBe('');
    expect(launch(phone, 'alex').ids()).toEqual([]);
    expect(tasks.adopt('nowhere', { retry })).toBe(false);
  });

  it('does not write over the rows of nobody it has not read yet', () => {
    const phone = fakePhone();
    launch(phone, null).upsert(failed('before', NOBODYS));
    const tasks = launch(phone);
    tasks.upsert(stopped('now', NOBODYS));
    expect([...launch(phone, null).ids()].sort()).toEqual(['before', 'now']);
  });
});

describe('whose tasks there are', () => {
  it('lets in the tasks of the account and of nobody', () => {
    const tasks = launch(fakePhone(), 'alex');
    tasks.upsert(task('hers'));
    tasks.upsert(task('nobodys', NOBODYS));
    tasks.upsert(task('his', { owner: 'sam' }));
    expect([...tasks.ids()].sort()).toEqual(['hers', 'nobodys']);
  });

  it('refuses a task of nobody unless its kind has nothing to do with an account', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const phone = fakePhone();
    const tasks = launch(phone, null);
    tasks.upsert(failed('post', { owner: null }));
    tasks.upsert(failed('download', { owner: null, kind: 'board-download' }));
    tasks.upsert(failed('light', NOBODYS));
    expect(tasks.ids()).toEqual(['light']);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
    // One that got onto the phone some other way doesn't come back either.
    phone.storage().write(null, [failed('post', { owner: null })]);
    expect(launch(phone, null).ids()).toEqual([]);
  });

  it('forgets an account in memory and on the phone, and its engine a step behind', () => {
    const phone = fakePhone();
    const tasks = launch(phone, 'alex');
    tasks.upsert(task('running'));
    tasks.upsert(failed('failed'));
    tasks.upsert(failed('nobodys', NOBODYS));

    tasks.forgetAccounts();
    tasks.upsert(failed('late'));
    expect(tasks.ids()).toEqual(['nobodys']);
    expect([...phone.disk.keys()]).toEqual(['device']);
    expect(tasks.owner()).toBeNull();

    tasks.setOwner(null);
    tasks.setOwner('sam');
    expect(tasks.ids()).toEqual(['nobodys']);
  });

  it('forgets an account whose sign-out never ran once the next one is there', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'));
    expect(launch(phone, 'sam').ids()).toEqual([]);
    expect(launch(phone, 'alex').ids()).toEqual([]);
  });

  it('keeps the rows while nobody is signed in: only a sign-out takes them', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'));
    expect(launch(phone, null).ids()).toEqual([]);
    expect(launch(phone, 'alex').ids()).toEqual(['one']);
  });

  it('tells an adapter of a new owner once their rows are back', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('one'));
    const tasks = launch(phone);
    const seen: unknown[] = [];
    tasks.subscribeOwner(() => seen.push([tasks.owner(), ...tasks.ids()]));
    tasks.setOwner('alex');
    tasks.setOwner('alex');
    tasks.forgetAccounts();
    tasks.forgetAccounts();
    expect(seen).toEqual([['alex', 'one'], [null]]);
  });
});
