import { describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { createPostJobs, type JobProblem, type JobRun, type PostJob } from '../post-jobs';
import type { PostEngine } from '../post-engine-io';
import type { PostView, PostViews } from '../post-views';
import { fakeStorage } from './fake-storage';
import { withJobs } from '../posts-with-jobs';

/** Lets what was answered be heard. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

const climb = (uuid: string) => ({ boardName: 'kilter', uuid, name: uuid, angle: 40, isMirror: false });

function job(uuid: string, changes: Partial<PostJob> = {}) {
  const done = Promise.withResolvers<JobProblem | null>();
  const run = vi.fn((_go: JobRun) => done.promise);
  const dispose = vi.fn();
  const made: PostJob = {
    climb: climb(uuid),
    logUuid: null,
    edit: defaultEdit(10_000),
    clipMs: 10_000,
    bytes: 1,
    uri: `${uuid}.mp4`,
    run,
    dispose,
    saved: () => null,
    ...changes,
  };
  return { made, run, dispose, finish: done.resolve, fail: done.reject };
}

function start() {
  let count = 0;
  const report = vi.fn();
  const jobs = createPostJobs({
    makeId: () => `job-${(count += 1)}`,
    report,
    storage: fakeStorage(),
    isQueued: () => false,
    dropUncopied: () => {},
    session: () => 1,
  });
  jobs.setOwner('alex');
  const shown = () => jobs.views().map(({ climb: { uuid }, status }) => [uuid, status.kind]);
  return { jobs, report, shown };
}

const FAILED = { words: 'Its file is gone.', canTryAgain: true };

describe('posts that are made ready', () => {
  it('are all on the list at once, and go one after the other', async () => {
    const { jobs, shown } = start();
    const [first, second] = [job('a'), job('b')];
    jobs.add([first.made, second.made]);
    expect(shown()).toEqual([
      ['a', 'preparing'],
      ['b', 'preparing'],
    ]);
    expect(first.run.mock.calls[0][0].id).toBe('job-1');
    expect(second.run).not.toHaveBeenCalled();
    first.finish(null);
    await settle();
    expect(shown()).toEqual([['b', 'preparing']]);
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(second.run).toHaveBeenCalledOnce();
  });

  it('say which saved video they are about, until it is queued or went wrong', async () => {
    const { jobs } = start();
    const [first, second] = [job('a', { attemptId: 'one' }), job('b', { attemptId: 'two' })];
    jobs.add([first.made, second.made]);
    const posting = () => ['one', 'two', 'three'].filter((id) => jobs.isPosting(id));
    expect(posting()).toEqual(['one', 'two']);
    first.finish(null);
    await settle();
    expect(posting()).toEqual(['two']);
    second.finish(FAILED);
    await settle();
    expect(posting()).toEqual([]);
  });

  it('stay as failed with the reason, keep nothing after them waiting, and can go again', async () => {
    const { jobs, shown, report } = start();
    const [gone, broken, good] = [job('gone'), job('broken'), job('good')];
    const never = job('never', { problem: { words: 'Its log is gone.', canTryAgain: false } });
    jobs.add([gone.made, broken.made, good.made, never.made]);
    gone.finish(FAILED);
    broken.fail(new Error('disk'));
    good.finish(null);
    await settle();
    expect(shown()).toEqual([
      ['gone', 'failed'],
      ['broken', 'failed'],
      ['never', 'failed'],
    ]);
    expect(jobs.views()[0].status).toEqual({ kind: 'failed', reason: 'not-queued', ...FAILED });
    expect(report).toHaveBeenCalledOnce();
    expect([gone, broken, never].map(({ dispose }) => dispose.mock.calls)).toEqual([[], [], []]);

    gone.run.mockResolvedValueOnce(null);
    expect(jobs.tryAgain('job-1')).toBe('job-1');
    jobs.discard('job-2');
    expect(broken.dispose).toHaveBeenCalledOnce();
    expect(jobs.tryAgain('job-4')).toBeNull();
    expect(jobs.tryAgain('unknown')).toBeNull();
    await settle();
    expect(shown().map(([uuid]) => uuid)).toEqual(['never']);
    expect(gone.dispose).toHaveBeenCalledOnce();
    expect(never.run).not.toHaveBeenCalled();
  });

  it('can be taken back: a running one stops, and lets go of its file when it has', async () => {
    const { jobs, shown } = start();
    const [first, second] = [job('a'), job('b')];
    jobs.add([first.made, second.made]);
    jobs.discard('job-1');
    jobs.discard('job-2');
    expect(shown()).toEqual([]);
    expect(first.run.mock.calls[0][0].signal.aborted).toBe(true);
    expect([first.dispose.mock.calls.length, second.dispose.mock.calls.length]).toEqual([0, 1]);
    // What it says after that is nobody's news.
    first.finish(FAILED);
    await settle();
    expect(shown()).toEqual([]);
    expect(first.dispose).toHaveBeenCalledOnce();
  });

  it('go with the account', async () => {
    const { jobs, shown } = start();
    const [first, second] = [job('a'), job('b')];
    jobs.add([first.made, second.made]);
    jobs.setOwner('alex');
    expect(shown()).toHaveLength(2);
    jobs.setOwner(null);
    expect(shown()).toEqual([]);
    first.finish(null);
    await settle();
    expect(second.run).not.toHaveBeenCalled();
  });
});

describe('together with the queue', () => {
  function together() {
    const { jobs } = start();
    let queued: readonly PostView[] = [];
    const heard = new Set<() => void>();
    const queue = {
      setOwner: vi.fn(),
      tryAgain: vi.fn((id: string) => `again-${id}`),
      discard: vi.fn(),
      subscribe: (listener: () => void) => {
        heard.add(listener);
        return () => heard.delete(listener);
      },
    } as unknown as PostEngine;
    const inQueue: PostViews = {
      all: () => queued,
      byId: (id) => queued.find((view) => view.id === id) ?? null,
      onClimb: (_board, uuid) => queued.filter((view) => view.climb.uuid === uuid),
    };
    return {
      jobs,
      queue,
      ...withJobs(queue, inQueue, jobs),
      setQueued(next: readonly PostView[]) {
        queued = next;
        heard.forEach((listener) => listener());
      },
    };
  }

  it('is one list, with one of each, and the same one until something changes', async () => {
    const { posts, views, setQueued } = together();
    const listener = vi.fn();
    const stop = posts.subscribe(listener);
    const [first, second] = [job('a'), job('b')];
    posts.add([first.made, second.made]);
    expect(listener).toHaveBeenCalled();
    const list = views.all();
    expect(list.map(({ id }) => id)).toEqual(['job-1', 'job-2']);
    expect(views.all()).toBe(list);
    expect(views.onClimb('kilter', 'b').map(({ id }) => id)).toEqual(['job-2']);

    // The queue has its copy, and the job is not done yet.
    setQueued([{ ...list[0], status: { kind: 'queued' } }]);
    expect(views.all().map(({ id, status }) => [id, status.kind])).toEqual([
      ['job-1', 'queued'],
      ['job-2', 'preparing'],
    ]);
    expect(views.byId('job-1')?.status.kind).toBe('queued');
    first.finish(null);
    await settle();
    expect(views.all()).toHaveLength(2);
    stop();
    listener.mockClear();
    setQueued([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('sends each answer to whoever has the video', async () => {
    const { posts, queue } = together();
    const failing = job('a');
    posts.add([failing.made]);
    failing.finish(FAILED);
    await settle();
    expect(posts.tryAgain('job-1')).toBe('job-1');
    expect(queue.tryAgain).not.toHaveBeenCalled();
    expect(posts.tryAgain('other')).toBe('again-other');
    posts.discard('job-1');
    expect(queue.discard).toHaveBeenCalledWith('job-1');
    posts.setOwner(null);
    expect(queue.setOwner).toHaveBeenCalledWith(null);
  });
});
