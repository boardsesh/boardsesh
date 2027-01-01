// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { climb } from '../../../lib/attempts/check-questions/__tests__/import';
import type { ImportRun } from '../../../lib/attempts/import-pipeline/state';
import type { Archive } from '../../../lib/attempts/use-archive';

const app = vi.hoisted(() => ({
  read: vi.fn(),
  undoOne: vi.fn(),
  undoAll: vi.fn(),
  undoTrim: vi.fn(),
  track: vi.fn(),
  instagram: vi.fn(),
  canDraw: true,
  choose: vi.fn(async (_question: { message: string }) => 'ok'),
  confirm: vi.fn(async (_question: { title: string }) => true),
  post: vi.fn(),
  canPost: true,
  undated: null as ReadonlySet<string> | null,
  library: new Map<string, object>(),
  takeBack: vi.fn(),
  journal: vi.fn(),
  announce: vi.fn(),
  openOwn: vi.fn(),
  openAttempts: vi.fn(),
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: app.announce }));
vi.mock('../../../lib/attempts/import-wizard/filed-videos', () => ({
  readFiled: app.read,
  undoOne: app.undoOne,
  undoEverything: app.undoAll,
  undoTrimOf: app.undoTrim,
}));
vi.mock('../../../lib/attempts/import-wizard/last-import', () => ({ lastImportIds: app.journal }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: app.track }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => app.canDraw }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/long-tasks/hooks', () => ({ useTaskActions: () => ({}) }));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome }: { outcome: string }) => outcome === 'send',
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { isPosting: () => false, subscribe: () => () => {} },
}));
vi.mock('../../../lib/video-post/posted-sends', () => ({
  sendSlot: ({ project }: { project: { climbUuid: string } }) => project.climbUuid,
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useChoose: () => app.choose,
  useConfirm: () => app.confirm,
}));
vi.mock('../../attempts/open-attempts', () => ({
  openAllVideos: vi.fn(),
  openAttempts: app.openAttempts,
}));
vi.mock('../../attempts/attempt-view', () => ({
  playedFrom: (tapped: object, all: object[]) => [tapped, ...all.filter((one) => one !== tapped)],
}));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: app.openOwn }));
vi.mock('../../video-player/own-videos', () => ({
  fixedVideos: (owner: string, pages: unknown[]) => ({ owner, pages }),
}));
vi.mock('../../attempts/use-log-saved', () => ({
  useLogSaved: ({ undated }: { undated: ReadonlySet<string> }) => {
    app.undated = undated;
    return { piles: [], logged: new Set(), waiting: new Set(), log: vi.fn(), sheet: null };
  },
}));
vi.mock('../../attempts/use-saved-clips', () => ({
  useSavedClips: (_archive: unknown, ids: string[]) => ids.flatMap((id) => app.library.get(id) ?? []),
}));
vi.mock('../../video-post/open-post-video', () => ({
  openPostSends: app.post,
  openSendsForInstagram: app.instagram,
}));
vi.mock('../../video-post/use-can-post-saved', () => ({ useCanPostSaved: () => app.canPost }));

import { useDone } from '../use-done';

const archive = { current: () => true, owner: 'sam' } as unknown as Archive;
const run = {
  id: 'run',
  preset: null,
  copies: { room: 2 },
  match: null,
  filing: { needsLook: 0 },
  videos: ['a', 'b', 'c'].map((clipId) => ({ state: 'landed', clipId })).concat({ state: 'failed', clipId: '' }),
} as unknown as ImportRun;
const context = { since: 0 };
const waiting = [{ id: 'c' }] as never[];
const settled: string[] = [];
async function open(from: ImportRun | null = run, isAboutRun = from !== null, isInFront = true) {
  const hook = renderHook(() =>
    useDone({
      archive,
      run: from,
      isAboutRun,
      waiting,
      settled,
      context,
      isShown: true,
      isInFront,
      onTakeBack: app.takeBack,
    }),
  );
  await act(async () => {});
  return () => hook.result.current;
}
const video = (id: string, outcome: string, name = 'one') => ({
  id,
  outcome,
  ...climb(name),
  project: climb(name),
  local: true,
  recordedAt: 1,
  startMs: 0,
  endMs: 9000,
  durationMs: 9000,
});
beforeEach(() => {
  vi.clearAllMocks();
  app.canPost = true;
  app.canDraw = true;
  app.read.mockResolvedValue([{ id: 'a' }]);
  app.journal.mockResolvedValue([]);
  app.library = new Map([
    ['a', video('a', 'send')],
    ['b', video('b', 'send')],
  ]);
});

it('counts what is in Your videos, and one video of each climb to post', async () => {
  const done = await open();
  expect(done()).toMatchObject({ saved: 2, toPost: 1, missed: 1 });
  done().post();
  // Both go along: the page of the posts is where one is chosen and checked.
  expect(app.post.mock.calls[0][1]).toHaveLength(2);
});

it('offers no post to somebody who may not', async () => {
  app.canPost = false;
  expect((await open())().toPost).toBe(0);
});

it('has nothing filed without an import', async () => {
  const done = await open(null);
  expect(app.read).not.toHaveBeenCalled();
  expect(done()).toMatchObject({ saved: 0, tiles: [], missed: 0 });
});

/** The tiles by id, and whether each was filed without a tap. */
const shown = (tiles: { clip: { id: string }; filed: object | null }[]) =>
  Object.fromEntries(tiles.map(({ clip, filed }) => [clip.id, filed !== null]));

it('shows all of an import from before a restart, also what they answered', async () => {
  app.journal.mockResolvedValue(['a', 'b']);
  const done = await open(null, true);
  expect(done()).toMatchObject({ isReading: false, saved: 2, toPost: 1, missed: 0, retry: null });
  expect(shown(done().tiles)).toEqual({ a: true, b: false });
  // Nobody knows which sends the logbook had, so none is offered twice.
  expect(app.undated).toEqual(new Set(['a', 'b']));
});

it('never asks the journal about a run that it knows', async () => {
  expect(shown((await open())().tiles)).toEqual({ a: true, b: false });
  expect(app.journal).not.toHaveBeenCalled();
});

it.each([
  ['nothing is written down', async () => []],
  ['it can not be read', () => Promise.reject(new Error('locked'))],
])('ends on an empty page when %s', async (_, read) => {
  app.read.mockImplementation(read);
  app.journal.mockImplementation(read);
  expect((await open(null, true))()).toMatchObject({ isReading: false, saved: 0, tiles: [] });
});

it('opens the video that was tapped in their own player, with the others after it', async () => {
  app.library = new Map([
    ['a', { ...video('a', 'send', 'one'), recordedAt: 1 }],
    ['b', { ...video('b', 'try', 'two'), recordedAt: 2 }],
  ]);
  const done = await open();
  done().open('b');
  const [[{ own }]] = app.openOwn.mock.calls;
  expect(own.owner).toBe('sam');
  expect(own.pages.map(({ attempt }: { attempt: { id: string } }) => attempt.id)).toEqual(['b', 'a']);
  own.pages[0].seeAttempts();
  expect(app.openAttempts.mock.calls[0]).toMatchObject([{ climbName: climb('two').climbName }, 'sam']);
});

it('opens nothing twice, and nothing that is gone', async () => {
  (await open())().open('gone');
  // A second quick tap: the player is over the page already.
  (await open(run, true, false))().open('a');
  expect(app.openOwn).not.toHaveBeenCalled();
});

it('reads again when the check doubts one that was filed', async () => {
  const withDoubts = (needsLook: number) => ({ ...run, filing: { needsLook } }) as unknown as ImportRun;
  const hook = renderHook(
    ({ now }) =>
      useDone({
        archive,
        run: now,
        isAboutRun: true,
        waiting,
        settled,
        context,
        isShown: true,
        isInFront: true,
        onTakeBack: app.takeBack,
      }),
    { initialProps: { now: withDoubts(0) } },
  );
  await act(async () => {});
  app.read.mockResolvedValue([{ id: 'a', isDoubted: true }]);
  await act(async () => hook.rerender({ now: withDoubts(1) }));
  expect(hook.result.current.tiles[0].filed).toEqual({ id: 'a', isDoubted: true });
});

it('shows what Undo did in the page and says it aloud, and why a video stays in a dialog', async () => {
  const done = await open();
  app.undoOne.mockResolvedValue({ count: 1, refused: [] });
  app.read.mockResolvedValue([]);
  await act(async () => done().undo('a'));
  expect(app.takeBack).toHaveBeenCalledOnce();
  expect(shown(done().tiles)).toEqual({ a: false, b: false });
  expect(done().isUndoing).toBe(false);
  expect(app.announce).toHaveBeenCalledExactlyOnceWith('wizard.done.undone 1');
  expect(app.choose).not.toHaveBeenCalled();
  app.undoAll.mockResolvedValue({ count: 0, refused: ['posted', 'posted', 'stored'] });
  await act(async () => done().undoAll());
  expect(app.announce).toHaveBeenCalledOnce();
  expect(app.choose.mock.calls[0][0]).toMatchObject({
    title: 'wizard.refused.title 3',
    message: 'wizard.refused.posted\nwizard.refused.stored',
  });
  expect(app.track.mock.calls.map(([{ properties }]) => properties)).toEqual([
    { step: 'undo', scope: 'one', count_bucket: '1', refused: 'none' },
    { step: 'undo', scope: 'all', count_bucket: '0', refused: 'posted,stored' },
  ]);
});

it('asks before all of them go back', async () => {
  const done = await open();
  app.confirm.mockResolvedValueOnce(false);
  await act(async () => done().undoAll());
  expect(app.confirm.mock.calls[0][0]).toMatchObject({ title: 'wizard.done.undoAsk 1' });
  expect(app.undoAll).not.toHaveBeenCalled();
  expect(app.takeBack).not.toHaveBeenCalled();
  app.undoAll.mockResolvedValue({ count: 1, refused: [] });
  await act(async () => done().undoAll());
  expect(app.undoAll).toHaveBeenCalledOnce();
  expect(app.takeBack).toHaveBeenCalledOnce();
});

it('takes one Undo at a time', async () => {
  const done = await open();
  let finish = (_undone: object) => {};
  app.undoOne.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await act(async () => {
    done().undo('a');
    done().undo('a');
  });
  expect(app.undoOne).toHaveBeenCalledOnce();
  expect(done().isUndoing).toBe(true);
  await act(async () => finish({ count: 1, refused: [] }));
  expect(done().isUndoing).toBe(false);
});

it('gives all of a video back, which stays filed', async () => {
  app.library.set('a', { ...video('a', 'send'), startMs: 2000 });
  const done = await open();
  expect(done().trimmed).toBe(1);
  app.undoTrim.mockResolvedValue({ count: 1, refused: [] });
  await act(async () => done().undoTrim('a'));
  expect(app.undoTrim).toHaveBeenCalledExactlyOnceWith('a');
  expect(done()).toMatchObject({ saved: 2 });
  expect(app.announce).toHaveBeenCalledExactlyOnceWith('wizard.done.untrimmed');
  expect(app.track.mock.lastCall?.[0].properties).toMatchObject({ step: 'undo', scope: 'trim' });
});

it('takes the sends of this import to Instagram, the first one first, also of somebody who may not post here', async () => {
  app.canPost = false;
  app.library = new Map([
    ['a', { ...video('a', 'send'), recordedAt: 5 }],
    ['b', { ...video('b', 'send'), recordedAt: 2 }],
  ]);
  const done = await open();
  expect(done()).toMatchObject({ toPost: 0, toShare: 2 });
  done().share();
  expect(app.instagram.mock.calls[0][1].map(({ id }: { id: string }) => id)).toEqual(['b', 'a']);
});

it('has nothing for Instagram without a send that is here, or on a phone that can not make one', async () => {
  app.library = new Map([
    ['a', video('a', 'try')],
    ['b', { ...video('b', 'send'), local: false }],
  ]);
  expect((await open())().toShare).toBe(0);
  app.canDraw = false;
  app.library = new Map([['a', video('a', 'send')]]);
  expect((await open())().toShare).toBe(0);
});
