// Android keeps the app running with a job for transfers and a service for local work. Either can be refused or lost
// while the other runs, and each source hears about its own.

import { describe, expect, it, vi } from 'vitest';
import { keepPostsRunning } from '../../video-post/background-work';
import { phone, run } from '../../video-post/__tests__/fake-card-phone';
import { shareWork, type KeeperState, type NativeWork, type WorkMode } from '../share-work';

/** Android's side by hand: whether the task began, and how each of its two keepers is. */
function fakeAndroid() {
  const keepers: Record<WorkMode, KeeperState> = { transfer: 'none', local: 'none' };
  const listeners = new Set<() => void>();
  const answers: ((isBegun: boolean) => void)[] = [];
  let expire: () => void = () => {};
  const native = {
    isAvailable: () => true,
    begin: vi.fn<NativeWork['begin']>(() => new Promise<boolean>((resolve) => answers.push(resolve))),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(),
    retry: vi.fn<NativeWork['retry']>(),
    keeperOf: (mode: WorkMode) => keepers[mode],
    onKeeperChange: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onExpired: (listener: (reason: 'system') => void) => {
      expire = () => listener('system');
      return () => {};
    },
    onExpiring: () => () => {},
    onAction: () => () => {},
  } satisfies NativeWork;
  const set = (change: Partial<typeof keepers>) => {
    Object.assign(keepers, change);
    listeners.forEach((listener) => listener());
  };
  return {
    native,
    set,
    begins: (change: Partial<typeof keepers>) => {
      Object.assign(keepers, change);
      // One start answers everyone who asked.
      answers.splice(0).forEach((answer) => answer(true));
    },
    expire: () => {
      Object.assign(keepers, { transfer: 'none', local: 'none' });
      expire();
    },
  };
}

const uploading = { title: 'Posting to Boardsesh', subtitle: 'Posting 1 of 2' };
const importing = { title: 'Importing your videos', subtitle: '40%', mode: 'local' } as const;
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A post that runs under its job, with a copy beside it. */
async function posting() {
  const android = fakeAndroid();
  const shared = shareWork(android.native);
  const post = shared.source('posting');
  const copy = shared.source('import');
  const asked = post.begin(uploading);
  android.begins({ transfer: 'running' });
  await expect(asked).resolves.toBe(true);
  return { ...android, post, copy };
}

describe('an answer for each source from what keeps its own kind of work', () => {
  it('tells the upload yes and the copy no when they ask together and the service is refused', async () => {
    const { native, begins, set } = fakeAndroid();
    const shared = shareWork(native);
    const post = shared.source('posting');
    const copy = shared.source('import');
    const heard: string[] = [];
    void post.begin(uploading).then((isKept) => heard.push(`posting ${isKept}`));
    void copy.begin(importing).then((isKept) => heard.push(`copy ${isKept}`));
    begins({ transfer: 'running', local: 'starting' });
    await settled();
    // The upload need not wait for the service.
    expect(heard).toEqual(['posting true']);
    expect([post.isBeginning(), copy.isBeginning()]).toEqual([false, true]);
    set({ local: 'none' });
    await settled();
    expect(heard).toEqual(['posting true', 'copy false']);
    expect([post.isOnCard(), copy.isOnCard(), copy.isBeginning()]).toEqual([true, false, false]);
  });

  it('drops a pending post on unmount so a refused transfer cannot strand the import service', async () => {
    const { native, begins, set } = fakeAndroid();
    const shared = shareWork(native);
    const copy = shared.source('import');
    const asked = copy.begin(importing);
    begins({ local: 'running', transfer: 'starting' });
    await asked;

    const postingPhone = phone();
    const post = shared.source('posting');
    const stop = keepPostsRunning({ ...postingPhone.io, work: post });
    await postingPhone.tap();
    await postingPhone.posts(run());
    expect(post.isBeginning()).toBe(true);
    stop();
    expect(native.update.mock.lastCall?.[0].needs).toEqual(['data']);
    set({ transfer: 'none' });
    await settled();
    expect(copy.isOnCard()).toBe(true);
    copy.end(true);
    expect(native.end).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('waits for the service when a copy joins a running upload', async () => {
    const { native, set, copy } = await posting();
    native.update.mockImplementationOnce(() => set({ local: 'starting' }));
    const asked = copy.begin(importing);
    expect([copy.isBeginning(), copy.isOnCard(), native.retry.mock.calls.length]).toEqual([true, false, 0]);
    set({ local: 'running' });
    await expect(asked).resolves.toBe(true);
    expect(copy.isOnCard()).toBe(true);
  });

  it('follows the service when it is lost, and when it is back after the climber opened the app', async () => {
    const { set, post, copy } = await posting();
    const asked = copy.begin(importing);
    set({ local: 'running' });
    await asked;
    const changed = vi.fn();
    copy.onCardChange(changed);
    set({ local: 'none' });
    expect([copy.isOnCard(), post.isOnCard(), changed.mock.calls.length]).toEqual([false, true, 1]);
    set({ local: 'running' });
    expect([copy.isOnCard(), changed.mock.calls.length]).toEqual([true, 2]);
    // The other way round: the network goes and the copy stays.
    set({ transfer: 'none' });
    expect([copy.isOnCard(), post.isOnCard()]).toEqual([true, false]);
  });

  it('keeps a refused copy on the card until it ends, and asks again when the climber does', async () => {
    const { native, set, post, copy } = await posting();
    await expect(copy.begin(importing)).resolves.toBe(false);
    expect(native.retry).toHaveBeenCalledTimes(1);
    // Still what the task needs, so the app asks for the service again when the climber is back in it.
    expect(native.update.mock.lastCall?.[0].needs).toEqual(['transfer', 'data']);
    native.retry.mockImplementationOnce(() => set({ local: 'running' }));
    await expect(copy.begin(importing)).resolves.toBe(true);
    post.end(true);
    expect(native.end).not.toHaveBeenCalled();
    copy.end(true);
    expect(native.end).toHaveBeenCalledTimes(1);
  });

  it('holds the job while a download that turned into unpacking waits for the service', async () => {
    const { native, set, post } = await posting();
    await expect(post.begin({ ...uploading, mode: 'local' })).resolves.toBe(false);
    expect([post.isOnCard(), native.end.mock.calls.length]).toEqual([false, 0]);
    set({ local: 'running', transfer: 'none' });
    expect(post.isOnCard()).toBe(true);
  });

  it('says no to a source that waits when it ends or the whole task does', async () => {
    const { set, expire, copy } = await posting();
    set({ local: 'starting' });
    const left = copy.begin(importing);
    copy.end(false);
    await expect(left).resolves.toBe(false);
    const stopped = copy.begin(importing);
    expire();
    await expect(stopped).resolves.toBe(false);
    expect([copy.isBeginning(), copy.isOnCard()]).toEqual([false, false]);
  });
});
