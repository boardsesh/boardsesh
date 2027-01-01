import { beforeEach, describe, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, text: string) => void disk.set(key, text),
    remove: (key: string) => disk.delete(key),
    getAllKeys: () => [...disk.keys()],
  }),
}));
vi.mock('../kept-videos', () => ({ keptVideos: {} }));
vi.mock('../video-parts', () => ({ videoParts: {} }));
vi.mock('../saved-posts', async (original) => ({ ...(await original<object>()), forgetAccounts: () => {} }));

import { defaultEdit } from '@boardsesh/video-edit';
import { LibraryItem } from '../../attempts/link-version';
import type { Archive } from '../../attempts/use-archive';
import { clearVideoPosts } from '../clear-video-posts';
import { jobStorage, postStorage } from '../post-storage';
import { createPostJobs, type JobProblem, type JobRun, type PostJob } from '../post-jobs';
import { asItIsNow, parseMarkers, savedSend, type SavedSend } from '../post-markers';
import { choice } from './approved-send';
import { restart, signedIn, type FakeApp } from './fake-phone';
import { fakeStorage } from './fake-storage';
import type { PostsState } from '../post-engine-io';
import { queueOfJobs } from '../queue-of-jobs';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c33';
const uuid = (at: number) => `${ID}${String(at).padStart(2, '0')}`;
const settled = () => new Promise((resolve) => setTimeout(resolve));
const send = (changes = {}) => {
  const approved = choice('a');
  return { ...approved, attempt: { ...approved.attempt, id: uuid(1), ...changes } };
};

let kept: Map<string, string>;
let queued: Set<string>;
let made: number;
beforeEach(() => {
  kept = new Map();
  queued = new Set();
  made = 10;
});

/** The app from its start: only what is on the phone is the same as before. */
function start(owner: string | null = 'alex') {
  const jobs = createPostJobs({
    makeId: () => uuid((made += 1)),
    report: vi.fn(),
    storage: fakeStorage(kept),
    isQueued: (id) => queued.has(id),
    dropUncopied: () => {},
    session: () => 1,
  });
  jobs.setOwner(owner);
  jobs.wake();
  return jobs;
}
function job(saved: SavedSend | null) {
  const done = Promise.withResolvers<JobProblem | null>();
  const run = vi.fn((_go: JobRun) => done.promise);
  const { attempt, edit, log } = send();
  const { climb } = log.target;
  const all: PostJob = {
    climb,
    edit,
    run,
    uri: 'file:///private/a.mp4',
    logUuid: log.uuid,
    clipMs: attempt.durationMs,
    bytes: attempt.bytes,
    dispose: vi.fn(),
    saved: () => saved,
  };
  return { all, run, finish: done.resolve };
}
const markers = (owner = 'alex') => parseMarkers(kept.get(owner) ?? null);
const shown = (jobs: ReturnType<typeof start>) =>
  jobs.views().map(({ status }) => [status.kind, status.kind === 'failed' && status.canTryAgain]);

describe('what is written down while a send is made ready', () => {
  it('is there from Post on, without an address of a file or of their photos, until the queue has it', async () => {
    const jobs = start();
    const attempt = { link: 'here' as const, libraryItem: new LibraryItem('ph://their-photos') };
    const { all, finish } = job(savedSend(send(attempt)));
    jobs.add([all]);
    expect(markers()).toMatchObject([
      {
        id: uuid(11),
        climb: { name: 'Mountain' },
        logUuid: 'log-a',
        edit: { trim: { startMs: 3000, endMs: 10000 } },
        send: { attempt: { id: uuid(1) }, log: { audience: 'public' } },
      },
    ]);
    expect(kept.get('alex')).not.toMatch(/ph:|file:|their-photos/);
    finish(null);
    await settled();
    expect(kept.size).toBe(0);
  });

  it('still asks for a look at the end after a restart', () => {
    const jobs = start();
    jobs.add([job(savedSend(send({ checkFinishBeforePost: true }))).all]);
    expect(markers()[0].send?.attempt.checkFinishBeforePost).toBe(true);
  });

  it('has only what is known to be needed, whatever else an attempt or a log gets', () => {
    const approved = send({ secret: 'where', canEvict: true, transferPending: true });
    const log = Object.assign(approved.log, { secret: 'who' });
    const text = JSON.stringify(savedSend({ ...approved, log }));
    expect(text).not.toMatch(/secret|canEvict|transferPending|settle/);
  });

  it('has how big they said the wall was, and an older one without that is still there', () => {
    const jobs = start();
    jobs.add([job(savedSend({ ...send(), wallSize: { id: 25 } })).all]);
    expect(markers()[0].send).toMatchObject({ boardUuid: null, wallSizeId: 25 });
    const older = (kept.get('alex') ?? '').replace('"wallSizeId":25,', '');
    expect(older).not.toMatch(/wallSizeId/);
    expect(parseMarkers(older)[0].send).toMatchObject({ boardUuid: null, wallSizeId: null });
  });

  it('goes when they remove it, and when they sign out', () => {
    const jobs = start();
    jobs.add([job(null).all, job(null).all]);
    jobs.discard(uuid(12));
    expect(markers().map(({ id }) => id)).toEqual([uuid(11)]);
    jobs.stop();
    expect(kept.size).toBe(0);
  });

  it('stays when a session runs out, and is there for the same account only', () => {
    const jobs = start();
    jobs.add([job(savedSend(send())).all]);
    jobs.setOwner(null);
    expect([jobs.views(), markers().length]).toEqual([[], 1]);
    jobs.setOwner('kim');
    jobs.wake();
    expect(jobs.views()).toEqual([]);
    jobs.setOwner('alex');
    jobs.wake();
    expect(shown(jobs)).toEqual([['preparing', false]]);
  });

  it('has why one failed, and the log that was saved for it', async () => {
    const jobs = start();
    let saved = savedSend(send());
    const { all, run, finish } = job(saved);
    jobs.add([{ ...all, saved: () => saved }]);
    saved = { ...saved, log: { ...saved.log, uuid: 'new-log', isSavedHere: true } };
    run.mock.calls[0][0].keep();
    finish({ words: 'No space.', canTryAgain: true });
    await settled();
    expect(markers()).toMatchObject([
      { problem: { words: 'No space.', canTryAgain: true }, send: { log: { uuid: 'new-log', isSavedHere: true } } },
    ]);
  });

  it('has a key of its own per account, and goes with everybody who left', () => {
    jobStorage.write('alex', 'a');
    jobStorage.write('kim', 'k');
    postStorage.write('alex', 'p');
    expect([jobStorage.owners(), postStorage.owners()]).toEqual([['alex', 'kim'], ['alex']]);
    clearVideoPosts('kim');
    expect(jobStorage.owners()).toEqual(['kim']);
    clearVideoPosts(null);
    expect(jobStorage.owners()).toEqual([]);
  });

  it.each(['no json', '{}', '[{"version":1}]', '[null]'])('can be anything: %s', (saved) => {
    expect(parseMarkers(saved)).toEqual([]);
  });
});

describe('after the app was closed', () => {
  it('keeps older drafts visible without automatically approving a public upload', () => {
    const approved = savedSend(send());
    const older = { ...approved, confirmPublicBeta: undefined };
    start().add([job(older).all, job({ ...older, waitForWifi: true }).all, job(approved).all]);
    const jobs = start();
    expect(shown(jobs)).toEqual([
      ['failed', false],
      ['failed', false],
      ['preparing', false],
    ]);
    expect(jobs.leftovers().map(({ send }) => send.confirmPublicBeta)).toEqual([true]);
    for (const app of [jobs, start()]) {
      expect(
        app
          .views()
          .slice(0, 2)
          .map((v) => v.status),
      ).toEqual(
        Array(2).fill({
          kind: 'failed',
          reason: 'public-confirmation',
          canTryAgain: false,
        }),
      );
      expect(app.tryAgain(uuid(11))).toBeNull();
    }
  });

  it('leaves Wi-Fi jobs visible but unable to upload in an older app', () => {
    const ordinary = savedSend(send());
    start().add([job(ordinary).all, job({ ...ordinary, waitForWifi: true }).all]);
    expect(markers().map(({ send }) => send?.waitForWifi)).toEqual([false, true]);
    // The old reader only knows about version 1 and the ordinary send field.
    const legacy = JSON.parse(kept.get('alex')!, (key, field: unknown) =>
      key === 'wifiSend' || key === 'waitForWifi' ? undefined : field,
    ) as unknown;
    kept.set('alex', JSON.stringify(legacy));
    const older = start();
    expect(shown(older)).toEqual([
      ['preparing', false],
      ['failed', false],
    ]);
    expect(older.leftovers().map(({ send }) => send.waitForWifi)).toEqual([false]);
    expect(start().leftovers()).toHaveLength(1);
  });

  it('goes on with one of the archive once, and does no more for a second answer', async () => {
    start().add([job(savedSend(send())).all]);
    const jobs = start();
    const [left] = jobs.leftovers();
    expect(left).toMatchObject({ id: uuid(11), isWaiting: true, isPreparing: true });
    const [first, second] = [job(left.send), job(left.send)];
    jobs.resume(left.id, first.all);
    jobs.resume(left.id, second.all);
    expect([first.run.mock.calls.length, second.run.mock.calls.length]).toEqual([1, 0]);
    expect(first.run.mock.calls[0][0].id).toBe(uuid(11));
    first.finish(null);
    await settled();
    expect([jobs.views(), jobs.leftovers(), kept.size]).toEqual([[], [], 0]);
  });

  it('says of one from the picker that it didn’t go up, and offers nothing but Remove', () => {
    start().add([job(null).all]);
    const jobs = start();
    expect([shown(jobs), jobs.leftovers()]).toEqual([[['failed', false]], []]);
    expect(jobs.tryAgain(uuid(11))).toBeNull();
    jobs.discard(uuid(11));
    expect(kept.size).toBe(0);
  });

  it('leaves out one that the upload queue has already', () => {
    start().add([job(savedSend(send())).all]);
    queued.add(uuid(11));
    expect(start().views()).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it('waits no longer than it has to for the archive, and goes on when they ask again', () => {
    start().add([job(savedSend(send())).all]);
    const jobs = start();
    jobs.giveUp();
    expect(shown(jobs)).toEqual([['failed', true]]);
    expect(jobs.tryAgain(uuid(11))).toBe(uuid(11));
    expect(shown(jobs)).toEqual([['preparing', false]]);
  });

  it('never has two at work on one video when a session comes back quickly', async () => {
    const jobs = start();
    const before = job(savedSend(send()));
    jobs.add([before.all]);
    jobs.setOwner(null);
    jobs.setOwner('alex');
    jobs.wake();
    const after = job(savedSend(send()));
    jobs.resume(uuid(11), after.all);
    expect(before.run.mock.calls[0][0].signal.aborted).toBe(true);
    expect(after.run).not.toHaveBeenCalled();
    before.finish(null);
    await settled();
    expect(shown(jobs)).toEqual([['preparing', false]]);
    expect(after.run).toHaveBeenCalledTimes(1);
  });
});

describe('closed while the queue copied it', () => {
  /** The app from its start, with the real queue. */
  const together = (app: FakeApp) => {
    const jobs = createPostJobs({
      makeId: () => uuid(11),
      report: vi.fn(),
      storage: fakeStorage(kept),
      session: () => 1,
      ...queueOfJobs(app.engine),
    });
    jobs.setOwner('alex');
    jobs.wake();
    return jobs;
  };
  const closedAt = async (copy: 'halfway' | 'done') => {
    const app = signedIn({ phone: { online: false } });
    const jobs = together(app);
    app.copy = () => new Promise(() => {});
    const { all } = job(savedSend(send()));
    const run = async ({ id }: JobRun) => {
      await app.engine.post({ ...app.pick(), id });
      return null;
    };
    jobs.add([{ ...all, run }]);
    await settled();
    expect(app.engine.getState().posts).toMatchObject([{ id: uuid(11), stage: { kind: 'copying' } }]);
    if (copy === 'done') {
      app.disk.kept.set(`alex/${uuid(11)}.mp4`, app.disk.picked.get('picked-1') ?? 0);
    }
    return restart(app, { phone: { online: false } });
  };

  it('is made again from their archive, and the queue has nothing left of it by then', async () => {
    const app = await closedAt('halfway');
    expect(app.view(uuid(11))?.status).toMatchObject({ kind: 'failed', reason: 'file-gone' });
    const jobs = together(app);
    expect(app.engine.getState().posts).toEqual([]);
    expect(jobs.leftovers()).toMatchObject([{ id: uuid(11), isWaiting: true, isPreparing: true }]);
    expect(app.server.asked).toEqual([]);
    const again = job(jobs.leftovers()[0].send);
    jobs.resume(uuid(11), {
      ...again.all,
      run: async ({ id }) => {
        await app.engine.post({ ...app.pick(), id });
        return null;
      },
    });
    await settled();
    expect(app.engine.getState().posts.map(({ id }) => id)).toEqual([uuid(11)]);
    expect([jobs.views(), kept.size]).toEqual([[], 0]);
  });

  it('is the queue’s alone when its copy was done', async () => {
    const app = await closedAt('done');
    const jobs = together(app);
    expect([jobs.views(), kept.size]).toEqual([[], 0]);
    expect(app.engine.getState().posts.map(({ id }) => id)).toEqual([uuid(11)]);
  });

  it('leaves one alone that the server has heard of', () => {
    const discard = vi.fn();
    const gone = { id: 'a', asked: true, earlierIds: [], stage: { kind: 'failed', reason: 'file-gone' } };
    const queue = queueOfJobs({ getState: () => ({ posts: [gone] }) as unknown as PostsState, discard });
    queue.dropUncopied('a');
    expect([queue.isQueued('a'), discard.mock.calls]).toEqual([true, []]);
  });
});

describe('the video by now', () => {
  const VERSION = JSON.stringify({ durationMs: 16000, width: 720, height: 1280, editedAtMs: 5, bytes: 4000 });
  const linked = { link: 'here' as const, version: VERSION };
  const archiveWith = (row: object) =>
    ({
      run: async (ask: () => unknown) => ask(),
      catalog: { byIds: async () => [row] },
      links: { certain: async () => row },
    }) as unknown as Archive;

  it('is known again in their photos, unless it is another one or was edited', async () => {
    const approved = send({ ...linked, libraryItem: new LibraryItem('ph://one') });
    const { source, attempt } = savedSend(approved);
    const row = (item: string, version = VERSION) => ({
      ...attempt,
      version,
      libraryItem: new LibraryItem(item),
    });
    const now = (found: object) => asItIsNow(archiveWith(found), { ...approved, attempt }, source);
    const same = row('ph://one');
    expect((await now(same)).attempt.libraryItem).toBe(same.libraryItem);
    expect((await now(row('ph://other'))).attempt.libraryItem).toBeUndefined();
    const edited = VERSION.replace('"editedAtMs":5', '"editedAtMs":6');
    expect((await now(row('ph://one', edited))).attempt.libraryItem).toBeUndefined();
  });

  it('can have moved from here to their photos, where it is measured a little differently', async () => {
    const approved = send();
    const libraryItem = new LibraryItem('ph://film');
    const row = { ...approved.attempt, ...linked, libraryItem, durationMs: 9900, endMs: 9900, bytes: 1 };
    const long = { ...approved, attempt: { ...approved.attempt, durationMs: 10000 }, edit: defaultEdit(10000) };
    const now = await asItIsNow(archiveWith(row), long);
    expect(now.attempt).toMatchObject({ link: 'here', libraryItem, durationMs: 9900, endMs: 9900 });
    expect(now.edit.trim).toEqual({ startMs: 0, endMs: 9900 });
    const other = { ...row, durationMs: 4000 };
    expect(await asItIsNow(archiveWith(other), long)).toBe(long);
  });
});
