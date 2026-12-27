import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { PostStatus } from '../post-queue';
import type { PostView } from '../post-views';
import { createPostingRun, postingNow } from '../posting-now';

const UPLOADING: PostStatus = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };
const FAILED: PostStatus = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true };
const DELETED: PostStatus = { kind: 'failed', reason: 'removed', canTryAgain: false };
const LIVE: PostStatus = { kind: 'live' };

const post = (id: string, status: PostStatus, percent = 0): PostView => ({
  id,
  climb: { boardName: 'kilter', uuid: id, name: id, angle: 40, isMirror: false },
  logUuid: null,
  edit: defaultEdit(10_000),
  clipMs: 10_000,
  bytes: 1,
  isCut: false,
  uri: id,
  status,
  percent: status.kind === 'live' ? 100 : percent,
});

describe('what the row says', () => {
  it.each([
    ['nothing', [], null],
    ['only ones that are up', [post('a', LIVE)], null],
    ['one that was deleted elsewhere', [post('a', DELETED)], null],
    ['one going up', [post('a', UPLOADING, 40)], { line: 'posting', number: 1, total: 1, percent: 40 }],
    [
      'one that is made ready',
      [post('a', { kind: 'preparing' })],
      { line: 'getting', number: 1, total: 1, preparing: 1, percent: null },
    ],
    [
      'the ones that are made ready before the ones that go up',
      [post('a', UPLOADING, 40), post('b', { kind: 'preparing' }), post('c', { kind: 'preparing' })],
      { line: 'getting', number: 2, total: 3, preparing: 2 },
    ],
    [
      'the next ones behind it',
      [post('a', UPLOADING, 40), post('b', { kind: 'queued' })],
      { line: 'posting', total: 2, percent: 20 },
    ],
    [
      'Wi-Fi first, then the queue',
      [post('a', { kind: 'waiting-for-wifi' }), post('b', { kind: 'queued' })],
      { line: 'wifi', onTheirWay: 2 },
    ],
    ['no signal', [post('a', { kind: 'waiting-for-signal' }, 30)], { line: 'signal', percent: 30 }],
    [
      'a question, whatever else goes on',
      [post('a', UPLOADING), post('b', { kind: 'mobile-data-question' })],
      { line: 'asks' },
    ],
    ['a failed one', [post('a', FAILED, 70)], { line: 'failed', failed: 1, onTheirWay: 0, percent: null }],
    ['both', [post('a', FAILED), post('b', UPLOADING, 10)], { line: 'posting', total: 1, failed: 1, percent: 10 }],
  ] as const)('%s', (_what, views, expected) => {
    const now = postingNow(views, 0);
    expect(now).toEqual(expected && expect.objectContaining(expected));
  });
});

describe('a run', () => {
  let views: readonly PostView[] = [];
  const heard = new Set<() => void>();
  const set = (...next: PostView[]) => {
    views = next;
    heard.forEach((listener) => listener());
  };
  const start = () => {
    const run = createPostingRun({
      views: { all: () => views },
      subscribe: (listener) => {
        heard.add(listener);
        return () => heard.delete(listener);
      },
    });
    const done = vi.fn();
    const changed = vi.fn();
    const stops = [run.onDone(done), run.subscribe(changed)];
    return { run, done, changed, stop: () => stops.forEach((end) => end()) };
  };
  beforeEach(() => {
    views = [];
    heard.clear();
  });

  it('counts on as they go up, and says once that all of them are', () => {
    const { run, done, stop } = start();
    set(post('a', UPLOADING), post('b', { kind: 'queued' }), post('c', { kind: 'queued' }));
    expect(run.now()).toMatchObject({ number: 1, total: 3 });
    set(post('a', LIVE), post('b', UPLOADING, 50), post('c', { kind: 'queued' }));
    expect(run.now()).toMatchObject({ number: 2, total: 3, percent: 50 });
    set(post('a', LIVE), post('b', LIVE), post('c', { kind: 'almost-live' }, 99));
    expect(done).not.toHaveBeenCalled();
    set(post('a', LIVE), post('b', LIVE), post('c', LIVE));
    expect(done.mock.calls.map(([up]) => up.map(({ id }: PostView) => id))).toEqual([['a', 'b', 'c']]);
    expect(run.now()).toBeNull();

    // The queue remembers them for a while. The next one starts at one again.
    set(post('a', LIVE), post('c', LIVE), post('d', UPLOADING));
    expect(run.now()).toMatchObject({ number: 1, total: 1 });
    set(post('a', LIVE), post('d', LIVE));
    expect(done.mock.lastCall?.[0]).toHaveLength(1);
    expect(done).toHaveBeenCalledTimes(2);
    stop();
    expect(heard.size).toBe(0);
  });

  it('says nothing of ones that were up already, failed, or left with their account', () => {
    set(post('old', LIVE));
    const { run, done } = start();
    set(post('old', LIVE), post('a', UPLOADING));
    set(post('old', LIVE), post('a', FAILED));
    expect(done).not.toHaveBeenCalled();
    expect(run.now()).toMatchObject({ line: 'failed', failed: 1 });
    set(post('b', UPLOADING), post('c', UPLOADING));
    set(post('b', LIVE), post('c', UPLOADING));
    set();
    expect(done).not.toHaveBeenCalled();
    expect(run.now()).toBeNull();
  });

  it('wakes nobody for a change that its line does not show', () => {
    const { run, changed } = start();
    set(post('a', UPLOADING, 40));
    const before = run.now();
    changed.mockClear();
    set(post('a', { ...UPLOADING, safeToLeave: false }, 40));
    expect(changed).not.toHaveBeenCalled();
    expect(run.now()).toBe(before);
    set(post('a', UPLOADING, 41));
    expect(changed).toHaveBeenCalledOnce();
  });
});
