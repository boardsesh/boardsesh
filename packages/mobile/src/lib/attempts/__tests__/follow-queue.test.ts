// The library next to the real queue, on a phone and a server that are not.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { MB, restart, startApp, type FakeApp } from '../../video-post/__tests__/fake-phone';
import { withJobs } from '../../video-post/posts-with-jobs';
import type { PostJobs } from '../../video-post/post-jobs';
import { fixture, project, testCatalog } from './fixtures';

const phone = vi.hoisted(() => ({ app: null as unknown as FakeApp }));
vi.mock('../../video-post/video-posts', () => ({
  videoPosts: {
    getState: () => phone.app.engine.getState(),
    subscribe: (listener: () => void) => phone.app.engine.subscribe(listener),
    post: (video: Parameters<FakeApp['engine']['post']>[0]) => phone.app.engine.post(video),
    linked: (id: string) => phone.app.engine.linked(id),
  },
  postViews: {
    byId: (id: string) => phone.app.views.byId(id),
    onClimb: (board: string, climb: string) => phone.app.views.onClimb(board, climb),
  },
}));
vi.mock('../../video-post/phone-copy', () => ({
  makeSmallerCopyHere: async () => {
    phone.app.disk.picked.set('cut', 30 * MB);
    return { uri: 'cut', edit: defaultEdit(5_000), clipMs: 5_000, isCut: true, release: () => {} };
  },
}));
vi.mock('../../video-edit/exporter', () => ({ cropTools: () => ({ canCrop: false, canZoom: false }) }));
vi.mock('../../video-post/posted-sends', () => ({
  sendSlot: ({ boardName, climbUuid }: { boardName: string; climbUuid: string }) => `${boardName} ${climbUuid}`,
  postedSends: async () => new Map(),
}));
vi.mock('../../climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));

import { myRow } from '../../climb-videos/__tests__/fixture';
import { isPostGone } from '../../../components/climb-videos/use-post-fates';
import { goneVideos } from '../../climb-videos/gone-videos';
import { keepListsInStep } from '../../climb-videos/keep-lists-in-step';
import { postFates } from '../../climb-videos/post-fates';
import { takeBackVideoPosts } from '../../video-post/posts-at-work';
import { forgetAccounts } from '../../video-post/saved-posts';
import { queueSends, type ApprovedSend } from '../../video-post/send-batch';
import { Archive } from '../archive';
import { parseRow } from '../catalog';
import { followPosts, rememberPosts } from '../follow-posts';
import { moveAttempts } from '../move-attempts';
import type { Attempt } from '../types';

const EXPIRED = { state: 'FAILED', failure: 'expired' } as const;
const READY = { state: 'READY', failure: null } as const;
const MINUTES = 60_000;

let stop = () => {};
/** The database needs real time, and the queue the fake clock. */
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 1_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 1_000));
  }
  for (let turn = 0; turn < 60; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
    await new Promise((resolve) => setImmediate(resolve));
  }
};
const follow = (archive: Archive) => {
  const stops = [keepListsInStep(phone.app.engine, goneVideos, () => {}), rememberPosts(), followPosts(archive)];
  stop = () => stops.forEach((each) => each());
};

async function library(changes: Partial<Attempt>) {
  const { db, catalog } = await testCatalog();
  const archive = new Archive(
    'alex',
    'owner',
    'private',
    catalog,
    () => true,
    async () => db.close(),
  );
  const clip = fixture(changes);
  await catalog.stage(clip);
  await catalog.setState(clip.id, 'ready');
  const postId = async () => {
    const found = await catalog.find(clip.id);
    return found && parseRow(found).postId;
  };
  return { archive, catalog, clip, postId };
}

/** What they approved for this attempt: on a log that is in the logbook already. */
function approved(attempt: Attempt): ApprovedSend {
  const { boardName, climbUuid, climbName, angle, isMirror } = attempt;
  const climb = { boardName, uuid: climbUuid, name: climbName, angle, isMirror };
  const target = { climb, difficulty: null, isHidden: null, sticker: null, caption: '' };
  const on = { uuid: 'log-9', audience: 'public', target } as const;
  return {
    attempt,
    edit: defaultEdit(attempt.durationMs),
    board: null,
    wallSize: null,
    log: {
      ...on,
      newUuid: 'new-log',
      form: { status: 'send', tries: 1 },
      privacyRevision: null,
      isSavedHere: false,
      settle: async () => on,
    },
  };
}

/** One saved attempt whose video is on its way. */
async function posting(options?: Parameters<typeof startApp>[0]) {
  phone.app = startApp(options);
  phone.app.signIn('alex');
  const id = await phone.app.engine.post(phone.app.pick());
  const { archive, clip, postId } = await library({ postId: id });
  return { id, archive, clip, postId };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  stop();
  postFates.renamed([...postFates.newNames('alex').keys()]);
  postFates.clear();
  goneVideos.clear();
  vi.useRealTimers();
});

it('a batch post gets its new id too when that comes before the old one is written down', async () => {
  phone.app = startApp();
  phone.app.signIn('alex');
  const { archive, catalog, clip, postId } = await library({
    postId: null,
    outcome: 'send',
    width: 720,
    height: 1280,
    climbUuid: 'climb-1',
  });
  vi.spyOn(archive, 'uri').mockReturnValue('source');
  const [attempt] = await archive.run(() => catalog.byIds([clip.id]));
  follow(archive);
  let write = () => {};
  const change = archive.change.bind(archive);
  vi.spyOn(archive, 'change').mockImplementationOnce(async (...changes) => {
    await new Promise<void>((resolve) => (write = resolve));
    return change(...changes);
  });
  const onQueued = vi.fn();
  const batch = queueSends({
    archive,
    selected: [approved(attempt)],
    waitForWifi: false,
    generation: 1,
    signal: new AbortController().signal,
    mayFetch: async () => true,
    isMetered: async () => true,
    isLogStillGood: async () => true,
    onLogSaved: vi.fn(),
    onQueued,
    onSkipped: vi.fn(),
  });
  await pass(20_000);
  const first: string = onQueued.mock.calls[0][0].postId;
  phone.app.server.finish(first, EXPIRED);
  await pass(MINUTES);
  const [again] = phone.app.views.onClimb('kilter', 'climb-1');
  expect(again.id).not.toBe(first);
  // What the first try still has to write down is remembered, so the second one has done it by now.
  expect(await postId()).toBe(again.id);
  write();
  await batch;
  await pass(1);
  expect(await postId()).toBe(again.id);
});

it.each([
  ['before the server heard of it', { online: false }],
  ['halfway', { online: true }],
])('an attempt is free again when signing out took its video back %s', async (_, network) => {
  const { id, archive, postId } = await posting({ phone: network });
  follow(archive);
  await pass(300);
  const takenBack = takeBackVideoPosts();
  await pass(20_000);
  await takenBack;
  stop();
  phone.app.signIn(null);
  forgetAccounts(phone.app.io, null);
  postFates.clear();
  phone.app.setPhone({ online: true });
  phone.app.signIn('alex');
  follow(archive);
  await pass(MINUTES);
  postFates.look([id], async () => (phone.app.server.rows.has(id) ? myRow({ id }) : null));
  await pass(1);
  expect([await postId(), postFates.get(id)?.kind]).toEqual([id, 'gone']);
});

it('an attempt is not free when its video goes live after signing out', async () => {
  const { id, archive } = await posting();
  follow(archive);
  await pass(20_000);
  expect(phone.app.status(id)).toBe('almost-live');
  await takeBackVideoPosts();
  phone.app.signIn(null);
  postFates.clear();
  phone.app.server.finish(id, READY);
  postFates.look([id], async () => (phone.app.server.rows.has(id) ? myRow({ id }) : null));
  await pass(1);
  expect(postFates.get(id)?.kind).toBe('there');
});

it('an attempt gets the id of its live video long after the queue forgot about it, and is not free before', async () => {
  const { id, archive, clip, postId } = await posting();
  const locked = vi.spyOn(archive, 'change').mockRejectedValue(new Error('locked'));
  follow(archive);
  await pass(20_000);
  phone.app.server.finish(id, EXPIRED);
  await pass(2 * MINUTES);
  const [again] = phone.app.views.onClimb('kilter', 'climb-1');
  // The queue took the first one off every screen when it went up again.
  expect([goneVideos.get().has(id), isPostGone(id)]).toEqual([true, false]);
  phone.app.server.finish(again.id, READY);
  await pass(20 * MINUTES);
  expect(phone.app.engine.getState().posts).toEqual([]);
  // The server deleted the first one, and the library still goes by it.
  postFates.look([id], async () => null);
  await pass(1);
  expect([await postId(), isPostGone(id)]).toEqual([id, false]);
  // The library is back, and this is the first thing that happens to it.
  locked.mockRestore();
  const isFree = vi.fn(isPostGone);
  await expect(moveAttempts(archive, [clip.id], { ...project, climbUuid: 'other' }, isFree)).rejects.toThrow();
  expect([isFree.mock.calls, isFree.mock.results[0].value]).toEqual([[[id]], false]);
  locked.mockRejectedValue(new Error('locked'));
  stop();
  postFates.clear();
  phone.app = restart(phone.app);
  locked.mockRestore();
  follow(archive);
  await pass(1);
  expect([await postId(), postFates.newNames('alex').size]).toEqual([again.id, 0]);
});

describe('the app is closed before the attempt knows that it is posted', () => {
  /** What Undo asks. */
  const isPosting = (id: string) => {
    const { engine, views } = phone.app;
    return withJobs(engine, views, { isPosting: () => false } as unknown as PostJobs).posts.isPosting(id);
  };
  const made = (id: string) => ({ attempt: { id }, logUuid: 'log-9' });

  it('while the video goes up', async () => {
    const { archive, clip, postId } = await library({ postId: null });
    phone.app = startApp();
    phone.app.signIn('alex');
    const id = await phone.app.engine.post(phone.app.pick(undefined, made(clip.id)));
    // Nobody wrote it down, and it still counts as being posted. Another video doesn't.
    expect([await postId(), isPosting(clip.id), isPosting('other')]).toEqual([null, true, false]);
    phone.app = restart(phone.app);
    expect(isPosting(clip.id)).toBe(true);
    // Known as soon as the app runs, before anything is written to the library.
    stop = rememberPosts();
    expect([await postId(), isPosting(clip.id)]).toEqual([id, false]);
    stop();
    follow(archive);
    await pass(1);
    const { payload } = (await archive.catalog.find(clip.id)) ?? {};
    expect(JSON.parse(payload ?? '')).toMatchObject({ postId: id, tickUuid: 'log-9' });
  });

  it('while the video is copied, and then there is no post', async () => {
    const { clip, postId } = await library({ postId: null });
    phone.app = startApp();
    phone.app.signIn('alex');
    stop = rememberPosts();
    phone.app.copy = () => new Promise(() => {});
    void phone.app.engine.post(phone.app.pick(undefined, made(clip.id)));
    await pass(1);
    expect([await postId(), isPosting(clip.id)]).toEqual([null, true]);
    stop();
    phone.app = restart(phone.app);
    stop = rememberPosts();
    const [{ id }] = phone.app.engine.getState().posts;
    expect([await postId(), isPosting(clip.id)]).toEqual([null, true]);
    phone.app.engine.discard(id);
    expect([await postId(), isPosting(clip.id)]).toEqual([null, false]);
  });
});
