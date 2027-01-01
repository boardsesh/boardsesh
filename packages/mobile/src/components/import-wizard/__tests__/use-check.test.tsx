// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CheckContext, CheckPass } from '../../../lib/attempts/check-questions/types';
import { newPass } from '../../../lib/attempts/check-questions/queue';
import { climb, contextOf, film, log } from '../../../lib/attempts/check-questions/__tests__/import';
import type { ImportRun } from '../../../lib/attempts/import-pipeline/state';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';

const app = vi.hoisted(() => ({
  setPass: vi.fn(),
  context: null as unknown,
  runId: null as string | null,
  pass: null as CheckPass | null,
  order: [] as string[],
  revision: 0,
  takeBack: vi.fn(),
  turns: vi.fn(),
  track: vi.fn(),
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => app.revision }));
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: { setPass: app.setPass, pass: () => app.pass, snapshot: () => app.runId && { id: app.runId } },
}));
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
const updateReview = vi.fn();
const finishReview = vi.fn();
const discardReview = vi.fn();
const newArchive = () =>
  ({
    current: () => true,
    reviewClips: async () => library,
    updateReview,
    finishReview,
    discardReview,
  }) as unknown as Archive;
let archive = newArchive();
const runOf = (ids: string[], phase: ImportRun['phase'] = 'needs-look') =>
  ({
    id: 'run',
    phase,
    preset: null,
    videos: ids.map((clipId) => ({ state: 'landed', clipId })),
  }) as unknown as ImportRun;

beforeEach(() => {
  vi.clearAllMocks();
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  app.order = [];
  // Of another login each time, so nothing is left of the last test.
  archive = newArchive();
  app.pass = null;
  app.setPass.mockImplementation((pass: CheckPass) => {
    app.pass = pass;
    app.order.push('pass');
  });
  updateReview.mockImplementation(async (ids: string[], patch: Partial<ReviewClip>) => {
    app.order.push('write');
    library = library.map((clip) => (ids.includes(clip.id) ? { ...clip, ...patch } : clip));
  });
  finishReview.mockImplementation(async (ids: string[]) => {
    library = library.filter(({ id }) => !ids.includes(id));
  });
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

async function open(
  videos: ReviewClip[],
  context: Partial<CheckContext>,
  run: ImportRun | null = null,
  isAboutRun = run !== null,
) {
  library = videos;
  app.context = { ...contextOf(videos), ...context };
  app.runId = run?.id ?? null;
  const hook = renderHook(() => useCheck({ archive, run, isAboutRun, isAsking: true }));
  await waitFor(() => expect(hook.result.current.isLoaded).toBe(true));
  const act1 = async (work: (check: ReturnType<typeof useCheck>) => void, wait = 1000) => {
    clock += wait;
    await act(async () => work(hook.result.current));
  };
  return { check: () => hook.result.current, tap: act1, close: hook.unmount };
}
const onClimb = (id: string, minutes: number) => film(id, minutes, { project: climb('one') });

it('writes the answer, tells the run, and goes on to the next video', async () => {
  const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], {}, runOf(['a', 'b']));
  expect(check()).toMatchObject({ cardCount: 2, needLook: 2, position: { index: 1, total: 2 } });
  const [first] = check().card!.videoIds;
  await tap((now) => now.answer('send'));
  expect(updateReview).toHaveBeenCalledWith([first], { project: climb('one'), outcome: 'send' });
  // First the video and then the pass: the run looks at both.
  expect(app.order).toEqual(['write', 'pass']);
  // The run files it, not this screen.
  expect(finishReview).not.toHaveBeenCalled();
  expect(check()).toMatchObject({ cardCount: 1, position: { index: 2, total: 2 }, settled: [first] });
});

it('asks about everything that waits when the run of the import is not known any more', async () => {
  const { check } = await open([onClimb('a', 0), onClimb('b', 5)], {}, null, true);
  expect(check()).toMatchObject({ cardCount: 2, leftToCheck: 2 });
});

it('takes the second tap of a double tap for the same answer', async () => {
  const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5)], {}, runOf(['a', 'b']));
  await tap((now) => now.answer('send'));
  await tap((now) => now.answer('send'), 100);
  await tap((now) => now.skip(), 100);
  expect(updateReview).toHaveBeenCalledTimes(1);
  expect(check().cardCount).toBe(1);
});

it('saves what no run files, and nothing else with it', async () => {
  const { tap } = await open([onClimb('old', 0)], {});
  await tap((now) => now.answer('try'));
  expect(finishReview).toHaveBeenCalledWith(['old'], expect.anything());
  finishReview.mockClear();
  const stopped = await open([onClimb('a', 0)], {}, runOf(['a'], 'stopped'));
  await stopped.tap((now) => now.answer('try'));
  expect(finishReview).toHaveBeenCalledWith(['a'], expect.anything());
});

it('brings the question back when the answer could not be written', async () => {
  updateReview.mockRejectedValue(new Error('full'));
  const { check, tap } = await open([onClimb('a', 0)], {}, runOf(['a']));
  await tap((now) => now.answer('send'));
  await waitFor(() => expect(check()).toMatchObject({ error: 'attempts.changeFailed', cardCount: 1 }));
  expect(app.setPass).not.toHaveBeenCalled();
  expect(check().position).toEqual({ index: 1, total: 1 });
});

it('skips without a write, and asks again when they come back', async () => {
  const { check, tap } = await open([onClimb('a', 0)], {}, runOf(['a']));
  await tap((now) => now.skip());
  expect(updateReview).not.toHaveBeenCalled();
  expect(check()).toMatchObject({ cardCount: 0, leftToCheck: 1, settled: [] });
  expect(app.setPass).toHaveBeenLastCalledWith(expect.objectContaining({ skipped: new Set(['a']) }));
  await tap((now) => {
    expect(now.again()).toEqual(new Set(['a']));
  });
  expect(check()).toMatchObject({ cardCount: 1, position: { index: 1, total: 1 } });
  expect(app.setPass).toHaveBeenLastCalledWith(expect.objectContaining({ skipped: new Set() }));
});

it('opens the climb picker for another climb, and writes nothing until one is picked', async () => {
  const { check, tap } = await open([film('a', 0)], {}, runOf(['a']));
  const other = check().card as unknown as { answers: { id: string; climb?: unknown }[] };
  await tap((now) => now.answer(other.answers.find((answer) => !answer.climb)!.id));
  expect(check().detour).toMatchObject({ is: 'climbs', card: { videoIds: ['a'] } });
  expect(updateReview).not.toHaveBeenCalled();
  await tap((now) => now.pickClimb(climb('two')));
  expect(updateReview).toHaveBeenCalledWith(['a'], { project: climb('two') });
  expect(check().detour).toBeNull();
  // Next is whether they sent it.
  expect(check().card).toMatchObject({ type: 'send-or-attempt' });
});

it('can choose a climb for the video in view and still answer the rest together', async () => {
  const videos = [film('a', 0), film('b', 2), film('c', 4)];
  const { check, tap } = await open(videos, contextOf(videos, { ticks: [log('late', 60)] }), runOf(['a', 'b', 'c']));
  expect(check().card).toMatchObject({ type: 'which-climb', videoIds: ['a', 'b', 'c'] });
  await tap((now) => now.chooseForVideo('c'));
  expect(check().detour).toMatchObject({ is: 'climbs', card: { videoIds: ['c'] } });
  expect(updateReview).not.toHaveBeenCalled();
  await tap((now) => now.pickClimb(climb('one')));
  expect(updateReview).toHaveBeenCalledExactlyOnceWith(['c'], { project: climb('one') });
  expect(check().settled).toEqual(['c']);
  expect(check().card).toMatchObject({ type: 'which-climb', videoIds: ['a', 'b'] });
  await tap((now) => now.answer('other'));
  await tap((now) => now.pickClimb(climb('two')));
  expect(library.map(({ project }) => project?.climbUuid)).toEqual(['two', 'two', 'one']);
});

it('cancels or undoes the choice for one video without changing the others', async () => {
  const videos = [film('a', 0), film('b', 2)];
  const { check, tap } = await open(videos, {}, runOf(['a', 'b']));
  const group = { type: 'which-climb', videoIds: ['a', 'b'] };
  await tap((now) => now.chooseForVideo('outside'));
  expect(check().detour).toBeNull();
  await tap((now) => now.chooseForVideo('b'));
  await tap((now) => now.leaveDetour());
  expect(check().card).toMatchObject(group);
  expect(check().initialVideoId).toBe('b');
  expect(updateReview).not.toHaveBeenCalled();
  await tap((now) => now.chooseForVideo('a'));
  await tap((now) => now.pickClimb(climb('one')));
  expect(check().settled).toEqual(['a']);
  await tap((now) => {
    expect(now.last?.undo()).toBe(true);
  });
  expect(app.takeBack).toHaveBeenCalledWith(archive, [videos[0]], expect.anything());
  expect(check().card).toMatchObject(group);
  expect(check().settled).toEqual([]);
});

it('asks only about the videos of the run, and offers to save what their logbook settles', async () => {
  const videos = [onClimb('mine', 0), film('old', 60)];
  const settled = contextOf(videos, { ticks: [log('one', 62)] });
  const run = await open(videos, settled, runOf(['mine']));
  expect(run.check().card?.videoIds).toEqual(['mine']);
  const all = await open(videos, settled);
  expect(all.check().readyCount).toBe(1);
  await all.tap((now) => now.saveReady());
  expect(finishReview).toHaveBeenCalledWith(['old'], expect.anything());
  expect(updateReview).not.toHaveBeenCalled();
});

it('takes a video whose file is gone off the list only when they say so', async () => {
  const { check, tap } = await open([film('gone', 0, { missing: true })], {});
  expect(check().card).toMatchObject({ type: 'gone' });
  await tap((now) => now.answer('send'));
  expect(discardReview).not.toHaveBeenCalled();
  await tap((now) => now.remove('gone'));
  expect(discardReview).toHaveBeenCalledWith('gone');
  expect(check().cardCount).toBe(0);
});

/** Writes that end when the test says so. */
function slowly() {
  const ends: { ok: () => void; fail: () => void }[] = [];
  const write = updateReview.getMockImplementation()!;
  updateReview.mockImplementation(async (ids: string[], patch: Partial<ReviewClip>) => {
    await new Promise<void>((ok, reject) => ends.push({ ok, fail: () => reject(new Error('full')) }));
    await write(ids, patch);
  });
  return { ends, end: (at: number, how: 'ok' | 'fail') => act(async () => ends[at][how]()) };
}

it('has the answers of before when it is opened again', async () => {
  const videos = [onClimb('a', 0), onClimb('b', 5), onClimb('c', 10)];
  const run = runOf(['a', 'b', 'c']);
  app.pass = { ...newPass, leftOut: new Set(['a']) };
  const first = await open(videos, {}, run);
  expect(first.check().cardCount).toBe(2);
  const [skipped] = first.check().card!.videoIds;
  await first.tap((now) => now.skip());
  first.close();
  const again = await open(videos, {}, run);
  expect(again.check().cardCount).toBe(1);
  expect(again.check().card!.videoIds).not.toContain(skipped);
  await again.tap((now) => now.skip());
  // The next answer keeps those of before.
  expect(app.pass).toMatchObject({ leftOut: new Set(['a']), skipped: new Set(['b', 'c']) });
});

it('takes back only the answer that failed, whatever was answered after it', async () => {
  const { ends, end } = slowly();
  const { check, tap } = await open([onClimb('a', 0), onClimb('b', 5), onClimb('c', 10)], {}, runOf(['a', 'b', 'c']));
  const [failing] = check().card!.videoIds;
  await tap((now) => now.answer('send'));
  const [landing] = check().card!.videoIds;
  await tap((now) => now.answer('try'));
  const [skipped] = check().card!.videoIds;
  await tap((now) => now.skip());
  expect(check()).toMatchObject({ cardCount: 0, position: { index: 4 } });
  // One at a time, and nothing is told before it landed.
  expect(ends).toHaveLength(1);
  expect(app.setPass).not.toHaveBeenCalled();
  await end(0, 'fail');
  expect(ends).toHaveLength(2);
  expect(app.setPass).not.toHaveBeenCalled();
  await end(1, 'ok');
  await waitFor(() => expect(check().card?.videoIds).toEqual([failing]));
  expect(check()).toMatchObject({ cardCount: 1, error: 'attempts.changeFailed', settled: [landing] });
  expect(check().position).toEqual({ index: 3, total: 3 });
  expect(app.pass?.skipped).toEqual(new Set([skipped]));
  const cards = [...app.pass!.answeredCards.values()].flatMap((ids) => [...ids]);
  expect(cards).not.toContain(failing);
});

it('asks both again when the climb could not be written, also when they went on to the next question', async () => {
  const { ends, end } = slowly();
  const { check, tap } = await open([film('a', 0)], {}, runOf(['a']));
  const other = check().card as unknown as { id: string; answers: { id: string; climb?: unknown }[] };
  await tap((now) => now.answer(other.answers.find((answer) => !answer.climb)!.id));
  await tap((now) => now.pickClimb(climb('two')));
  await tap((now) => now.answer('send'));
  expect(check()).toMatchObject({ cardCount: 0, position: { index: 3 } });
  await end(0, 'fail');
  // The second one would have written the climb too.
  expect(ends).toHaveLength(1);
  await waitFor(() => expect(check().card?.id).toBe(other.id));
  expect(check()).toMatchObject({ cardCount: 1, error: 'attempts.changeFailed', settled: [] });
  expect(check().position).toEqual({ index: 1, total: 1 });
  expect(app.setPass).not.toHaveBeenCalled();
});

it('has the first question back at once, before the library is read again', async () => {
  const { end } = slowly();
  const { check, tap } = await open([film('a', 0)], {}, runOf(['a']));
  const other = check().card as unknown as { id: string; answers: { id: string; climb?: unknown }[] };
  await tap((now) => now.answer(other.answers.find((answer) => !answer.climb)!.id));
  await tap((now) => now.pickClimb(climb('two')));
  expect(check().card?.type).toBe('send-or-attempt');
  vi.spyOn(archive, 'reviewClips').mockReturnValue(new Promise(() => {}));
  await end(0, 'fail');
  expect(check()).toMatchObject({ card: { id: other.id }, position: { index: 1, total: 1 } });
});

it('saves no video whose answer failed', async () => {
  updateReview.mockRejectedValue(new Error('full'));
  const { check, tap } = await open([onClimb('old', 0)], {});
  await tap((now) => now.answer('try'));
  await waitFor(() => expect(check().error).toBe('attempts.changeFailed'));
  expect(finishReview).not.toHaveBeenCalled();
});

it('tells the run of a video without a file that was skipped', async () => {
  const { check, tap } = await open([film('gone', 0, { missing: true })], {}, runOf(['gone']));
  await tap((now) => now.skip());
  expect(app.pass?.skipped).toEqual(new Set(['gone']));
  expect(check().cardCount).toBe(0);
});

it('gives the climb to the video that it was opened for, not to the one that is in front by now', async () => {
  const run = runOf(['a', 'b']);
  const { check, tap } = await open([film('a', 0), film('b', 300)], {}, run);
  const [first] = check().card!.videoIds;
  const other = check().card as unknown as { answers: { id: string; climb?: unknown }[] };
  await tap((now) => now.answer(other.answers.find((answer) => !answer.climb)!.id));
  // The run knows its climb meanwhile, so the next question is about the other video.
  library = library.map((clip) => (clip.id === first ? { ...clip, project: climb('one'), outcome: 'send' } : clip));
  app.revision += 1;
  await tap((now) => now.partAdded('draws-again'));
  await waitFor(() => expect(check().card?.videoIds).not.toContain(first));
  await tap((now) => now.pickClimb(climb('two')));
  expect(updateReview).toHaveBeenCalledTimes(1);
  expect(updateReview).toHaveBeenCalledWith([first], { project: climb('two') });
});
