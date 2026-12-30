import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { aPhone, copies, filmed, linking, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { stopImport } from '../../import-job';
import type { IntakeProgress } from '../../import-job-state';
import { sessionItCameFrom } from '../../review-session';
import type { PipelineOpening } from '../state';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

describe('one import', () => {
  it('goes through its phases in order, and writes them down once something was picked', async () => {
    const world = await aPhone();
    const phases: string[] = [];
    world.pipeline.subscribe(() => {
      const phase = world.run()?.phase;
      if (phase && phases.at(-1) !== phase) {
        phases.push(phase);
      }
    });
    const { intake, land } = copies(1);
    let close = () => {};
    const inPicker = new Promise<void>((resolve) => {
      close = resolve;
    });
    const link = linking(['one'], { rest: intake, onLinked: ([id]) => world.app.onlyInCloud.add(id) });
    const starting = world.pipeline.start(async (opening) => {
      await inPicker;
      return link(opening);
    });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'picking', picked: 0 });
    expect(world.storedRuns()).toEqual([]);
    close();
    expect(await starting).toBe('started');
    await settle();
    expect(world.run()).toMatchObject({
      phase: 'copying',
      picked: 2,
      progress: { linking: { done: 1, total: 2 }, copying: { done: 0, total: 1 } },
    });
    expect(world.storedRuns()).toMatchObject([{ phase: 'copying', picked: 2 }]);
    await land(0);
    expect(world.run()).toMatchObject({ phase: 'fetching-cloud', progress: { copying: { done: 1, total: 1 } } });
    world.bring([...world.app.onlyInCloud][0]);
    await settle();
    expect(phases).toEqual(['picking', 'linking', 'copying', 'fetching-cloud', 'matching', 'needs-look']);
    expect(world.run()?.progress).toMatchObject({
      'fetching-cloud': { done: 1, total: 1 },
      matching: { done: 2, total: 2 },
    });
    expect(world.storedRuns()).toMatchObject([{ phase: 'needs-look' }]);
  });

  it('is ready when the logbook answers for all of them, and files them', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one', 'two']));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', questions: [], match: { isLogbookKnown: true } });
    expect(world.run()?.match?.sure.size).toBe(2);
    expect(await world.archive.reviewClips()).toEqual([]);
    expect(world.saved()).toMatchObject([
      { climbUuid: 'tall', outcome: 'try' },
      { climbUuid: 'tall', outcome: 'try' },
    ]);
  });

  it('is not sure of a send when another take started before the same log', async () => {
    const world = await aPhone();
    world.app.ticks = [tick({ status: 'send' })];
    await world.pipeline.start(linking(['one', 'two']));
    await settle();
    expect(world.run()?.phase).toBe('needs-look');
    expect(world.run()?.match?.needLook.size).toBe(2);
  });

  it('goes on when a video fails, and takes it in when it is tried again', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const { intake, land, fail } = copies(3);
    await world.pipeline.start(picks(intake));
    await land(0);
    await land(1, 'empty');
    await fail(2, 'offline');
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      videos: [{ state: 'landed' }, { state: 'failed', problem: 'damaged' }, { state: 'failed', problem: 'offline' }],
    });
    expect(world.run()?.match?.sure.size).toBe(1);
    expect(world.storedVideos()).toMatchObject([
      { state: 'landed', problem: null },
      { state: 'failed', problem: 'damaged' },
      { state: 'failed', problem: 'offline' },
    ]);
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    expect(world.run()?.phase).toBe('copying');
    await land(2);
    expect(world.run()?.match?.sure.size).toBe(2);
    expect(world.storedVideos().map(({ state }) => state)).toEqual(['landed', 'failed', 'landed']);
  });

  it('fails when nothing came in', async () => {
    const world = await aPhone();
    const { intake, fail } = copies(1);
    await world.pipeline.start(picks(intake));
    await fail(0, 'lost');
    expect(world.run()).toMatchObject({ phase: 'failed', videos: [{ state: 'lost' }] });
  });

  it('writes and tells when a video settles, not while it is on its way', async () => {
    const world = await aPhone();
    let move: (progress: IntakeProgress) => void = () => {};
    const onProgress = (listener: typeof move) => {
      move = listener;
      return () => {};
    };
    const { intake, land } = copies(1, { onProgress });
    await world.pipeline.start(picks(intake));
    await settle();
    const write = vi.spyOn(world.catalog.db, 'runAsync');
    const heard = vi.fn();
    world.pipeline.subscribe(heard);
    [0.1, 0.2, 0.3].forEach((fraction) => move({ index: 0, fraction, bytes: null }));
    await settle();
    expect([write.mock.calls, heard.mock.calls]).toEqual([[], []]);
    await land(0);
    expect(write.mock.calls.filter(([sql]) => sql.startsWith('UPDATE import_run_videos'))).toHaveLength(1);
  });

  it('runs one at a time, and only a new pick takes the place of the last', async () => {
    const world = await aPhone();
    const first = copies(1);
    await world.pipeline.start(picks(first.intake));
    expect(await world.pipeline.start(picks(copies(1).intake))).toBe('busy');
    await first.land(0);
    const before = world.run();
    expect(before?.phase).toBe('needs-look');
    expect(await world.pipeline.start(async () => null)).toBe('dismissed');
    expect(world.run()).toBe(before);
    expect(world.storedRuns()).toMatchObject([{ id: before?.id }]);
    await world.pipeline.start(picks(copies(2).intake));
    await settle();
    expect(world.run()?.id).not.toBe(before?.id);
    expect(world.storedRuns()).toMatchObject([{ id: world.run()?.id, picked: 2 }]);
    expect(world.storedVideos()).toHaveLength(2);
  });

  it('passes on that no picker opened, and leaves nothing behind', async () => {
    const world = await aPhone();
    await expect(world.pipeline.start(() => Promise.reject(new Error('busy')))).rejects.toThrow('busy');
    expect([world.run(), world.storedRuns()]).toEqual([null, []]);
  });
});

describe('stopping', () => {
  it('keeps what is in when it is stopped in the middle of the copies', async () => {
    const world = await aPhone();
    const { intake, land } = copies(3);
    await world.pipeline.start(picks(intake));
    await land(0);
    world.pipeline.stop();
    await land(1);
    expect(world.run()).toMatchObject({ phase: 'stopped', match: null });
    expect(await world.archive.reviewClips()).toHaveLength(1);
    expect(intake.release).toHaveBeenCalledOnce();
    expect(world.storedRuns()).toMatchObject([{ phase: 'stopped' }]);
    world.restart();
    expect(await world.pipeline.resume()).toBe('nothing');
  });

  it('keeps links that were made before the stop came', async () => {
    const world = await aPhone();
    const link = linking(['one']);
    await world.pipeline.start(async (opening: PipelineOpening) => {
      const intake = await link(opening);
      world.pipeline.stop();
      return intake;
    });
    await settle();
    expect(world.run()?.phase).toBe('stopped');
    expect(world.storedVideos()).toMatchObject([{ state: 'landed' }]);
  });

  it('writes nothing for a pick that comes after the stop', async () => {
    const world = await aPhone();
    const outcome = await world.pipeline.start(async (opening) => {
      world.pipeline.stop();
      return picks(copies(2).intake)(opening);
    });
    await settle();
    expect(outcome).toBe('dismissed');
    expect([world.run(), world.storedRuns()]).toEqual([null, []]);
  });
});

describe('a climb that is known before', () => {
  const climb = {
    boardName: 'kilter',
    climbUuid: 'mine',
    climbName: 'My project',
    layoutId: 8,
    angle: 35,
    isMirror: false,
    sessionId: null,
    tickUuid: null,
  };
  const preset = { climb, outcome: 'try' } as const;

  it('skips the match and files them on it', async () => {
    const world = await aPhone();
    await world.pipeline.start(linking(['one', 'two']), { preset });
    await settle();
    expect(world.run()?.phase).toBe('ready');
    expect(world.readTicks).not.toHaveBeenCalled();
    const onClimb = { climbUuid: 'mine', angle: 35, outcome: 'try', filedBy: { climb: 'user', label: 'user' } };
    expect(world.saved()).toMatchObject([onClimb, onClimb]);
    expect(world.storedVideos()).toMatchObject([{ provenance: 'user' }, { provenance: 'user' }]);
  });

  it('writes no result when the climber gave none, so each video still asks', async () => {
    const world = await aPhone();
    await world.pipeline.start(linking(['one', 'two']), { preset: { climb } });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'needs-look', questions: [] });
    expect(world.run()?.match?.sure.size).toBe(0);
    expect(world.run()?.match?.needLook.size).toBe(2);
    const onClimb = { project: climb, outcome: null };
    expect(await world.archive.reviewClips()).toMatchObject([onClimb, onClimb]);
    expect(world.storedVideos()).toMatchObject([{ provenance: 'user' }, { provenance: 'user' }]);
  });

  it('puts one that still waits in review on the climb, and leaves one that has another', async () => {
    const world = await aPhone();
    await world.pipeline.start(linking(['one', 'two']));
    await settle();
    const [first, second] = (await world.archive.reviewClips()).map(({ id }) => id);
    const other = { ...climb, climbUuid: 'other', climbName: 'Next door' };
    await world.archive.updateReview([second], { project: other });
    const again = { ...copies(0).intake, linked: { landed: [], repeats: [first, second] } };
    await world.pipeline.start(picks(again), { preset: { climb } });
    await settle();
    expect(await world.archive.reviewClips()).toMatchObject([
      { id: first, project: climb, outcome: null },
      { id: second, project: other, outcome: null },
    ]);
    // Only the first was picked for this climb and waits for a result. It is filed once it has one.
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { needsLook: 1 } });
    await world.archive.updateReview([first], { outcome: 'send' });
    await settle();
    expect(world.saved()).toMatchObject([{ id: first, climbUuid: 'mine', outcome: 'send' }]);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { needsLook: 0 } });
  });

  it('is not for videos that were chosen before the app was ended', async () => {
    const world = await aPhone();
    const { intake, land } = copies(1, { isRecovered: true });
    const session = { id: 'later', startedAt: null, endedAt: null };
    await world.pipeline.start(picks(intake), { preset, session });
    await land(0);
    expect(world.run()).toMatchObject({ phase: 'needs-look', preset: null, sessionId: null });
    expect(world.storedRuns()).toMatchObject([{ preset: null, sessionId: null }]);
    const [{ id, project }] = await world.archive.reviewClips();
    expect([project, sessionItCameFrom(id)]).toEqual([null, null]);
  });
});

it('runs nothing and writes nothing with the flag off', async () => {
  const world = await aPhone({ isOn: () => false });
  const open = vi.fn(picks(copies(1).intake));
  expect([await world.pipeline.start(open), await world.pipeline.resume()]).toEqual(['off', 'off']);
  expect(open).not.toHaveBeenCalled();
  expect([world.run(), world.storedRuns(), world.storedVideos()]).toEqual([null, [], []]);
});
