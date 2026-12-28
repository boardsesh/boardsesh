// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { matches, phone, reviewEnding } from './ending-review-phone';
import { suggestOutcomes } from '../../../lib/attempts/suggest-outcome';
import { useVideoReview } from '../use-video-review';

const climb = {
  boardName: 'kilter',
  climbUuid: 'ridge',
  climbName: 'The ridge',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
} as const;
const logged = { ...climb, tickUuid: 'tick' };
const video = (id: string, filmedMs: number, project: ReviewClip['project'] = climb): ReviewClip => ({
  id,
  filmedMs,
  addedAt: filmedMs,
  durationMs: 20000,
  width: 540,
  height: 960,
  bytes: 1000,
  project,
  outcome: null,
});
const first = video('first', 1000);
const second = video('second', 30000);
const high = { anchorMs: 13000, rank: 0.95 };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function review(clips: ReviewClip[]) {
  const logs = new Map([['tick', { status: 'send' as const, at: 60000 }]]);
  matches.mockImplementation((_: Archive, current: ReviewClip[]) => ({
    matches: new Map(),
    logs,
    outcomes: suggestOutcomes(current, new Map(), logs),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  }));
  const updateReview = vi.fn(async () => {});
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
    updateReview,
  } as unknown as Archive;
  const { result } = renderHook(() => useVideoReview({ archive, ...phone.resume }, true, vi.fn()));
  await waitFor(() => expect(result.current.ordered).toHaveLength(clips.length));
  return { result, updateReview };
}

it('checks the remaining videos again when my answer frees the later logged send', async () => {
  const { result } = await review([
    { ...first, project: logged },
    { ...second, project: logged },
  ]);
  expect(result.current.ordered[1].outcome).toBe('send');
  act(() => result.current.watch(first.id));
  await act(async () => result.current.mark('send'));
  expect(result.current.ordered[1].outcome).toBeNull();
  expect(result.current.reading?.clip.id).toBe(second.id);
  await act(async () => result.current.undo());
  expect(result.current.reading?.clip.id).toBe(first.id);
  expect(result.current.ordered[1].outcome).toBe('send');
});

it('prioritises the newly unanswered likely send over another uncertain finish', async () => {
  const other = video('other', 70000);
  const { result } = await review([{ ...first, project: logged }, { ...second, project: logged }, other]);
  reviewEnding
    .mockResolvedValueOnce(high)
    .mockResolvedValueOnce(high)
    .mockResolvedValueOnce({ anchorMs: 7000, rank: 0.6 });
  await act(async () => result.current.endings?.start());
  act(() => result.current.watchEnding(first.id));
  await act(async () => result.current.mark('send'));
  expect(result.current.reading?.clip.id).toBe(second.id);
  expect(result.current.reading?.hint).toBe('send');
  expect(result.current.endingLoop).toEqual([9.5, 14.5]);
});

it.each(['answer', 'skip', 'choose'])(
  'starts a detected loop on %s without losing my place on a manual return',
  async (path) => {
    const { result } = await review([path === 'choose' ? { ...first, project: null } : first, second]);
    act(() => result.current.watch(second.id));
    act(() => {
      result.current.remember(18);
      result.current.back();
    });
    reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce(high);
    await act(async () => result.current.endings?.start());
    act(() => result.current.watch(second.id));
    expect(result.current.initialTime).toBe(18);
    act(() => result.current.watch(first.id));
    if (path === 'skip') {
      act(() => result.current.skip());
    } else {
      await act(async () => result.current.mark('try'));
      if (path === 'choose') {
        expect(result.current.place.screen).toBe('choose');
        await act(async () => result.current.choose(climb));
      }
    }
    expect(result.current.reading?.clip.id).toBe(second.id);
    expect(result.current.endingLoop).toEqual([9.5, 14.5]);
    expect(result.current.initialTime).toBe(0);
  },
);

it('resumes a video with no detected finish and leaves skipped takes out', async () => {
  const { result } = await review([first, second]);
  act(() => result.current.watch(second.id));
  act(() => {
    result.current.remember(11);
    result.current.watch(first.id);
  });
  act(() => result.current.skip());
  expect(result.current.initialTime).toBe(11);
  expect(result.current.endingLoop).toBeUndefined();
  await act(async () => result.current.mark('try'));
  expect(result.current.place.screen).toBe('list');
});

it('keeps a failed answer in the queue if Skip was tapped while saving', async () => {
  const { result, updateReview } = await review([first, second]);
  updateReview.mockRejectedValueOnce(new Error('Could not save'));
  act(() => result.current.watch(first.id));
  await act(async () => {
    result.current.mark('send');
    result.current.skip();
  });
  expect(result.current.error).toBe('attempts.changeFailed');
  expect(result.current.reading?.clip.id).toBe(first.id);
  act(() => result.current.watch(second.id));
  act(() => result.current.skip());
  expect(result.current.reading?.clip.id).toBe(first.id);
});

it.each(['back', 'swipe'])('respects a %s action arriving just after Skip', async (action) => {
  const third = video('third', 70000);
  const { result } = await review([first, second, third]);
  act(() => result.current.watch(first.id));
  act(() => {
    result.current.skip();
    if (action === 'back') {
      result.current.back();
    } else {
      result.current.watch(third.id);
    }
  });
  expect(result.current.place).toEqual(action === 'back' ? { screen: 'list' } : { screen: 'play', id: third.id });
});
