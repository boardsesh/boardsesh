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
  choose: vi.fn(async (_question: { message: string }) => 'ok'),
  confirm: vi.fn(async (_question: { title: string }) => true),
  post: vi.fn(),
  canPost: true,
  undated: null as ReadonlySet<string> | null,
  library: new Map<string, object>(),
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../lib/attempts/import-wizard/filed-videos', () => ({
  readFiled: app.read,
  undoOne: app.undoOne,
  undoEverything: app.undoAll,
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/long-tasks/hooks', () => ({ useTaskActions: () => ({}) }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome }: { outcome: string }) => outcome === 'send',
}));
vi.mock('../../../lib/video-post/posted-sends', () => ({
  sendSlot: ({ project }: { project: { climbUuid: string } }) => project.climbUuid,
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useChoose: () => app.choose,
  useConfirm: () => app.confirm,
}));
vi.mock('../../attempts/open-attempts', () => ({ openAllVideos: vi.fn() }));
vi.mock('../../attempts/use-log-saved', () => ({
  useLogSaved: ({ undated }: { undated: ReadonlySet<string> }) => {
    app.undated = undated;
    return { piles: [], logged: new Set(), waiting: new Set(), log: vi.fn(), sheet: null };
  },
}));
vi.mock('../../attempts/use-saved-clips', () => ({
  useSavedClips: (_archive: unknown, ids: string[]) => ids.flatMap((id) => app.library.get(id) ?? []),
}));
vi.mock('../../video-post/open-post-video', () => ({ openPostSends: app.post }));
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
async function open(from: ImportRun | null = run, isAboutRun = from !== null) {
  const hook = renderHook(() => useDone({ archive, run: from, isAboutRun, waiting, settled, context, isShown: true }));
  await act(async () => {});
  return () => hook.result.current;
}
const video = (id: string, outcome: string, name = 'one') => ({ id, outcome, project: climb(name) });
beforeEach(() => {
  vi.clearAllMocks();
  app.canPost = true;
  app.read.mockResolvedValue([{ id: 'a' }]);
  app.library = new Map([
    ['a', video('a', 'send')],
    ['b', video('b', 'send')],
  ]);
});

it('counts what is in Your videos, and one video of each climb to post', async () => {
  const done = await open();
  expect(done()).toMatchObject({ saved: 2, toPost: 1, missed: 1, takingSpace: 2 });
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
  expect(done()).toMatchObject({ saved: 0, filed: [], missed: 0, takingSpace: 0 });
});

it('shows an import from before a restart from what is written down', async () => {
  app.read.mockResolvedValue([{ id: 'a' }, { id: 'b', isDoubted: true }]);
  const done = await open(null, true);
  expect(done()).toMatchObject({ isReading: false, saved: 2, toPost: 1, missed: 0, retry: null });
  expect(done().filed).toHaveLength(2);
  // Nobody knows which sends the logbook had, so none is offered twice.
  expect(app.undated).toEqual(new Set(['a', 'b']));
});

it.each([
  ['nothing is written down', async () => []],
  ['it can not be read', () => Promise.reject(new Error('locked'))],
])('ends on an empty page when %s', async (_, read) => {
  app.read.mockImplementation(read);
  expect((await open(null, true))()).toMatchObject({ isReading: false, saved: 0, filed: [] });
});

it('reads again when the check doubts one that was filed', async () => {
  const withDoubts = (needsLook: number) => ({ ...run, filing: { needsLook } }) as unknown as ImportRun;
  const hook = renderHook(
    ({ now }) => useDone({ archive, run: now, isAboutRun: true, waiting, settled, context, isShown: true }),
    { initialProps: { now: withDoubts(0) } },
  );
  await act(async () => {});
  app.read.mockResolvedValue([{ id: 'a', isDoubted: true }]);
  await act(async () => hook.rerender({ now: withDoubts(1) }));
  expect(hook.result.current.filed).toEqual([{ id: 'a', isDoubted: true }]);
});

it('says what Undo did in the page, and why a video stays in a dialog', async () => {
  const done = await open();
  app.undoOne.mockResolvedValue({ count: 1, refused: [] });
  app.read.mockResolvedValue([]);
  await act(async () => done().undo('a'));
  expect(done()).toMatchObject({ filed: [], notice: 'wizard.done.undone 1', isUndoing: false });
  expect(app.choose).not.toHaveBeenCalled();
  app.undoAll.mockResolvedValue({ count: 0, refused: ['posted', 'posted', 'stored'] });
  await act(async () => done().undoAll());
  expect(done().notice).toBeNull();
  expect(app.choose.mock.calls[0][0]).toMatchObject({
    title: 'wizard.refused.title 3',
    message: 'wizard.refused.posted\nwizard.refused.stored',
  });
});

it('asks before all of them go back', async () => {
  const done = await open();
  app.confirm.mockResolvedValueOnce(false);
  await act(async () => done().undoAll());
  expect(app.confirm.mock.calls[0][0]).toMatchObject({ title: 'wizard.done.undoAsk 1' });
  expect(app.undoAll).not.toHaveBeenCalled();
  app.undoAll.mockResolvedValue({ count: 1, refused: [] });
  await act(async () => done().undoAll());
  expect(app.undoAll).toHaveBeenCalledOnce();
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
