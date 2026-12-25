// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useVideoReview } from '../use-video-review';
import { openReview, clearIntent, reviewIntent } from '../open-review';

const { pick, push } = vi.hoisted(() => ({ pick: vi.fn(), push: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../attempt-import', () => ({ importForReview: pick }));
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
  const start = (mode: 'add' | 'resume' = 'resume') =>
    renderHook((focused: boolean) => useVideoReview(archive, mode, focused, close), { initialProps: true });
  return { database, archive, close, start };
}
beforeEach(() => {
  vi.resetAllMocks();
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

  it('retains completed choices across restarts and can start another batch', async () => {
    const ready = { ...first, project, outcome: 'send' as const };
    const { database, start } = phone([ready]);
    const { result } = start();
    await waitFor(() => expect(result.current.screen).toBe('summary'));
    expect(pick).not.toHaveBeenCalled();
    database.reviewClips.mockResolvedValueOnce([ready, second]);
    pick.mockResolvedValue({ imported: new Set(['b']), total: 2 });
    act(() => result.current.add());
    await waitFor(() => expect(result.current.clip).toEqual(second));
    expect(result.current.error).toBe('attempts.importPartial');
    expect(result.current.count).toBe(1);
    expect(result.current.screen).toBe('play');
  });

  it('opens Photos for a new import even with older videos waiting, and shows the new one first', async () => {
    const { database, start, close } = phone([first]);
    database.reviewClips.mockResolvedValueOnce([first, second]);
    pick.mockResolvedValue({ imported: new Set(['b']), total: 1 });
    const { result } = start('add');
    await waitFor(() => expect(result.current.clip).toEqual(second));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('goes back when Photos is dismissed instead of opening videos from another day', async () => {
    const { start, close } = phone([first]);
    pick.mockResolvedValue({ imported: new Set(), total: 0 });
    start('add');
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it('falls back to the waiting videos when none of the new ones could be read', async () => {
    const { start, close } = phone([first]);
    pick.mockResolvedValue({ imported: new Set(), total: 2 });
    const { result } = start('add');
    await waitFor(() => expect(result.current.clip).toEqual(first));
    expect(result.current.error).toBe('attempts.importPartial');
    expect(close).not.toHaveBeenCalled();
  });

  it('does not pop a superseding share route when the picker is interrupted', async () => {
    const { start, close } = phone([]);
    let resolve: () => void = () => {};
    pick.mockReturnValue(
      new Promise((done) => {
        resolve = () => done({ imported: new Set(), total: 0 });
      }),
    );
    const { rerender, result } = start();
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    rerender(false);
    act(() => resolve());
    await waitFor(() => expect(result.current.busy).toBe(false));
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
