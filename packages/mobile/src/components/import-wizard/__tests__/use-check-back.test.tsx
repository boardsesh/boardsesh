// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckContext, CheckPass } from '../../../lib/attempts/check-questions/types';
import { climb, contextOf, film } from '../../../lib/attempts/check-questions/__tests__/import';
import type { ImportRun } from '../../../lib/attempts/import-pipeline/state';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';

// What there is to do besides answering: take the last answer back, remove a video, split one.

const app = vi.hoisted(() => ({
  parts: [] as string[],
  context: null as unknown,
  runId: null as string | null,
  pass: null as CheckPass | null,
  order: [] as string[],
  takeBack: vi.fn(),
  turns: vi.fn(),
  track: vi.fn(),
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    setPass: (pass: CheckPass) => {
      app.pass = pass;
      app.order.push('pass');
    },
    pass: () => app.pass,
    snapshot: () => app.runId && { id: app.runId },
  },
}));
vi.mock('../use-run-parts', () => ({ useRunParts: (_archive: Archive, id: string | null) => (id ? app.parts : []) }));
vi.mock('../use-check-context', () => ({ useCheckContext: () => ({ context: app.context, isReading: false }) }));
vi.mock('../use-leftover-turns', () => ({ useLeftoverTurns: app.turns }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: app.track }));
vi.mock('../../../lib/attempts/import-wizard/accepted-here', () => ({
  acceptedHere: (_archive: Archive, sure: { clip: ReviewClip }[]) => new Map(sure.map(({ clip }) => [clip.id, {}])),
}));
vi.mock('../../../lib/attempts/import-wizard/take-back', () => ({
  fileHere: (into: Archive, accepted: Parameters<Archive['finishReview']>[1] & object) =>
    into.finishReview([...accepted.keys()], accepted),
  takeBackAnswer: app.takeBack,
}));

import { useCheck } from '../use-check';

let clock = 0;
let library: ReviewClip[] = [];
const discardReview = vi.fn();
const newArchive = () =>
  ({
    current: () => true,
    reviewClips: async () => library,
    updateReview: async (ids: string[], patch: Partial<ReviewClip>) => {
      app.order.push('write');
      library = library.map((clip) => (ids.includes(clip.id) ? { ...clip, ...patch } : clip));
    },
    finishReview: async (ids: string[]) => {
      library = library.filter(({ id }) => !ids.includes(id));
    },
    discardReview,
  }) as unknown as Archive;
let archive = newArchive();
const runOf = (...ids: string[]) =>
  ({
    id: 'run',
    phase: 'needs-look',
    preset: null,
    videos: ids.map((clipId) => ({ state: 'landed', clipId })),
  }) as unknown as ImportRun;

beforeEach(() => {
  vi.clearAllMocks();
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  Object.assign(app, { order: [], pass: null });
  archive = newArchive();
  app.takeBack.mockImplementation(async (_archive: Archive, clips: readonly ReviewClip[]) => {
    app.order.push('take back');
    const ids = new Set(clips.map(({ id }) => id));
    library = [...library.filter(({ id }) => !ids.has(id)), ...clips];
    return [];
  });
  discardReview.mockImplementation(async (id: string) => {
    library = library.filter((clip) => clip.id !== id);
  });
});

async function open(videos: ReviewClip[], run: ImportRun | null, context: Partial<CheckContext> = {}) {
  library = videos;
  app.context = { ...contextOf(videos), ...context };
  app.runId = run?.id ?? null;
  const hook = renderHook(() => useCheck({ archive, run, isAboutRun: run !== null, isAsking: true }));
  await waitFor(() => expect(hook.result.current.isLoaded).toBe(true));
  const tap = async (work: (check: ReturnType<typeof useCheck>) => void, wait = 1000) => {
    clock += wait;
    await act(async () => work(hook.result.current));
  };
  return { check: () => hook.result.current, tap };
}
const onClimb = (id: string, minutes: number, over: Partial<ReviewClip> = {}) =>
  film(id, minutes, { project: climb('one'), ...over });
const counted = () => app.track.mock.calls.map(([event]) => event.properties);

describe('the last answer', () => {
  it('is said until the next one, and brings its question back with everything as it was', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    expect(check().last).toBeNull();
    const first = check().card!;
    const before = library.find(({ id }) => id === first.videoIds[0]);
    await tap((now) => now.answer('send'));
    expect(check().last?.said).toMatchObject({ is: 'answer', label: { key: 'bulk.ascent' } });
    app.order = [];
    await tap((now) => now.last?.undo());
    expect(check()).toMatchObject({
      card: { id: first.id },
      position: { index: 1, total: 2 },
      settled: [],
      last: null,
    });
    expect(app.takeBack.mock.calls[0][1]).toEqual([before]);
    // The library first. The run would file it again by the old pass otherwise.
    expect(app.order).toEqual(['take back', 'pass']);
    expect(app.pass?.answeredCards.size).toBe(0);
    expect(check().counts.current).toMatchObject({ answered: 1, takenBack: 1 });
    expect(counted()).toEqual([{ step: 'undo', scope: 'answer', count_bucket: '1', refused: 'none' }]);
  });

  it('is only the newest one', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    await tap((now) => now.answer('send'));
    const { last } = check();
    const second = check().card!;
    await tap((now) => now.answer('try'));
    expect(check().last?.said).toMatchObject({ label: { key: 'bulk.attempt' } });
    await tap(() => check().last?.undo());
    expect(check()).toMatchObject({ card: { id: second.id }, cardCount: 1, last: null });
    // A tap on the line of before does what it said, once.
    await tap(() => last?.undo());
    await tap(() => last?.undo());
    expect(app.takeBack).toHaveBeenCalledTimes(2);
    expect(check()).toMatchObject({ cardCount: 2, position: { index: 1 } });
  });

  it('takes a skip back without a word to the library', async () => {
    const { check, tap } = await open([onClimb('a', 0)], runOf('a'));
    await tap((now) => now.skip());
    expect(check()).toMatchObject({ cardCount: 0, last: { said: { is: 'skip' } } });
    await tap((now) => now.last?.undo());
    expect(check()).toMatchObject({ cardCount: 1, position: { index: 1, total: 1 } });
    expect(app.takeBack).not.toHaveBeenCalled();
    expect(app.pass?.skipped.size).toBe(0);
  });

  it('says the climb by its name', async () => {
    const { check, tap } = await open([film('a', 0)], runOf('a'));
    const { answers } = check().card as unknown as { answers: { id: string; climb?: unknown }[] };
    await tap((now) => now.answer(answers.find((answer) => !answer.climb)!.id));
    expect(check().last).toBeNull();
    await tap((now) => now.pickClimb(climb('two')));
    expect(check().last?.said).toEqual({ is: 'climb', name: climb('two').climbName });
  });

  it('also brings back a video of an earlier import, which this screen saved', async () => {
    const { check, tap } = await open([onClimb('old', 0)], null);
    await tap((now) => now.answer('try'));
    expect(library).toEqual([]);
    await tap((now) => now.last?.undo());
    expect(app.takeBack.mock.calls[0][1]).toMatchObject([{ id: 'old', outcome: null }]);
    expect(check()).toMatchObject({ cardCount: 1, settled: [] });
  });

  it('says why a video stays where it is, and leaves it answered', async () => {
    app.takeBack.mockImplementation(async () => {
      library = [];
      return [{ id: 'old', reason: 'posted' }];
    });
    const { check, tap } = await open([onClimb('old', 0)], null);
    await tap((now) => now.answer('try'));
    await tap((now) => now.last?.undo());
    await waitFor(() => expect(check()).toMatchObject({ error: 'wizard.refused.posted', cardCount: 0 }));
    expect(check()).toMatchObject({ settled: ['old'], position: { index: 2 } });
    expect(counted()).toMatchObject([{ count_bucket: '0', refused: 'posted' }]);
  });
});

describe('Undo of an answer that is still being written', () => {
  /** The first write waits until the test says how it ends. */
  const holdWrite = () => {
    const held = Promise.withResolvers<void>();
    const update = archive.updateReview.bind(archive);
    vi.spyOn(archive, 'updateReview').mockImplementationOnce(async (ids, patch) => {
      await held.promise;
      return update(ids, patch);
    });
    return held;
  };

  it('opens the question at once, and goes to the library after the answer did', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    const first = check().card!;
    const held = holdWrite();
    await tap((now) => now.answer('send'));
    await tap((now) => now.last?.undo());
    expect(check()).toMatchObject({ card: { id: first.id }, position: { index: 1, total: 2 }, settled: [] });
    expect(app.takeBack).not.toHaveBeenCalled();
    await act(async () => held.resolve());
    await waitFor(() => expect(app.order).toEqual(['write', 'pass', 'take back', 'pass']));
    expect(library.every(({ outcome }) => outcome === null)).toBe(true);
    expect(app.pass?.answeredCards.size).toBe(0);
    expect(check()).toMatchObject({ card: { id: first.id }, cardCount: 2, settled: [], error: null });
  });

  it('leaves the question open once when the answer fails, and it can be answered again', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    const first = check().card!;
    const held = holdWrite();
    await tap((now) => now.answer('send'));
    await tap((now) => now.last?.undo());
    await act(async () => held.reject(new Error('locked')));
    await waitFor(() => expect(app.takeBack).toHaveBeenCalledOnce());
    expect(check()).toMatchObject({
      card: { id: first.id },
      cardCount: 2,
      position: { index: 1, total: 2 },
      settled: [],
      last: null,
    });
    expect(library.every(({ outcome }) => outcome === null)).toBe(true);
    await tap((now) => now.answer('try'));
    expect(check()).toMatchObject({ cardCount: 1, position: { index: 2, total: 2 } });
    expect(library.find(({ id }) => id === first.videoIds[0])).toMatchObject({ outcome: 'try' });
  });

  it('says whether it did anything, and is gone after something else was taken back', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    await tap((now) => now.answer('send'));
    const { last } = check();
    const did: (boolean | undefined)[] = [];
    await tap(() => did.push(last?.undo()));
    await tap(() => did.push(last?.undo()));
    expect(did).toEqual([true, false]);
    await tap((now) => now.answer('send'));
    await tap((now) => now.forgetLast());
    expect(check()).toMatchObject({ last: null, cardCount: 1 });
  });
});

describe('a video that they want gone', () => {
  it('leaves Boardsesh, whatever is asked about it, and counts as no answer', async () => {
    const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], runOf('a', 'b'));
    const [id] = check().card!.videoIds;
    await tap((now) => now.remove(id));
    expect(discardReview).toHaveBeenCalledExactlyOnceWith(id);
    expect(check()).toMatchObject({ cardCount: 1, position: { index: 1, total: 1 }, settled: [], last: null });
    expect(check().counts.current).toMatchObject({ answered: 0, removed: 1 });
    await tap((now) => now.remove('nobody'));
    expect(discardReview).toHaveBeenCalledTimes(1);
  });

  it('is there again when it could not be removed', async () => {
    discardReview.mockRejectedValue(new Error('locked'));
    const { check, tap } = await open([onClimb('a', 0)], runOf('a'));
    await tap((now) => now.remove('a'));
    await waitFor(() => expect(check()).toMatchObject({ cardCount: 1, error: 'attempts.changeFailed' }));
  });
});

describe('splitting a video', () => {
  it('opens the editor for the one on screen, and answers nothing when they leave it', async () => {
    const { check, tap } = await open([onClimb('a', 0)], runOf('a'));
    await tap((now) => now.adjustSplit('a'));
    expect(check().detour).toMatchObject({ is: 'split', clipId: 'a', answerId: null });
    await tap((now) => now.leaveDetour());
    expect(check()).toMatchObject({ detour: null, cardCount: 1 });
    await tap((now) => now.adjustSplit('a'));
    await tap((now) => now.splitDone());
    expect(check()).toMatchObject({ detour: null, cardCount: 1, last: null });
    expect(app.order).toEqual([]);
  });

  it('asks about the tries that were found in a video of an earlier import', async () => {
    const turns = new Map([['old', { breaks: [{ before: 30_000, at: 40_000, after: 50_000 }], openedMs: 90_000 }]]);
    const { check, tap } = await open([onClimb('old', 0, { durationMs: 90_000 })], null, { turns });
    // Of nothing that a run is at work on.
    expect(app.turns.mock.lastCall?.slice(1)).toMatchObject([[{ id: 'old' }], true]);
    expect(check().card).toMatchObject({ type: 'split-video', videoIds: ['old'] });
    await tap((now) => now.answer('split'));
    expect(check().detour).toMatchObject({ is: 'split', clipId: 'old', answerId: 'split' });
    // The editor reads and cuts with the same parts of the phone.
    expect(app.turns.mock.lastCall?.[2]).toBe(false);
  });

  it('asks about the parts of an earlier visit too, with the videos of the run', async () => {
    app.parts = ['part'];
    const { check } = await open([onClimb('a', 0), onClimb('part', 5), onClimb('old', 90)], runOf('a'));
    app.parts = [];
    expect(check().cardCount).toBe(2);
  });

  it('leaves the videos of a run to the run', async () => {
    await open([onClimb('a', 0), onClimb('old', 90)], runOf('a'));
    expect(app.turns.mock.lastCall?.[1]).toMatchObject([{ id: 'old' }]);
  });
});
