// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useVideoReview } from '../use-video-review';

const { reviewEnding, matches } = vi.hoisted(() => ({ reviewEnding: vi.fn(), matches: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({
  attemptStorage: { reserveEnding: () => 'token', cancelEnding: vi.fn(), reviewEnding },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../open-intake', () => ({
  openIntake: vi.fn(),
  hadNoPicker: () => false,
  hadNoRoom: async () => false,
}));
vi.mock('../use-import-gate', () => ({ useImportGate: () => ({ step: null, pass: vi.fn() }) }));
vi.mock('../use-link-questions', () => ({ useLinkQuestions: () => vi.fn() }));
const phone = vi.hoisted(() => ({ revision: 0, resume: { mode: 'resume', surface: 'logbook' } as const }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => phone.revision }));
vi.mock('../../../lib/attempts/import-job', () => ({ startImport: vi.fn(), stopImport: vi.fn() }));
vi.mock('../../../lib/attempts/import-job-state', () => ({
  importJob: () => null,
  useImportJob: () => null,
  isImporting: () => false,
  hasFailed: () => false,
}));
vi.mock('../../../lib/attempts/use-review-matches', () => ({ useReviewMatches: matches }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticSuccess: vi.fn() }));
afterEach(cleanup);

it('forgets the playhead after replacing a Photos link with a movie of the same length', async () => {
  const clip = { id: 'one', filmedMs: 1, durationMs: 20000, link: 'here', version: 'v1', outcome: null, project: null };
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map(),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  let sourceRevision = 1;
  const archive = {
    key: 'owner',
    current: () => true,
    reviewClips: async () => [{ ...clip, sourceRevision }],
  } as unknown as Archive;
  const { result, rerender } = renderHook(() => useVideoReview({ archive, ...phone.resume }, true, vi.fn()));
  await waitFor(() => expect(result.current.isAlone).toBe(true));
  act(() => result.current.remember(13));
  rerender();
  expect(result.current.initialTime).toBe(13);
  act(() => result.current.findTurns());
  expect(result.current.splitting).toBe(true);
  sourceRevision++;
  phone.revision++;
  rerender();
  await waitFor(() => expect(result.current.clips[0]?.sourceRevision).toBe(2));
  expect(result.current.splitting).toBe(false);
  expect(result.current.initialTime).toBe(0);
});

it('asks about the original immediately after a split and keeps the copies in review', async () => {
  const clip = {
    id: 'original',
    addedAt: 1,
    filmedMs: 1,
    durationMs: 90000,
    project: null,
    outcome: null,
    width: 720,
    height: 1280,
    bytes: 1000,
  };
  const copy = { ...clip, id: 'part', durationMs: 36000, needsConfirmation: true as const };
  const suggested = { project: { tickUuid: 'tick', climbUuid: 'route' }, tickAt: 3, wallAt: null };
  const log = { outcome: 'send', source: 'log' };
  matches.mockReturnValue({
    matches: new Map([
      ['original', { suggested }],
      ['part', { suggested }],
    ]),
    outcomes: new Map([
      ['original', log],
      ['part', log],
    ]),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  const reviewClips = vi.fn(async () => [clip]);
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///source.mp4',
    reviewClips,
  } as unknown as Archive;
  const { result, rerender } = renderHook(() => useVideoReview({ archive, ...phone.resume }, true, vi.fn()));
  await waitFor(() => expect(result.current.isAlone).toBe(true));
  expect(result.current.count).toBe(1);
  act(() => result.current.findTurns());
  expect(result.current.splitting).toBe(true);
  act(() => result.current.partAdded(copy));
  expect(result.current.count).toBe(0);
  const shared = { ...clip, needsConfirmation: true };
  reviewClips.mockResolvedValue([shared, copy]);
  phone.revision++;
  rerender();
  await waitFor(() => expect(result.current.clips).toHaveLength(2));
  expect(result.current.splitting).toBe(true);
  act(() => result.current.showList());
  expect(result.current.splitting).toBe(false);
  expect(result.current.count).toBe(0);
});

it('still checks a single video the logbook labelled, and Save keeps its send', async () => {
  const clip = { id: 'sent', filmedMs: 1, durationMs: 20_000, project: { tickUuid: 'tick' }, outcome: null };
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map([[clip.id, { outcome: 'send', source: 'log' }]]),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => [clip],
  };
  reviewEnding.mockResolvedValueOnce({ anchorMs: 8000, rank: 0.65, trimStartMs: 2000, trimEndMs: 12_000 });
  const intent = { archive: archive as unknown as Archive, ...phone.resume } as const;
  const { result } = renderHook(() => useVideoReview(intent, true, vi.fn()));
  await waitFor(() => expect(result.current.isAlone).toBe(true));
  await act(async () => result.current.checkSingle?.());
  expect(result.current.endings?.trims?.remaining).toBe(1);
  expect(result.current.ordered[0]).toMatchObject({ outcome: 'send', hint: 'check', isReady: true });
});

it('checks an auto-opened recording only on request and keeps the original after undo', async () => {
  const project = { tickUuid: 'tick', climbUuid: 'climb', climbName: 'Slab' };
  const clip = { id: 'long', filmedMs: 1, durationMs: 420_000, project, outcome: null };
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map(),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  const pending = Promise.withResolvers<object>();
  reviewEnding.mockClear().mockReturnValueOnce(pending.promise);
  const finishReview = vi.fn(async () => {});
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => [clip],
    finishReview,
    updateReview: vi.fn(async () => {}),
  } as unknown as Archive;
  const intent = { archive, ...phone.resume } as const;
  const { result, rerender } = renderHook((focused) => useVideoReview(intent, focused, vi.fn()), {
    initialProps: true,
  });
  await waitFor(() => expect(result.current.isAlone).toBe(true));
  expect(reviewEnding).not.toHaveBeenCalled();
  rerender(false);
  expect(result.current.checkSingle).toBeUndefined();
  rerender(true);
  act(() => result.current.checkSingle?.());
  expect(result.current.place.screen).toBe('list');
  expect(result.current.endings?.running).toBe(true);
  expect(reviewEnding).toHaveBeenCalledExactlyOnceWith('token', 'owner', clip.id);
  await act(async () => {
    pending.resolve({ trimStartMs: 207000, trimReleaseMs: 226000, trimEndMs: 228000 });
    await pending.promise;
  });
  act(() => result.current.watchEnding(clip.id));
  expect(result.current.endingLoop).toEqual([222.5, 227.5]);
  expect(result.current.checkSingle).toBeUndefined();
  act(() => result.current.changeTrim?.());
  expect(result.current.trimmed).toBe(true);
  expect(result.current.endingLoop).toEqual([207, 228]);
  expect(result.current.count).toBe(0);
  act(() => result.current.changeTrim?.());
  expect(result.current.trimmed).toBe(false);
  expect(result.current.endingLoop).toBeUndefined();
  expect(result.current.initialTime).toBe(0);
  act(() => result.current.back());
  act(() => result.current.watchEnding(clip.id));
  expect(result.current.endingLoop).toEqual([222.5, 227.5]);
  await act(async () => result.current.mark('send'));
  expect(result.current.place.screen).toBe('list');
  expect(result.current.endings?.trims?.remaining).toBe(0);
  await act(async () => result.current.finish());
  expect(finishReview).toHaveBeenCalledExactlyOnceWith([clip.id], new Map([[clip.id, { project, outcome: 'send' }]]));
});

it('plays an opening-only trim to the original end, then restores the whole video', async () => {
  const clip = { id: 'idle', filmedMs: 1, durationMs: 150_125, project: null, outcome: null };
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => [clip],
  } as unknown as Archive;
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map(),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  reviewEnding.mockResolvedValueOnce({ setupStartMs: 8_500, setupDurationMs: clip.durationMs });
  const intent = { archive, ...phone.resume } as const;
  const { result } = renderHook(() => useVideoReview(intent, true, vi.fn()));
  await waitFor(() => expect(result.current.isAlone).toBe(true));
  await act(async () => result.current.checkSingle?.());
  await waitFor(() => expect(result.current.endings?.checked).toBe(1));
  expect(result.current.endings?.hints.size).toBe(0);
  act(() => result.current.endings?.trims?.choose(clip.id, true));
  act(() => result.current.watchEnding(clip.id));
  expect(result.current.endingLoop).toEqual([8.5, 150.125]);
  expect(result.current.count).toBe(0);
  act(() => result.current.changeTrim?.());
  expect(result.current.endingLoop).toBeUndefined();
  expect(result.current.initialTime).toBe(0);
});

it.each([
  ...[0.3, 0.65].map((rank) => ({
    kind: `logged attempt at ${rank}`,
    response: { anchorMs: 9000, rank },
    loop: [5.5, 10.5],
    durationMs: 20_000,
    logged: 'try',
  })),
  { kind: 'isolated bystander', response: { reviewOnlyStartMs: 12_250 }, loop: [12.25, 17.25], durationMs: 20_000 },
  {
    kind: 'steady match',
    response: { anchorMs: 9000, rank: 0.27, matchReview: 1 },
    loop: [5.5, 10.5],
    durationMs: 20_000,
    logged: 'try',
  },
  {
    kind: 'reflected finish',
    response: { anchorMs: 9000, rank: 0.65, mirrorSupport: 1 },
    loop: [5.5, 10.5],
    durationMs: 20_000,
    logged: 'try',
  },
  {
    kind: 'possible earlier finish',
    response: { trimStartMs: 207_000, trimReleaseMs: 226_000, trimEndMs: 228_000, earlierSupport: 1 },
    loop: [222.5, 227.5],
    durationMs: 420_000,
    logged: 'try',
  },
])(
  'restarts a $kind loop on automatic advance and strip navigation after watching the full recording',
  async ({ response, loop, durationMs, logged = 'send' }) => {
    const project = { tickUuid: 'tick', climbUuid: 'climb', climbName: 'Slab' };
    const clips = ['normal', 'review'].map((id) => ({ id, filmedMs: 1, durationMs, project, outcome: null }));
    matches.mockReturnValue({
      matches: new Map(),
      outcomes: new Map([['review', { outcome: logged, source: 'log' }]]),
      logs: new Map(),
      sends: [],
      recent: [],
      loading: false,
      since: 1,
    });
    reviewEnding.mockResolvedValueOnce({ anchorMs: 8_000, rank: 0.3 }).mockResolvedValueOnce(response);
    const archive = {
      key: 'owner',
      current: () => true,
      uri: () => 'file:///movie.mp4',
      reviewClips: async () => clips,
    } as unknown as Archive;
    const intent = { archive, ...phone.resume } as const;
    const { result } = renderHook(() => useVideoReview(intent, true, vi.fn()));
    await waitFor(() => expect(result.current.count).toBe(1));
    for (const { id } of clips) {
      act(() => result.current.watch(id));
      act(() => {
        result.current.remember(2);
        result.current.back();
      });
    }
    await act(async () => result.current.endings?.start());
    expect(result.current.count).toBe(logged === 'send' ? 1 : 0);
    act(() => result.current.watch('normal'));
    expect(result.current.initialTime).toBe(2);
    act(() => result.current.skip());
    expect(result.current.reading?.clip.id).toBe('review');
    expect(result.current.endingLoop).toEqual(loop);
    expect(result.current.initialTime).toBe(0);
    act(() => result.current.remember(18));
    act(() => result.current.watch('normal'));
    act(() => result.current.watch('review'));
    expect(result.current.endingLoop).toEqual(loop);
    expect(result.current.initialTime).toBe(0);
  },
);

it.each([0.65, 0.92])('keeps the chosen cut through an explicit Send and Save at rank %s', async (rank) => {
  const id = 'long';
  const project = { tickUuid: 'tick', climbUuid: 'climb', climbName: 'Slab' };
  const clips = [id, 'short'].map((id) => ({ id, filmedMs: 1, durationMs: 45_000, project, outcome: null }));
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map([[id, { outcome: 'try', source: 'log' }]]),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  reviewEnding
    .mockResolvedValueOnce({ anchorMs: 32_000, rank, trimStartMs: 4000, trimEndMs: 36_000 })
    .mockResolvedValueOnce({});
  const finishReview = vi.fn(async () => {});
  const updateReview = vi.fn(async () => {});
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
    finishReview,
    updateReview,
  } as unknown as Archive;
  const intent = { archive, ...phone.resume } as const;
  const { result } = renderHook(() => useVideoReview(intent, true, vi.fn()));
  await waitFor(() => expect(result.current.clips).toHaveLength(2));
  await act(async () => result.current.endings?.start());
  expect(result.current.endings?.uncertain?.id).toBe(id);
  act(() => result.current.watchEnding(id));
  expect(result.current.endingLoop).toEqual([28.5, 33.5]);
  act(() => {
    result.current.remember(30);
    result.current.back();
  });
  act(() => result.current.endings?.trims?.apply());
  expect(result.current.count).toBe(0);
  expect(finishReview).not.toHaveBeenCalled();
  expect(updateReview).not.toHaveBeenCalled();
  act(() => result.current.watch(id));
  expect(result.current.endingLoop).toEqual([4, 36]);
  expect(result.current.initialTime).toBe(0);
  act(() => {
    result.current.remember(20);
    result.current.back();
  });
  act(() => result.current.endings?.trims?.clear());
  act(() => result.current.watchEnding(id));
  expect(result.current.endingLoop).toEqual([28.5, 33.5]);
  expect(result.current.initialTime).toBe(0);
  act(() => result.current.back());
  act(() => result.current.endings?.trims?.apply());
  act(() => result.current.watchEnding(id));
  await act(async () => result.current.mark('send'));
  expect(updateReview).toHaveBeenCalledExactlyOnceWith([id], { project, outcome: 'send' });
  expect(result.current.endings?.trims?.selected.size).toBe(1);
  act(() => result.current.showList());
  await act(async () => result.current.finish());
  expect(finishReview).toHaveBeenCalledExactlyOnceWith(
    [id],
    new Map([[id, { project, outcome: 'send', trim: { startMs: 4000, endMs: 36_000 } }]]),
  );
  expect(result.current.endings?.trims).toBeUndefined();
});

it('saves only ready results after a check and remembers the position in full-length replays', async () => {
  const ids = ['no-release', 'possible', 'mirrored', 'waiting'];
  const clips = ids.map((id) => ({ id, filmedMs: 1, durationMs: 20_000, project: null, outcome: null }));
  const project = (id: string) => ({ tickUuid: id, climbUuid: id, climbName: id });
  matches.mockReturnValue({
    matches: new Map(ids.map((id) => [id, { suggested: { project: project(id), tickAt: 2 } }])),
    outcomes: new Map(
      ids.map((id) => [id, { outcome: id === 'mirrored' || id === 'waiting' ? 'try' : 'send', source: 'log' }]),
    ),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  const first = Promise.withResolvers<object>();
  reviewEnding
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ anchorMs: 9000, rank: 0.92, trimStartMs: 2000, trimEndMs: 13000 })
    .mockResolvedValueOnce({ anchorMs: 7100, rank: 0.55, mirrorSupport: 1 })
    .mockResolvedValueOnce({ unavailable: 1 })
    .mockResolvedValueOnce({ anchorMs: 6000, rank: 0.1 });
  const finishReview = vi.fn(async () => {});
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
    finishReview,
  } as unknown as Archive;
  const intent = { archive, ...phone.resume } as const;
  const close = vi.fn();
  const { result } = renderHook(() => useVideoReview(intent, true, close));
  await waitFor(() => expect(result.current.count).toBe(4));
  let job: Promise<void> | undefined;
  act(() => {
    job = result.current.endings?.start();
    result.current.finish();
  });
  expect(finishReview).not.toHaveBeenCalled();
  await act(async () => {
    first.resolve({});
    await job;
  });
  expect(result.current.endings?.interrupted).toBe(true);
  // Only the logged attempt that looks like a send is held back.
  expect(result.current.count).toBe(3);
  expect(result.current.endings?.likely).toEqual([]);
  expect(result.current.endings?.uncertain?.id).toBe('mirrored');
  await act(async () => {
    await result.current.endings?.start();
  });
  expect(result.current.count).toBe(3);
  act(() => result.current.watchEnding('no-release'));
  expect(result.current.endingLoop).toBeUndefined();
  act(() => {
    result.current.remember(13);
    result.current.back();
  });
  act(() => result.current.watchEnding('no-release'));
  expect(result.current.initialTime).toBe(13);
  act(() => result.current.back());
  await act(async () => result.current.finish());
  expect(finishReview).toHaveBeenCalledExactlyOnceWith(
    ['no-release', 'possible', 'waiting'],
    new Map([
      ['no-release', { project: project('no-release'), outcome: 'send', checkFinishBeforePost: true }],
      ['possible', { project: project('possible'), outcome: 'send' }],
      ['waiting', { project: project('waiting'), outcome: 'try' }],
    ]),
  );
});

it.each([
  { outcome: 'try', saved: ['ready'] },
  { outcome: 'send', saved: ['ready', 'interrupted'] },
])('saves $saved after an interrupted second view of a logged $outcome', async ({ outcome, saved }) => {
  const ids = ['ready', 'interrupted'];
  const clips = ids.map((id) => ({ id, filmedMs: 1, durationMs: 20_000, project: null, outcome: null }));
  const project = { tickUuid: 'tick', climbUuid: 'climb', climbName: 'Slab' };
  matches.mockReturnValue({
    matches: new Map(ids.map((id) => [id, { suggested: { project, tickAt: 2 } }])),
    outcomes: new Map(ids.map((id) => [id, { outcome: id === 'ready' ? 'send' : outcome, source: 'log' }])),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
  reviewEnding
    .mockResolvedValueOnce({ anchorMs: 9000, rank: 0.9 })
    .mockResolvedValueOnce({ anchorMs: 7000, rank: 0.65, unavailable: 1 });
  const finishReview = vi.fn(async () => {});
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
    finishReview,
  } as unknown as Archive;
  const intent = { archive, ...phone.resume } as const;
  const close = vi.fn();
  const { result } = renderHook(() => useVideoReview(intent, true, close));
  await waitFor(() => expect(result.current.count).toBe(2));
  await act(async () => {
    await result.current.endings?.start();
  });
  expect(result.current.endings).toMatchObject({ checked: 1, interrupted: true });
  await act(async () => result.current.finish());
  const ready = { project, outcome: 'send' };
  const interrupted = { ...ready, checkFinishBeforePost: true };
  const expected = new Map(saved.map((id) => [id, id === 'ready' ? ready : interrupted]));
  expect(finishReview).toHaveBeenCalledExactlyOnceWith(saved, expected);
});
