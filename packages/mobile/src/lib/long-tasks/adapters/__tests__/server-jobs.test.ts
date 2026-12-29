import type { TaskState, Words } from '@boardsesh/long-tasks';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failed, fakePhone, launch } from '../../__tests__/task-fixture';
import type { ServerJobKind } from '../server-jobs';
import { watching } from './server-jobs-fixture';

const words = (key: string): Words => ({ namespace: 'common', key });
const FAILED: TaskState = { is: 'failed', reason: words('gone'), isRetryable: false };
const DONE: TaskState = { is: 'done' };
const retry = { start: vi.fn(async () => {}), failedWords: words('refused') };

/** Jobs as `{ kilter: state }`. A query with a second part is about that job only. */
const kind: ServerJobKind = {
  kind: 'logbook-import',
  notifyOnDone: 'never',
  reads: {
    jobs: ({ data, queryKey }) => ({
      jobs: Object.entries(data as Record<string, TaskState>).map(([key, state]) => ({
        key,
        state,
        title: words('title'),
        home: { path: '/import-logbook' },
        retry,
      })),
      covers: (key) => queryKey[1] === undefined || queryKey[1] === key,
    }),
  },
};
const ALL = ['jobs'];
const ID = 'logbook-import:kilter';
const saved = (id = ID) => failed(id, { kind: 'logbook-import', state: FAILED });

/** A phone that a run before this one left failed rows on. */
function phoneWith(...ids: string[]) {
  const phone = fakePhone();
  const before = launch(phone, 'alex');
  ids.forEach((id) => before.upsert(saved(id)));
  return phone;
}

beforeEach(() => retry.start.mockClear());

describe('work on the server as tasks', () => {
  it('goes on with the app closed, and has nothing to press while it is at work', () => {
    const { answer, only, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    expect(only()).toMatchObject({
      id: ID,
      owner: 'alex',
      progress: { type: 'unknown' },
      tier: { is: 'keeps-going', via: 'server' },
      origin: 'user',
      canStop: false,
      canPause: false,
    });
    expect(tasks.actionNames(ID)).toBe('');
  });

  it('reads what was in the cache before it was connected', () => {
    const { answer, connect, leave, only, queryClient, tasks } = watching([kind]);
    leave();
    expect(queryClient.getQueryCache().hasListeners()).toBe(false);
    answer(ALL, { kilter: { is: 'queued' } });
    expect(tasks.ids()).toEqual([]);
    connect();
    expect(only()?.state).toEqual({ is: 'queued' });
  });

  it('moves its times only when the state does', () => {
    const { answer, clock, only } = watching([kind]);
    answer(ALL, { kilter: { is: 'waiting', reason: 'ahead-in-line', ahead: 3 } });
    const first = clock.at;
    answer(ALL, { kilter: { is: 'waiting', reason: 'ahead-in-line', ahead: 3 } });
    expect(only()).toMatchObject({ createdAt: first, updatedAt: first });
    answer(ALL, { kilter: { is: 'waiting', reason: 'ahead-in-line', ahead: 2 } });
    expect(only()).toMatchObject({ createdAt: first, updatedAt: clock.at });
    answer(ALL, { kilter: { is: 'running' } });
    const started = clock.at;
    answer(ALL, { kilter: { is: 'running' } });
    expect(only()).toMatchObject({ startedAt: started, updatedAt: started });
    answer(ALL, { kilter: DONE });
    const ended = clock.at;
    answer(ALL, { kilter: DONE });
    expect(only()).toMatchObject({ startedAt: started, updatedAt: ended, endedAt: ended });
  });

  it('tells nobody about an answer that says the same', () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    const hear = vi.fn();
    tasks.subscribeTask(ID, hear);
    tasks.subscribeIds(hear);
    answer(ALL, { kilter: { is: 'running' } });
    expect(hear).not.toHaveBeenCalled();
  });

  it('has no row for what had ended before anybody watched', () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, { kilter: DONE, tension: FAILED });
    expect(tasks.ids()).toEqual([]);
  });

  it('can be cleared and tried again once it ended, and stays cleared', () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    expect(tasks.actionNames(ID)).toBe('retry,clear');
    tasks.actions(ID).retry?.();
    expect(retry.start).toHaveBeenCalledOnce();
    tasks.actions(ID).clear?.();
    answer(ALL, { kilter: FAILED });
    expect(tasks.ids()).toEqual([]);
  });

  it('says so when trying again did not get through, until something else happens', async () => {
    const { answer, clock, only, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    const pressAgain = async () => {
      clock.at += 1000;
      retry.start.mockRejectedValueOnce(new Error('no signal'));
      tasks.actions(ID).retry?.();
      await vi.waitFor(() => expect(only()?.updatedAt).toBe(clock.at));
    };
    const refused = { state: { ...FAILED, reason: words('refused') } };
    await pressAgain();
    expect(only()).toMatchObject(refused);
    expect(tasks.actionNames(ID)).toBe('retry,clear');
    // The same words again are news too: they pressed again.
    const hear = vi.fn();
    tasks.subscribeTask(ID, hear);
    await pressAgain();
    expect(hear).toHaveBeenCalledOnce();
    const pressedAt = clock.at;
    // The server says what it said before.
    answer(ALL, { kilter: FAILED });
    expect(only()).toMatchObject({ ...refused, updatedAt: pressedAt, endedAt: pressedAt });
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    expect(only()?.state).toEqual(FAILED);
  });

  it('leaves a row alone that moved on while trying again failed', async () => {
    const { answer, only, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    retry.start.mockRejectedValueOnce(new Error('no signal'));
    tasks.actions(ID).retry?.();
    answer(ALL, { kilter: { is: 'running' } });
    await Promise.resolve();
    await Promise.resolve();
    expect(only()?.state).toEqual({ is: 'running' });
  });

  it('takes a failed row away once the job went through elsewhere', () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    answer(ALL, { kilter: DONE });
    expect(tasks.ids()).toEqual([]);
  });

  it('drops a job that a new answer leaves out, and no other', () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' }, tension: { is: 'running' } });
    answer(['jobs', 'kilter'], {});
    expect(tasks.ids()).toEqual(['logbook-import:tension']);
  });

  it('goes by the newest of two answers about one job', () => {
    const { answer, queryClient, only } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    queryClient.setQueryData(['jobs', 'kilter'], { kilter: { is: 'queued' } }, { updatedAt: 1 });
    expect(only()?.state).toEqual({ is: 'running' });
    answer(['jobs', 'kilter'], { kilter: DONE });
    expect(only()?.state).toEqual(DONE);
  });

  it('lets go of a job at work when its answer leaves the cache, and keeps one that ended', () => {
    const { answer, queryClient, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' }, tension: { is: 'running' } });
    answer(ALL, { kilter: FAILED, tension: { is: 'running' } });
    queryClient.removeQueries({ queryKey: ALL });
    expect(tasks.ids()).toEqual([ID]);
  });

  it('waits for the account, and leaves with it', () => {
    const { answer, queryClient, tasks } = watching([kind], { owner: null });
    answer(ALL, { kilter: { is: 'running' } });
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    expect(tasks.ids()).toEqual([ID]);
    // The cache still holds alex's answer for a moment.
    tasks.setOwner('sam');
    expect(tasks.ids()).toEqual([]);
    queryClient.clear();
    answer(ALL, { kilter: { is: 'queued' } });
    expect(tasks.get(ID)).toMatchObject({ owner: 'sam', state: { is: 'queued' } });
  });

  it("does not judge the next account's saved rows by the answers of the one before", () => {
    const { answer, tasks } = watching([kind]);
    answer(ALL, {});
    tasks.forgetAccounts();
    tasks.setOwner('sam');
    tasks.upsert({ ...saved(), owner: 'sam' });
    // Alex's empty list is still in the cache, and would take the row away.
    answer(['jobs', 'tension'], {});
    expect(tasks.ids()).toEqual([ID]);
    answer(ALL, {});
    expect(tasks.ids()).toEqual([]);
  });

  it('ignores an answer that was asked for by the account before, straight from one to the other', async () => {
    const { queryClient, tasks } = watching([kind]);
    let land = (_jobs: Record<string, TaskState>) => {};
    const asked = queryClient.fetchQuery({
      queryKey: ALL,
      queryFn: () => new Promise<Record<string, TaskState>>((resolve) => (land = resolve)),
    });
    tasks.setOwner('sam');
    land({ kilter: { is: 'running' } });
    await asked;
    expect(tasks.ids()).toEqual([]);
    await queryClient.fetchQuery({ queryKey: ALL, queryFn: async () => ({ kilter: { is: 'queued' } }) });
    expect(tasks.get(ID)).toMatchObject({ owner: 'sam', state: { is: 'queued' } });
  });

  it('ignores the answer of the account before when a cancelled request puts it back', async () => {
    const { answer, queryClient, tasks } = watching([kind]);
    answer(ALL, { kilter: { is: 'running' } });
    tasks.setOwner('sam');
    void queryClient.fetchQuery({ queryKey: ALL, queryFn: () => new Promise(() => {}) }).catch(() => {});
    await queryClient.cancelQueries({ queryKey: ALL });
    expect(queryClient.getQueryData(ALL)).toEqual({ kilter: { is: 'running' } });
    expect(tasks.ids()).toEqual([]);
  });

  it('drops a ghost only after an answer that is about it', () => {
    const { answer, tasks } = watching([kind], { phone: phoneWith(ID, 'logbook-import:tension') });
    expect(tasks.ids()).toHaveLength(2);
    answer(['jobs', 'tension'], {});
    expect(tasks.ids()).toEqual([ID]);
    answer(ALL, {});
    expect(tasks.ids()).toEqual([]);
  });

  it('takes a saved row over when the server still says so', () => {
    const phone = phoneWith(ID);
    const { answer, only, tasks } = watching([kind], { phone });
    const { endedAt } = only() ?? {};
    answer(ALL, { kilter: FAILED });
    expect(only()).toMatchObject({ state: FAILED, endedAt, tier: { is: 'keeps-going' } });
    expect(tasks.actionNames(ID)).toBe('retry,clear');
  });

  it('writes nothing with the flag off', () => {
    const { answer, phone } = watching([kind], { maySave: () => false });
    phone.writes.length = 0;
    answer(ALL, { kilter: { is: 'running' } });
    answer(ALL, { kilter: FAILED });
    expect(phone.writes).toEqual([]);
    expect([...phone.disk.keys()]).toEqual([]);
  });

  it('asks the server nothing', () => {
    const { answer, queryClient } = watching([kind]);
    const fetching = vi.spyOn(queryClient, 'fetchQuery');
    answer(ALL, { kilter: { is: 'running' } });
    expect(fetching).not.toHaveBeenCalled();
    expect(queryClient.getQueryCache().find({ queryKey: ALL })?.getObserversCount()).toBe(0);
  });
});
