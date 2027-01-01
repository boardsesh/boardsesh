// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { phone, setup } from '../../../lib/video-post/__tests__/send-batch-harness';

const { app } = vi.hoisted(() => ({
  app: {
    archive: null as unknown,
    jobs: null as unknown,
    save: vi.fn(async (_log: object) => {}),
    logs: new Map<string, { audience: string; needsReview: boolean }>(),
    session: 1,
    /** What the new log is told about when its video was filmed. */
    filmed: null as unknown,
  },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => true }));
vi.mock('../../../lib/attempts/use-archive', async (original) => ({
  ...(await original()),
  useArchive: () => app.archive,
}));
vi.mock('../../attempts/use-may-fetch', () => ({ useBatchFetchPermission: () => () => async () => true }));
vi.mock('../use-save-new-log', () => ({
  useSaveNewLog: (_target: unknown, filmed: unknown) => {
    app.filmed = filmed;
    return app.save;
  },
}));
vi.mock('../use-batch-logs', () => ({ useBatchLogs: () => ({ askAgain: async () => app.logs }) }));

import type { ApprovedLog } from '../use-log-to-post';
import type { Attempt } from '../../../lib/attempts/types';
import type { ApprovedSend } from '../../../lib/video-post/send-batch';
import type { Archive } from '../../../lib/attempts/use-archive';
import { choice } from '../../../lib/video-post/__tests__/approved-send';
import { fakeStorage } from '../../../lib/video-post/__tests__/fake-storage';
import { createPostJobs, type PostJobs } from '../../../lib/video-post/post-jobs';
import type { TFunction } from 'i18next';
import { reactI18next } from './english';
import { sendJobs } from '../send-jobs';
import { ResumePosts } from '../ResumePosts';

const uuid = (at: number) => `3f2504e0-4f89-41d3-9a0c-0305e82c330${at}`;
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve)));
let kept: Map<string, string>;
let hold: ReturnType<typeof vi.fn>;
let current: ReturnType<typeof setup>;

const jobs = () => app.jobs as PostJobs;
/** The app starts with what is on the phone. */
function launch() {
  let made = 5;
  const next = createPostJobs({
    makeId: () => uuid((made += 1)),
    report: vi.fn(),
    storage: fakeStorage(kept),
    isQueued: () => false,
    dropUncopied: () => {},
    session: () => app.session,
  });
  next.setOwner('alice');
  next.wake();
  app.jobs = next;
}
type PendingLog = Partial<ApprovedLog> & { waitForWifi?: boolean };

/** They tapped Post, and the app was closed before the first cut was done. */
function postAndClose(...logs: PendingLog[]) {
  return postVideosAndClose({}, logs);
}
function postVideosAndClose(changes: Partial<Attempt>, logs: PendingLog[], wallSize: ApprovedSend['wallSize'] = null) {
  launch();
  const sends = logs.map(({ waitForWifi, ...log }, index) => {
    const approved = choice(index === 0 ? 'a' : 'b', log);
    return { ...approved, wallSize, waitForWifi, attempt: { ...approved.attempt, ...changes, id: uuid(index + 1) } };
  });
  const rows = new Map(sends.map(({ attempt }) => [attempt.id, attempt]));
  current.batch.archive.catalog.byIds = async ([id]) => [rows.get(id)].filter((row): row is Attempt => !!row);
  jobs().add(
    sends.map(({ waitForWifi = false, ...send }) => {
      const [job] = sendJobs({
        archive: current.batch.archive,
        sends: [send],
        waitForWifi,
        generation: 1,
        fetchPermission: () => async () => true,
        askLogs: vi.fn(),
        t: reactI18next.useTranslation('video').t as unknown as TFunction<'video'>,
      });
      return { ...job, run: () => new Promise<null>(() => {}) };
    }),
  );
  launch();
  return rows;
}
const open = async () => {
  const page = render(<ResumePosts owner="alice" />);
  await vi.waitFor(() =>
    expect(
      jobs()
        .views()
        .filter(({ status }) => status.kind === 'preparing'),
    ).toEqual([]),
  );
  await settled();
  return page;
};
const words = () =>
  jobs()
    .views()
    .map(({ status }) => 'words' in status && status.words);

// The jobs are the real ones. Everything after them is the harness's.
Object.assign(phone.videoPosts, {
  subscribe: (listener: () => void) => jobs().subscribe(listener),
  leftovers: () => jobs().leftovers(),
  resume: (...answer: Parameters<PostJobs['resume']>) => jobs().resume(...answer),
  giveUp: () => jobs().giveUp(),
});

beforeEach(() => {
  kept = new Map();
  current = setup();
  hold = vi.fn(() => current.letGo);
  Object.assign(current.batch.archive, { films: { hold } });
  Object.assign(app, { archive: current.batch.archive as Archive, logs: new Map(), session: 1 });
  for (const at of [1, 2]) {
    app.logs.set(uuid(at), { audience: 'public', needsReview: false });
  }
  app.save.mockClear();
  phone.queue.mockReset();
  phone.queue.mockImplementation(async ({ id }: { id: string }) => id);
});
afterEach(cleanup);

it('keeps each upload choice if the app closes before the first cut', async () => {
  postAndClose({ waitForWifi: true }, { waitForWifi: false });
  await open();
  expect(phone.queue.mock.calls.map(([sent]) => [sent.id, sent.waitForWifi])).toEqual([
    [uuid(6), true],
    [uuid(7), false],
  ]);
});

it('posts what was left once, under the ids it had, and looks once for all of them', async () => {
  postAndClose({}, {});
  const page = await open();
  page.rerender(<ResumePosts owner="alice" />);
  await settled();
  expect(phone.queue.mock.calls.map(([sent]) => [sent.id, sent.climb.uuid, sent.logUuid])).toEqual([
    [uuid(6), 'climb-a', 'log-a'],
    [uuid(7), 'climb-b', 'log-b'],
  ]);
  expect([jobs().views(), kept.size, phone.posts.mock.calls.length]).toEqual([[], 0, 1]);
  expect(current.letGo).toHaveBeenCalledTimes(hold.mock.calls.length);
  // And the next start has nothing left to do.
  launch();
  await open();
  expect(phone.queue).toHaveBeenCalledTimes(2);
});

it('still says how big the wall was', async () => {
  const rows = postVideosAndClose({}, [{}], { id: 25, label: '10×12' });
  expect(rows.size).toBe(1);
  await open();
  expect(phone.queue.mock.calls.map(([sent]) => [sent.boardUuid, sent.wallSizeId])).toEqual([[null, 25]]);
});

it('saves the new log that they made for it, for the people they chose', async () => {
  postAndClose({ uuid: null, audience: 'followers', privacyRevision: 3 });
  app.logs.set(uuid(1), { audience: 'followers', needsReview: false });
  await open();
  expect(app.save.mock.calls).toEqual([
    [
      {
        status: 'send',
        tries: 1,
        uuid: 'new-a',
        boardUuid: null,
        privacy: { audience: 'followers', privacyRevision: 3 },
      },
    ],
  ]);
  expect(phone.queue.mock.calls[0][0]).toMatchObject({ logUuid: 'new-a', isBoundToLog: true });
});

it('still knows after a restart that nobody knows when it was filmed', async () => {
  const undated = { sessionId: 'evening' };
  postVideosAndClose({ undated }, [{ uuid: null, audience: 'public', privacyRevision: 3 }]);
  await open();
  expect(app.save).toHaveBeenCalledOnce();
  expect(app.filmed).toEqual({ filmedMs: null, undated });
  postVideosAndClose({ recordedAt: 70 }, [{}]);
  await open();
  expect(app.filmed).toEqual({ filmedMs: 70 });
});

it.each([
  [
    'its log is open to more people now',
    () => app.logs.set(uuid(1), { audience: 'public', needsReview: false }),
    'Its log',
  ],
  [
    'the climb has a video of theirs by now',
    () => phone.posts.mockResolvedValue([OTHER]),
    'may be on the climb already',
  ],
  ['there is no signal', () => phone.posts.mockRejectedValue(new Error('offline')), 'Check your connection'],
])('posts nothing when %s, and says so', async (_what, happens, why) => {
  postAndClose({ audience: 'only_me' });
  app.logs.set(uuid(1), { audience: 'only_me', needsReview: false });
  happens();
  await open();
  expect(phone.queue).not.toHaveBeenCalled();
  expect(words()[0]).toContain(why);
});

it('posts nothing when the video is gone', async () => {
  postAndClose({}).clear();
  await open();
  expect([phone.queue.mock.calls.length, words()]).toEqual([
    0,
    ['This one didn’t post. It may be on the climb already.'],
  ]);
});

it('goes on once with all of them after the session ran out under the first', async () => {
  postAndClose({}, {});
  const { archive } = app;
  phone.make.mockImplementationOnce(async () => {
    app.session = 2;
    app.archive = null;
    current.current.mockReturnValue(false);
    return null;
  });
  const page = render(<ResumePosts owner="alice" />);
  await vi.waitFor(() => expect(phone.make).toHaveBeenCalled());
  await settled();
  expect(jobs().leftovers()).toMatchObject([
    { isWaiting: true, isPreparing: true },
    { isWaiting: true, isPreparing: true },
  ]);
  expect(phone.queue).not.toHaveBeenCalled();
  // They are back, and so is their archive.
  current.current.mockReturnValue(true);
  app.archive = archive;
  page.rerender(<ResumePosts owner="alice" />);
  await vi.waitFor(() => expect(jobs().views()).toEqual([]));
  expect(phone.queue.mock.calls.map(([{ id }]) => id)).toEqual([uuid(6), uuid(7)]);
});

it('gives up on an archive that doesn’t open, and goes on when it does', async () => {
  vi.useFakeTimers();
  postAndClose({});
  const { archive } = app;
  app.archive = null;
  const page = render(<ResumePosts owner="alice" />);
  act(() => void vi.advanceTimersByTime(60_000));
  vi.useRealTimers();
  expect(jobs().views()[0].status).toMatchObject({ kind: 'failed', canTryAgain: true });
  app.archive = archive;
  act(() => void jobs().tryAgain(uuid(6)));
  page.rerender(<ResumePosts owner="alice" />);
  await vi.waitFor(() => expect(phone.queue).toHaveBeenCalledTimes(1));
});

const OTHER = { id: 'x', isMine: true, state: 'READY', boardName: 'kilter', climbUuid: 'climb-a' };
