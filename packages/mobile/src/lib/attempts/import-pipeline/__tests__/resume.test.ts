import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { here, library } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import { stopImport } from '../../import-job';
import { releaseJobsWith, reopenAssetsWith } from '../../picked-copies';
import { sessionItCameFrom } from '../../review-session';
import { dropRuns, RunJournal } from '../journal';
import type { PipelinePorts } from '../ports';
import { resumableMs } from '../resume-plan';
import {
  aPhone,
  copies,
  filmed,
  linking,
  lookAtFile,
  minute,
  picks,
  reopening as reopenedBy,
  settle,
  tick,
} from './pipeline-phone';

vi.mock('../../discard-cached-video', () => ({ discardCachedVideo: () => {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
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

/** The phone after a restart, over the app's own code. It can still give out `here`. */
function reopening(here: readonly string[]) {
  const phone = reopenedBy(here);
  return { ...phone, reopen: reopenAssetsWith(phone.native), releaseJobs: releaseJobsWith(phone.native) };
}

const without = [{}, {}, {}];
const withAssets = without.map((_, index) => ({ assetId: `asset-${index}` }));

/** The app ended with one of three copies in, and started again. */
async function endedInCopies(items: { assetId?: string }[], patch: Partial<PipelinePorts> = {}) {
  const world = await aPhone();
  world.app.ticks = [tick()];
  const { intake, land } = copies(3, { items });
  await world.pipeline.start(picks(intake), { session: { id: 'evening', startedAt: 1, endedAt: 2 } });
  await land(0);
  world.restart(patch);
  stopImport();
  await settle();
  return world;
}

describe('after a restart', () => {
  it('has the run in its journal', async () => {
    const world = await endedInCopies(withAssets);
    expect(world.run()).toBeNull();
    expect(await new RunJournal(world.archive).read()).toMatchObject({
      phase: 'copying',
      picked: 3,
      sessionId: 'evening',
      videos: [
        { state: 'landed', assetId: 'asset-0' },
        { state: 'unlanded', assetId: 'asset-1' },
        { state: 'unlanded', assetId: 'asset-2' },
      ],
    });
  });

  it.each(['all', 'limited'] as const)(
    'copies the rest again by the ids of the phone, with access: %s',
    async (access) => {
      const again = reopening(['asset-1', 'asset-2']);
      const world = await endedInCopies(withAssets, { reopen: again.reopen, access: async () => access });
      expect(await world.pipeline.resume()).toBe('resumed');
      await settle();
      expect(again.native.reopen).toHaveBeenCalledExactlyOnceWith(['asset-1', 'asset-2']);
      expect(world.run()?.phase).toBe('copying');
      await again.land(0, { filmedMs: filmed + 1000 });
      await again.land(1, { filmedMs: filmed + 2000 });
      expect(world.run()?.phase).toBe('ready');
      expect(world.storedVideos().map(({ state }) => state)).toEqual(['landed', 'landed', 'landed']);
      const sessions = world.run()?.videos.map(({ clipId }) => sessionItCameFrom(clipId ?? ''));
      expect(sessions).toEqual(['evening', 'evening', 'evening']);
    },
  );

  it.each<[string, Partial<PipelinePorts>]>([
    ['this app has no way to', { reopen: null }],
    [
      'Photos access was turned off',
      { reopen: reopening(['asset-1', 'asset-2']).reopen, access: async () => 'denied' },
    ],
    ['the phone does not have them', { reopen: reopening([]).reopen }],
    ['the phone fails', { reopen: () => Promise.reject(new Error('no')) }],
  ])('says to pick copies again when %s', async (_, patch) => {
    const world = await endedInCopies(withAssets, patch);
    await world.pipeline.resume();
    await settle();
    expect(world.states()).toEqual(['landed', 'lost', 'lost']);
    expect(world.storedVideos().map(({ state }) => state)).toEqual(['landed', 'lost', 'lost']);
    // What did come in is matched all the same.
    expect(world.run()?.phase).toBe('needs-look');
    expect(world.run()?.match?.sure.size).toBe(1);
  });

  it('copies what is still there in its own place, and says to pick the others again', async () => {
    // Access went from everything to some of them, and the first of the two is not in the selection.
    const again = reopening(['asset-2']);
    const world = await endedInCopies(withAssets, { reopen: again.reopen, access: async () => 'limited' });
    await world.pipeline.resume();
    await settle();
    expect(again.native.load.mock.calls).toEqual([['again', 1]]);
    await again.land(1, { filmedMs: filmed + 2000 });
    expect(world.states()).toEqual(['landed', 'lost', 'landed']);
    expect(world.storedVideos().map(({ asset, state }) => [asset, state])).toEqual([
      ['asset-0', 'landed'],
      ['asset-1', 'lost'],
      ['asset-2', 'landed'],
    ]);
    expect(world.run()?.phase).toBe('needs-look');
  });

  it('keeps the ids when it ends again in the middle, and does not ask for lost ones twice', async () => {
    const first = reopening(['asset-1']);
    const world = await endedInCopies(withAssets, { reopen: first.reopen });
    await world.pipeline.resume();
    await settle();
    // An iCloud video that has no network yet can come later.
    await first.fail(0, 'offline');
    expect(world.states()).toEqual(['landed', 'failed', 'lost']);
    const second = reopening(['asset-1', 'asset-2']);
    world.restart({ reopen: second.reopen });
    stopImport();
    await world.pipeline.resume();
    await settle();
    expect(second.native.reopen).toHaveBeenCalledExactlyOnceWith(['asset-1']);
    await second.land(0, { filmedMs: filmed + 1000 });
    expect(world.states()).toEqual(['landed', 'landed', 'lost']);
  });

  it('deletes what the last app left of its copies before it copies again, and nothing else', async () => {
    const calls: string[] = [];
    const again = reopening(['asset-1', 'asset-2']);
    again.native.release.mockImplementation(async (job) => void calls.push(`release ${job}`));
    const world = await aPhone();
    const items = withAssets;
    await world.pipeline.start(picks(copies(3, { items, job: 'first' }).intake));
    await settle();
    // Not of this run.
    world.db.prepare("INSERT INTO import_run_jobs(run,job) VALUES ('another','theirs')").run();
    const restart = async () => {
      world.restart({
        reopen: async (archive, ids) => {
          calls.push('reopen');
          return (await again.reopen?.(archive, ids)) ?? null;
        },
        releaseJobs: again.releaseJobs,
      });
      stopImport();
      calls.length = 0;
      await world.pipeline.resume();
      await settle();
    };
    await restart();
    expect(calls).toEqual(['release first', 'reopen']);
    const jobs = () => world.db.prepare('SELECT job FROM import_run_jobs ORDER BY job').all();
    expect(jobs()).toEqual([{ job: 'again' }, { job: 'theirs' }]);
    // Its own copies are in a job that the next start has to know.
    await restart();
    expect(calls).toEqual(['release again', 'reopen']);
  });

  it('matches a video that gets access while the others are copied again', async () => {
    const video = linked('given', {}, filmed + 2000);
    const again = reopening(['asset-1']);
    const world = await endedInCopies(withAssets, {
      reopen: again.reopen,
      access: async () => 'limited',
      giveAccess: async () => [video],
    });
    world.db.prepare("UPDATE import_run_videos SET state='left-out',cause='access' WHERE place=2").run();
    await world.pipeline.resume();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'copying', questions: [{ about: 'photos-access', count: 1 }] });
    here(video);
    void world.pipeline.answer({ about: 'photos-access', answer: 'give-access' });
    await settle();
    expect(world.run()?.phase).toBe('copying');
    expect(world.states()).toEqual(['landed', 'unlanded', 'landed']);
    await again.land(0, { filmedMs: filmed + 1000 });
    expect(world.run()?.phase).toBe('ready');
    expect(world.run()?.match?.sure.size).toBe(3);
  });

  it('puts a copy that is made again on the climb of its import as it lands', async () => {
    const climb = { boardName: 'kilter', climbUuid: 'mine', climbName: 'Mine', layoutId: 8, angle: 35 };
    const project = { ...climb, isMirror: false, sessionId: null, tickUuid: null };
    const world = await aPhone();
    const { intake, land } = copies(3, { items: withAssets });
    await world.pipeline.start(picks(intake), { preset: { climb: project } });
    await land(0);
    const again = reopening(['asset-1', 'asset-2']);
    world.restart({ reopen: again.reopen });
    stopImport();
    await world.pipeline.resume();
    await settle();
    await again.land(0, { filmedMs: filmed + 1000 });
    // One is still on its way.
    expect(world.run()?.phase).toBe('copying');
    const onClimb = { project, outcome: null };
    expect(await world.archive.reviewClips()).toMatchObject([onClimb, onClimb]);
    await again.land(1, { filmedMs: filmed + 2000 });
    expect(await world.archive.reviewClips()).toMatchObject([onClimb, onClimb, onClimb]);
  });

  it('opens held copies by their ids only after a yes, and leaves out one that is gone', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `asset-${index}`);
    const world = await aPhone();
    await world.pipeline.start(picks(copies(51, { items: ids.map((assetId) => ({ assetId })) }).intake));
    await settle();
    const again = reopening(ids.slice(1));
    world.restart({ reopen: again.reopen, access: async () => 'limited' });
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.questions).toMatchObject([{ about: 'copies', count: 51 }]);
    expect(again.native.reopen).not.toHaveBeenCalled();
    void world.pipeline.answer({ about: 'copies', answer: 'copy' });
    await settle();
    expect(again.native.reopen).toHaveBeenCalledExactlyOnceWith(ids);
    await again.land(1);
    expect(world.states()?.slice(0, 3)).toEqual(['unlanded', 'landed', 'unlanded']);
    for (let place = 2; place < ids.length; place += 1) {
      await again.land(place);
    }
    expect(world.states()).toEqual(['lost', ...ids.slice(1).map(() => 'landed')]);
  });

  it('does not guess about a copy that landed just before the journal could say so', async () => {
    const world = await endedInCopies(without);
    world.db.prepare("UPDATE import_run_videos SET clip=NULL,state='unlanded'").run();
    await world.pipeline.resume();
    await settle();
    // It stays in the review, and nothing says that it came from this run.
    expect(world.states()).toEqual(['lost', 'lost', 'lost']);
    expect(await world.archive.reviewClips()).toHaveLength(1);
  });

  it('says to pick links again that the journal has no word of, and a new pick finds them as repeats', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const link = linking(['one', 'two']);
    // It ends with the links in the library and before the answer of the picker is written.
    void world.pipeline.start(async (opening) => {
      await link(opening);
      return new Promise<null>(() => {});
    });
    await settle();
    expect(world.storedRuns()).toMatchObject([{ phase: 'linking', picked: 2 }]);
    expect(world.storedVideos()).toMatchObject([{ state: 'unlanded' }, { state: 'unlanded' }]);
    world.restart();
    stopImport();
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    expect(world.states()).toEqual(['lost', 'lost']);
    library.picked = [...library.videos.values()].map((video, index) => ({ index, video }));
    expect(await world.archive.links.take('job')).toMatchObject([
      { saved: { isRepeat: true } },
      { saved: { isRepeat: true } },
    ]);
  });

  it('says to pick them again when nothing was linked yet', async () => {
    const world = await aPhone();
    void world.pipeline.start(({ onPicked }) => {
      onPicked(2);
      return new Promise<null>(() => {});
    });
    await settle();
    world.restart();
    stopImport();
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.phase).toBe('failed');
    expect(world.states()).toEqual(['lost', 'lost']);
  });

  it('puts videos from iCloud in the queue again', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one', 'two'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    expect(world.storedRuns()).toMatchObject([{ phase: 'fetching-cloud' }]);
    world.restart();
    await world.pipeline.resume();
    await settle();
    expect(world.run()).toMatchObject({
      phase: 'fetching-cloud',
      progress: { 'fetching-cloud': { done: 0, total: 1 } },
    });
    world.bring([...world.app.onlyInCloud][0]);
    await settle();
    expect(world.run()?.phase).toBe('ready');
  });

  it('matches again, with the logbook of now, until it is ready', async () => {
    const world = await aPhone();
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()?.phase).toBe('needs-look');
    world.restart();
    world.app.ticks = [tick()];
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.phase).toBe('ready');
    world.restart();
    expect(await world.pipeline.resume()).toBe('nothing');
  });

  it('waits until the app is in front', async () => {
    const world = await endedInCopies(without);
    world.app.isInFront = false;
    expect(await world.pipeline.resume()).toBe('later');
    await settle();
    expect(world.run()).toBeNull();
    expect(world.storedRuns()).toMatchObject([{ phase: 'copying' }]);
    world.app.isInFront = true;
    await world.tell('front');
    expect(world.run()?.phase).toBe('needs-look');
  });

  it('leaves one from a week ago, and one that a newer app wrote', async () => {
    const world = await endedInCopies(without);
    world.db.prepare("UPDATE import_runs SET phase='posting'").run();
    expect(await world.pipeline.resume()).toBe('nothing');
    world.db.prepare("UPDATE import_runs SET phase='copying'").run();
    vi.setSystemTime(Date.now() + resumableMs);
    expect(await world.pipeline.resume()).toBe('nothing');
    expect(world.run()).toBeNull();
  });

  it('does nothing with the flag off, and the journal still reads', async () => {
    const world = await endedInCopies(without, { isOn: () => false });
    const before = world.storedVideos();
    expect(await world.pipeline.resume()).toBe('off');
    await settle();
    expect([world.run(), world.storedVideos()]).toEqual([null, before]);
    expect(await new RunJournal(world.archive).read()).toMatchObject({ picked: 3 });
  });
});

describe('another account', () => {
  it('never sees the run, and the journal of the one that left is gone', async () => {
    const world = await aPhone();
    const other = await aPhone();
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake));
    await land(0);
    expect(world.run()?.phase).toBe('copying');
    world.retire();
    expect(world.run()).toBeNull();
    // What `ArchiveRuntime` does with the archive of the account that left.
    await dropRuns(world.archive);
    expect([world.storedRuns(), world.storedVideos()]).toEqual([[], []]);
    expect(world.db.prepare('SELECT id FROM review').all()).toHaveLength(1);
    world.app.archive = other.archive;
    await world.tell('library');
    expect(await world.pipeline.resume()).toBe('nothing');
    expect([world.run(), other.storedRuns(), other.storedVideos()]).toEqual([null, [], []]);
    // The copy that was on its way lands with nobody.
    await land(1);
    expect(await other.archive.reviewClips()).toEqual([]);
    expect([world.storedRuns(), world.storedVideos()]).toEqual([[], []]);
  });

  it('drops the journal after the work that was asked before, with the flag off too', async () => {
    const world = await endedInCopies(without, { isOn: () => false });
    const last = world.archive.run(async () => {
      await settle();
      await world.catalog.db.runAsync("UPDATE import_runs SET phase='matching'", []);
    });
    const dropping = dropRuns(world.archive);
    await Promise.all([last, dropping]);
    expect(world.storedRuns()).toEqual([]);
  });
});
