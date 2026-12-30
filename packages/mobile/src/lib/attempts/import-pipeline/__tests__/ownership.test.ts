import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { aPhone, copies, filmed, linking, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { startImport, stopImport } from '../../import-job';
import { importJob, type Intake } from '../../import-job-state';
import { pushBridge } from '../bridge';

const report = vi.hoisted(() => vi.fn());
vi.mock('../../../error-reporting', () => ({ reportHandledError: report }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  report.mockReset();
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
/** The way the review does it. */
const review = ({ archive }: World, intake: Intake) =>
  startImport(archive, async (_, onPicked) => {
    onPicked(intake.items.length);
    return intake;
  });

/** Two copies, of which the first landed and the second can be tried again. */
async function endedShort() {
  const world = await aPhone();
  const own = copies(2);
  await world.pipeline.start(picks(own.intake));
  await own.land(0);
  await own.fail(1, 'offline');
  expect(world.run()).toMatchObject({ phase: 'needs-look', videos: [{ state: 'landed' }, { state: 'failed' }] });
  return { world, own };
}

describe('an import of the review', () => {
  it('never changes a run that ended before it', async () => {
    const { world } = await endedShort();
    // A video of the review can be about the same log, so what the matcher says is looked up again. Nothing else is.
    const state = () => {
      const run = world.run();
      const { sure, needLook } = run?.match ?? {};
      return [{ ...run, match: { sure, needLook } }, world.storedRuns(), world.storedVideos()];
    };
    const before = state();
    const others = copies(2);
    expect(await review(world, others.intake)).toBe('started');
    await settle();
    await others.fail(0, 'unreadable');
    await others.land(1, { filmedMs: filmed + 5 * minute });
    expect(state()).toEqual(before);
  });

  it('is never tried again or stopped by a run', async () => {
    const { world } = await endedShort();
    const others = copies(1);
    await review(world, others.intake);
    await others.fail(0, 'offline');
    const job = importJob();
    expect(await world.pipeline.resume()).toBe('nothing');
    world.pipeline.stop();
    await settle();
    expect(importJob()).toBe(job);
  });

  it('leaves the run its Try again when they back out of the picker', async () => {
    const { world, own } = await endedShort();
    expect(await startImport(world.archive, async () => null)).toBe('dismissed');
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    await own.land(1);
    expect(world.states()).toEqual(['landed', 'landed']);
  });

  it('waits its turn while a run is at work, also when that copies nothing', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const open = vi.fn(async () => copies(1).intake);
    await world.pipeline.start(linking(['one'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    expect([world.run()?.phase, importJob()]).toEqual(['fetching-cloud', null]);
    expect(await startImport(world.archive, open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    world.bring([...world.app.onlyInCloud][0]);
    await settle();
    expect(world.run()?.phase).toBe('ready');
    expect(await startImport(world.archive, open)).toBe('started');
  });

  it('can start while a run waits, also after a restart, and changes nothing about it', async () => {
    const world = await aPhone();
    const items = Array.from({ length: 51 }, (_, place) => ({ assetId: `asset-${place}` }));
    await world.pipeline.start(picks(copies(51, { items }).intake));
    await settle();
    expect(world.run()?.phase).toBe('waiting');
    for (const when of ['before', 'after']) {
      if (when === 'after') {
        world.restart({ reopen: async () => copies(51).intake });
        await world.pipeline.resume();
        await settle();
      }
      const before = [world.run(), world.storedRuns(), world.storedVideos()];
      expect(before[0]).toMatchObject({ phase: 'waiting', questions: [{ about: 'copies', count: 51 }] });
      const others = copies(2);
      expect(await review(world, others.intake)).toBe('started');
      await others.land(0, { filmedMs: filmed + (when === 'after' ? 9 : 5) * minute });
      await others.fail(1, 'offline');
      expect([world.run(), world.storedRuns(), world.storedVideos()]).toEqual(before);
      stopImport();
    }
  });

  it('is waited for when a run gets its yes meanwhile, and nothing else comes in between', async () => {
    const world = await aPhone();
    const own = copies(51);
    await world.pipeline.start(picks(own.intake));
    await settle();
    const others = copies(1);
    await review(world, others.intake);
    const answering = world.pipeline.answer({ about: 'copies', answer: 'copy' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'copying', questions: [] });
    await others.land(0, { filmedMs: filmed + 90 * minute });
    await answering;
    expect(await startImport(world.archive, async () => copies(1).intake)).toBe(false);
    await own.land(0);
    expect(world.states()?.slice(0, 2)).toEqual(['landed', 'unlanded']);
    expect(own.intake.release).not.toHaveBeenCalled();
  });

  it.each(['the run is stopped', 'the library is gone'])('gives the pick back when %s before its turn', async (why) => {
    const world = await aPhone();
    const own = copies(51);
    await world.pipeline.start(picks(own.intake));
    await settle();
    const others = copies(1);
    await review(world, others.intake);
    const answering = world.pipeline.answer({ about: 'copies', answer: 'copy' });
    await settle();
    if (why === 'the run is stopped') {
      world.pipeline.stop();
      expect(world.run()?.phase).toBe('stopped');
      expect(importJob()?.phase).toBe('importing');
    } else {
      vi.spyOn(world.archive, 'current').mockReturnValue(false);
      stopImport();
    }
    await answering;
    expect(own.intake.release).toHaveBeenCalledOnce();
  });

  it('can start as soon as a run is stopped, also while the phone still closes its picker', async () => {
    const { world } = await endedShort();
    const before = world.run();
    let close = () => {};
    const starting = world.pipeline.start(
      () =>
        new Promise((resolve) => {
          close = () => resolve(null);
        }),
    );
    await settle();
    expect(await startImport(world.archive, async () => null)).toBe(false);
    const heard = vi.fn();
    world.pipeline.subscribe(heard);
    world.pipeline.stop();
    expect(heard).toHaveBeenCalled();
    expect(world.run()).toEqual(before);
    const others = copies(1);
    expect(await review(world, others.intake)).toBe('started');
    close();
    expect(await starting).toBe('dismissed');
    expect(world.run()).toEqual(before);
    expect(importJob()?.phase).toBe('importing');
  });

  it('keeps a run from starting until it is through', async () => {
    const world = await aPhone();
    const others = copies(1);
    await review(world, others.intake);
    const open = vi.fn(picks(copies(1).intake));
    expect(await world.pipeline.start(open)).toBe('busy');
    expect(open).not.toHaveBeenCalled();
    await others.land(0);
    expect(await world.pipeline.start(open)).toBe('started');
  });
});

describe('a listener that throws', () => {
  it('changes nothing about the run, and is reported', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const failure = new Error('A screen');
    const heard = vi.fn();
    world.pipeline.subscribe(() => {
      throw failure;
    });
    world.pipeline.subscribe(heard);
    const { intake, land } = copies(1);
    expect(await world.pipeline.start(picks(intake))).toBe('started');
    await land(0);
    expect(world.run()).toMatchObject({ phase: 'ready', videos: [{ state: 'landed', problem: null }] });
    expect(heard).toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(failure, { tags: { source: 'video-import-listener' } });
    expect(await world.pipeline.start(async () => null)).toBe('dismissed');
  });

  it('does not turn a copy that landed into one that could not be read', async () => {
    const world = await aPhone();
    const { intake, land } = copies(1);
    const failure = new Error('Whoever follows it');
    await startImport(world.archive, async () => intake, undefined, {
      onSettled: () => {
        throw failure;
      },
    });
    await land(0);
    expect(importJob()).toBeNull();
    expect(await world.archive.reviewClips()).toHaveLength(1);
    expect(report).toHaveBeenCalledWith(failure, expect.anything());
  });
});
