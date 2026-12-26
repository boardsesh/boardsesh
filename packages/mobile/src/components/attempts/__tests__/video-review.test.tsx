// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob } from '../../../lib/attempts/import-job';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useVideoReview } from '../use-video-review';
import { openReview, clearIntent, reviewIntent } from '../open-review';

const { pick, push, stop, show } = vi.hoisted(() => ({
  pick: vi.fn(),
  push: vi.fn(),
  stop: vi.fn(),
  show: { job: null as ImportJob | null, revision: 0 },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../open-intake', () => ({ openIntake: () => {} }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => show.revision }));
vi.mock('../../../lib/attempts/import-job', () => ({
  startImport: pick,
  stopImport: stop,
  importJob: () => show.job,
  useImportJob: () => show.job,
  isImporting: (job: ImportJob | null) => !!job && job.phase !== 'done',
}));
vi.mock('expo-router', () => ({ router: { push } }));

const project = {
  boardName: 'tension',
  layoutId: 8,
  angle: 40,
  isMirror: true,
  climbName: 'Moonlight',
  climbUuid: 'one',
  sessionId: 's1',
  tickUuid: 't1',
};
const first: ReviewClip = {
  id: 'a',
  addedAt: 1,
  filmedMs: 1,
  durationMs: 5000,
  width: 100,
  height: 100,
  bytes: 500,
  project: null,
  outcome: null,
};
const second: ReviewClip = { ...first, id: 'b', filmedMs: null };
const third: ReviewClip = { ...first, id: 'c', filmedMs: 3 };
const job = (patch: Partial<ImportJob> = {}) =>
  ({ phase: 'importing', total: 2, landed: [], repeats: 0, slots: [], ...patch }) as unknown as ImportJob;
function phone(rows: ReviewClip[] = [first, second]) {
  const database = {
    current: vi.fn(() => true),
    reviewClips: vi.fn(async () => rows),
    updateReview: vi.fn(async () => {}),
    finishReview: vi.fn(async () => {}),
    discardReview: vi.fn(async () => {}),
  };
  const archive = database as unknown as Archive;
  const close = vi.fn();
  /** What the archive and the import say from now on. */
  const now = (clips: ReviewClip[], running: ImportJob | null = null) => {
    database.reviewClips.mockResolvedValue(clips);
    show.job = running;
    show.revision += 1;
  };
  const start = (mode: 'add' | 'resume' = 'resume') =>
    renderHook((focused: boolean) => useVideoReview(archive, mode, focused, close), { initialProps: true });
  return { database, archive, close, start, now };
}
beforeEach(() => {
  vi.resetAllMocks();
  show.job = null;
});
afterEach(cleanup);

describe('private video review', () => {
  it('loads the inbox without reopening Photos and accepts only the visible suggestion on a label', async () => {
    const { database, start } = phone();
    const { result } = start();
    await waitFor(() => expect(result.current.clip).toEqual(first));
    expect(pick).not.toHaveBeenCalled();
    expect(database.updateReview).not.toHaveBeenCalled();
    act(() => {
      result.current.remember(2.75);
      result.current.mark('send', project);
      result.current.mark('try', project);
    });
    await waitFor(() => expect(result.current.clip).toEqual(second));
    expect(database.updateReview.mock.calls).toEqual([[['a'], { outcome: 'send', project }]]);
    expect(database.finishReview).not.toHaveBeenCalled();
    act(() => result.current.undo());
    await waitFor(() => expect(result.current.clip).toEqual(first));
    expect(result.current.initialTime).toBe(2.75);
    expect(result.current.count).toBe(0);
    expect(database.updateReview).toHaveBeenLastCalledWith(['a'], { outcome: null, project: null });
  });

  it('keeps independent outcomes, walks back from angle to search, and files only reviewed clips', async () => {
    const { database, start } = phone();
    const { result } = start();
    await waitFor(() => expect(result.current.clip).toEqual(first));
    act(() => result.current.skip());
    act(() => result.current.mark('try'));
    await waitFor(() => expect(result.current.screen).toBe('choose'));
    expect(result.current.clip.outcome).toBe('try');
    expect(result.current.count).toBe(0);
    act(() => result.current.setManual(project));
    act(() => result.current.back());
    expect(result.current.screen).toBe('choose');
    expect(result.current.manual).toBeUndefined();
    act(() => result.current.choose(project));
    await waitFor(() => expect(result.current.screen).toBe('summary'));
    expect(result.current.count).toBe(1);
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.saved).toBe(1));
    expect(database.finishReview).toHaveBeenCalledWith(['b']);
    expect(result.current.clips).toEqual([first]);
    expect(database.discardReview).not.toHaveBeenCalled();
    expect(result.current.covers?.map((item) => item.id)).toEqual(['b']);
    act(() => result.current.watch(first.id));
    expect(result.current.covers).toBeUndefined();
    expect(result.current.saved).toBe(0);
  });

  it('shows at most three posters and the full count when the batch is saved', async () => {
    const ready = Array.from({ length: 50 }, (_, index) => ({
      ...first,
      id: String(index),
      outcome: 'try' as const,
      project,
    }));
    const { start } = phone(ready);
    const { result } = start();
    await waitFor(() => expect(result.current.screen).toBe('summary'));
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.saved).toBe(50));
    expect(result.current.covers).toEqual(ready.slice(0, 3));
    expect(result.current.clips).toEqual([]);
    expect(result.current.canUndo).toBe(false);
  });

  it('keeps the current clip on failed writes and excludes missing movies after a rollback', async () => {
    const reviewed = { ...second, project, outcome: 'send' as const };
    const { database, start } = phone([first, reviewed]);
    const { result } = start();
    await waitFor(() => expect(result.current.clip).toEqual(first));
    database.updateReview.mockRejectedValueOnce(new Error('private/path'));
    act(() => result.current.mark('send', project));
    await waitFor(() => expect(result.current.error).toBe('attempts.changeFailed'));
    expect(result.current.clip).toEqual(first);
    act(() => result.current.mark('try', project));
    await waitFor(() => expect(result.current.screen).toBe('summary'));
    expect(result.current.count).toBe(2);
    database.finishReview.mockRejectedValueOnce(new Error('private/path'));
    database.reviewClips.mockResolvedValueOnce([
      { ...first, project, outcome: 'try' },
      { ...reviewed, missing: true },
    ]);
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.count).toBe(1));
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.saved).toBe(1));
    expect(database.finishReview).toHaveBeenLastCalledWith(['a']);
    expect(result.current.clips).toMatchObject([{ id: 'b', missing: true }]);
  });

  it('adds a batch from the list without leaving it, and keeps completed choices', async () => {
    const ready = { ...first, project, outcome: 'send' as const };
    const { start, now, close } = phone([ready]);
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.screen).toBe('summary'));
    expect(pick).not.toHaveBeenCalled();
    pick.mockResolvedValue('started');
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    now([ready, second], job());
    rerender(true);
    await waitFor(() => expect(result.current.clips).toEqual([ready, second]));
    expect(result.current.count).toBe(1);
    expect(result.current.screen).toBe('summary');
    pick.mockResolvedValue('dismissed');
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
    expect(close).not.toHaveBeenCalled();
  });

  it('opens the first new video as soon as it is in, and never moves off it for the next one', async () => {
    const { start, now, close } = phone([first]);
    pick.mockImplementation(async () => {
      show.job = job();
      return 'started';
    });
    const { result, rerender } = start('add');
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    rerender(true);
    await waitFor(() => expect(result.current.job).not.toBeNull());
    // Last week's video waits. Nothing is locked, so close still works.
    expect(result.current.clip).toBeUndefined();
    expect(result.current.busy).toBe(false);
    now([first, second], job({ landed: ['b'] }));
    rerender(true);
    await waitFor(() => expect(result.current.clip).toEqual(second));
    now([third, first, second]);
    rerender(true);
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    expect(result.current.clip).toEqual(second);
    act(() => result.current.back());
    expect(close).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it('keeps a video that lands while a label is being saved', async () => {
    const { database, start, now } = phone();
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.clip).toEqual(first));
    let written: () => void = () => {};
    database.updateReview.mockReturnValueOnce(new Promise<void>((done) => (written = done)));
    act(() => result.current.mark('send', project));
    now([first, second, third], job());
    rerender(true);
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    act(() => written());
    await waitFor(() => expect(result.current.count).toBe(1));
    expect(result.current.clips.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('shows an import that is already running instead of opening Photos again', async () => {
    const { database, start, now, close } = phone([]);
    show.job = job();
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.job).not.toBeNull());
    expect(pick).not.toHaveBeenCalled();
    now([first], job({ landed: ['a'] }));
    rerender(true);
    await waitFor(() => expect(result.current.clip).toEqual(first));
    database.reviewClips.mockResolvedValue([]);
    act(() => result.current.remove());
    await waitFor(() => expect(result.current.clip).toBeUndefined());
    expect(close).not.toHaveBeenCalled();
    act(() => result.current.stop());
    expect(stop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it('shows what an earlier import could not bring instead of opening Photos over it', async () => {
    const { start } = phone([]);
    show.job = job({ phase: 'done', slots: [{ index: 0, state: 'failed', problem: 'offline' }] as never });
    const { result } = start('add');
    await waitFor(() => expect(result.current.job).not.toBeNull());
    expect(pick).not.toHaveBeenCalled();
    expect(result.current.canAdd).toBe(true);
  });

  it('goes on with videos that landed in front of the one that was marked', async () => {
    const { start, now } = phone([third]);
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.clip).toEqual(third));
    now([first, third, second]);
    rerender(true);
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    act(() => result.current.watch(second.id));
    act(() => result.current.mark('send', project));
    await waitFor(() => expect(result.current.clip).toEqual(first));
    expect(result.current.screen).toBe('play');
  });

  it('stays open when more videos landed while one was being removed', async () => {
    const { database, start, close } = phone([first]);
    const { result } = start();
    await waitFor(() => expect(result.current.clip).toEqual(first));
    database.discardReview.mockImplementationOnce(async () => {
      database.reviewClips.mockResolvedValue([second]);
    });
    act(() => result.current.remove());
    await waitFor(() => expect(result.current.clip).toEqual(second));
    expect(close).not.toHaveBeenCalled();
  });

  it('goes back when Photos is dismissed instead of opening videos from another day', async () => {
    const { start, close } = phone([first]);
    pick.mockResolvedValue('dismissed');
    const { result } = start('add');
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(result.current.clip).toBeUndefined();
  });

  it('falls back to the waiting videos when none of the new ones came through', async () => {
    const { start, close } = phone([first]);
    pick.mockImplementation(async () => {
      show.job = job({ phase: 'done' });
      return 'started';
    });
    const { result, rerender } = start('add');
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    rerender(true);
    await waitFor(() => expect(result.current.clip).toEqual(first));
    expect(close).not.toHaveBeenCalled();
  });

  it('says so when the picker breaks, and can open it again', async () => {
    const { start } = phone([]);
    pick.mockRejectedValueOnce(new Error('private/path'));
    const { result } = start('add');
    await waitFor(() => expect(result.current.error).toBe('attempts.importFailed'));
    pick.mockResolvedValue('started');
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
    expect(result.current.error).toBeUndefined();
  });

  it('does not pop a superseding share route when the picker is interrupted', async () => {
    const { start, close } = phone([]);
    let resolve: () => void = () => {};
    pick.mockReturnValue(new Promise((done) => (resolve = () => done('dismissed'))));
    const { rerender } = start();
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    rerender(false);
    await act(async () => resolve());
    expect(close).not.toHaveBeenCalled();
    rerender(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('never routes a retired archive and sends no private parameters to the router', () => {
    const { archive, database } = phone();
    const session = { id: 's1', startedAt: 1, endedAt: 2 };
    openReview(archive, 'add', session);
    openReview(archive, 'resume');
    expect(push.mock.calls).toEqual([['/review-videos']]);
    const intent = reviewIntent();
    expect(intent).toEqual({ archive, mode: 'add', session });
    clearIntent(intent);
    database.current.mockReturnValue(false);
    openReview(archive, 'add');
    expect(reviewIntent()).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
  });
});
