import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { copies, filmed, linking, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { here } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import { anAndroid, stopAndroids, stopLater } from './pipeline-android';
import { startImport, stopImport } from '../../import-job';
import { FIRST_BYTES_MS, importJob, type IntakeProgress } from '../../import-job-state';
import { mostCopies } from '../../link-picked';
import { ASK_AGAIN_MS, BEAT_MS, HUNG_MS, MOST_ASKED_AGAIN, SECOND_TRY_MS, keepImporting } from '../keep-importing';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** In the middle of copying `count` videos, with the service running. */
async function copying(count: number) {
  const world = await anAndroid();
  const picked = copies(count);
  await world.pipeline.start(picks(picked.intake));
  await settle();
  expect([world.run()?.phase, world.isServiceRunning()]).toEqual(['copying', true]);
  return { ...world, ...picked };
}

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopAndroids();
  stopImport();
  vi.useRealTimers();
});

describe('the service while videos are copied', () => {
  it('is asked for as local work when the copies start, and not while the picker is open', async () => {
    const { pipeline, native, work } = await anAndroid();
    let close = () => {};
    const inPicker = new Promise<void>((resolve) => {
      close = resolve;
    });
    const { intake } = copies(12);
    const starting = pipeline.start(async (opening) => {
      await inPicker;
      return picks(intake)(opening);
    });
    await settle();
    expect(native.begin).not.toHaveBeenCalled();
    close();
    await starting;
    await settle();
    expect(native.begin).toHaveBeenCalledOnce();
    expect(native.begin.mock.calls[0][0]).toMatchObject({
      title: 'Importing 12 videos',
      subtitle: '0 of 12',
      channel: 'In progress',
      needs: ['data'],
    });
    expect(work.isOnCard()).toBe(true);
  });

  it('goes on with the app away, and counts what is in', async () => {
    const { native, go, land, isServiceRunning } = await copying(4);
    await go('away');
    await land(0);
    await land(1);
    expect(native.update.mock.lastCall?.[0]).toMatchObject({ fraction: 0.5, subtitle: '2 of 4' });
    expect(isServiceRunning()).toBe(true);
    expect(native.begin).toHaveBeenCalledOnce();
  });

  it('moves with the part of a video that arrived, once for each whole percent', async () => {
    let move: (progress: IntakeProgress) => void = () => {};
    const world = await anAndroid();
    const onProgress = (listener: typeof move) => {
      move = listener;
      return () => {};
    };
    await world.pipeline.start(picks(copies(2, { onProgress }).intake));
    await settle();
    world.native.update.mockClear();
    [0.5, 0.501, 0.502].forEach((fraction) => move({ index: 0, fraction, bytes: null }));
    expect(world.native.update.mock.calls.map(([{ fraction }]) => fraction)).toEqual([0.25]);
  });

  it('asks for nothing when every video is linked', async () => {
    const { pipeline, native, run } = await anAndroid();
    await pipeline.start(linking(['one', 'two']));
    await settle();
    expect(run()?.phase).toBe('needs-look');
    expect(native.begin).not.toHaveBeenCalled();
  });

  it('asks for nothing when the review copies videos of its own', async () => {
    const { archive, native } = await anAndroid();
    await startImport(archive, async () => copies(2).intake);
    await settle();
    expect(importJob()?.phase).toBe('importing');
    expect(native.begin).not.toHaveBeenCalled();
  });

  it('asks for nothing with the flag off', async () => {
    const { pipeline, native } = await anAndroid({ isOn: () => false });
    expect(await pipeline.start(picks(copies(2).intake))).toBe('off');
    await settle();
    expect([native.isAvailable.mock.calls, native.begin.mock.calls]).toEqual([[], []]);
  });
});

describe('the service never outlives the work', () => {
  it('ends when every video has its climb', async () => {
    const { app, land, run, native, isServiceRunning, work } = await copying(1);
    app.ticks = [tick()];
    await land(0);
    expect(run()?.phase).toBe('ready');
    expect([isServiceRunning(), work.isOnCard()]).toEqual([false, false]);
    expect(native.end).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('ends when some need a look', async () => {
    const { land, fail, run, isServiceRunning } = await copying(2);
    await land(0);
    expect(isServiceRunning()).toBe(true);
    await fail(1, 'offline');
    expect(run()?.phase).toBe('needs-look');
    expect(isServiceRunning()).toBe(false);
  });

  it('ends when nothing came in', async () => {
    const { fail, run, native, isServiceRunning } = await copying(1);
    await fail(0, 'lost');
    expect(run()?.phase).toBe('failed');
    expect(isServiceRunning()).toBe(false);
    expect(native.end).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('ends when they stop it', async () => {
    const { pipeline, land, run, isServiceRunning } = await copying(3);
    await land(0);
    pipeline.stop();
    expect([run()?.phase, isServiceRunning()]).toEqual(['stopped', false]);
  });

  it('ends when the run waits for the logbook', async () => {
    const { app, land, run, isServiceRunning } = await copying(1);
    app.isOffline = true;
    await land(0);
    await vi.advanceTimersByTimeAsync(minute);
    expect([run()?.phase, isServiceRunning()]).toEqual(['waiting', false]);
  });

  it('ends when only a question is left, and comes back for the copies after a yes', async () => {
    const { pipeline, land, run, native, isServiceRunning } = await copying(1);
    await land(0);
    expect(isServiceRunning()).toBe(false);
    const many = copies(mostCopies + 1);
    await pipeline.start(picks(many.intake));
    await settle();
    expect(run()).toMatchObject({ phase: 'waiting', waitingFor: 'answer', questions: [{ about: 'copies' }] });
    expect([isServiceRunning(), native.begin.mock.calls.length]).toEqual([false, 1]);
    void pipeline.answer({ about: 'copies', answer: 'copy' });
    await settle();
    expect([run()?.phase, isServiceRunning()]).toEqual(['copying', true]);
  });

  it('ends when the account changes', async () => {
    const { archive, app, tell, run, isServiceRunning } = await copying(2);
    vi.spyOn(archive, 'current').mockReturnValue(false);
    app.archive = null;
    await tell('library');
    expect([run(), isServiceRunning()]).toEqual([null, false]);
  });

  it('ends with its run, and another run asks for its own', async () => {
    const { pipeline, native, land, isServiceRunning } = await copying(1);
    pipeline.stop();
    const next = copies(5);
    await pipeline.start(picks(next.intake));
    await settle();
    expect(native.end).toHaveBeenCalledOnce();
    expect(native.begin).toHaveBeenCalledTimes(2);
    expect(native.begin.mock.lastCall?.[0]).toMatchObject({ title: 'Importing 5 videos' });
    await land(0);
    expect(isServiceRunning()).toBe(true);
  });

  it('ends when nobody follows the pipeline any more', async () => {
    const { stop, native, land, isServiceRunning } = await copying(2);
    stop();
    expect(isServiceRunning()).toBe(false);
    await land(0);
    expect(native.begin).toHaveBeenCalledOnce();
  });

  it.each(['the run is stopped', 'nobody follows it'])('ends when %s before Android has answered', async (how) => {
    const world = await anAndroid();
    world.phone.says = 'later';
    await world.pipeline.start(picks(copies(1).intake));
    await settle();
    if (how === 'nobody follows it') {
      world.stop();
    } else {
      world.pipeline.stop();
    }
    await world.answer('yes');
    expect([world.isServiceRunning(), world.work.isOnCard()]).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(10 * minute);
    expect(world.native.begin).toHaveBeenCalledOnce();
  });
});

describe('without the service', () => {
  it('keeps copying, tries once more in front, and gets it when they are back', async () => {
    const world = await anAndroid();
    world.phone.says = 'no';
    const { intake, land } = copies(3);
    await world.pipeline.start(picks(intake));
    await settle();
    expect(world.work.isOnCard()).toBe(false);
    await land(0);
    expect(world.native.begin).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(SECOND_TRY_MS);
    expect(world.native.begin).toHaveBeenCalledTimes(2);
    await land(1);
    expect([world.native.begin.mock.calls.length, world.run()?.phase]).toEqual([2, 'copying']);
    expect(world.states()).toEqual(['landed', 'landed', 'unlanded']);
    world.phone.says = 'yes';
    await world.go('away');
    expect(world.native.begin).toHaveBeenCalledTimes(2);
    await world.go('back');
    expect([world.native.begin.mock.calls.length, world.work.isOnCard()]).toEqual([3, true]);
  });

  it('never asks from the background', async () => {
    const world = await anAndroid();
    await world.go('away');
    await world.pipeline.start(picks(copies(1).intake));
    await settle();
    expect(world.native.begin).not.toHaveBeenCalled();
    await world.go('back');
    expect(world.isServiceRunning()).toBe(true);
  });

  it('does not ask on a phone that restricts the app', async () => {
    const world = await anAndroid();
    world.phone.isAvailable = false;
    await world.pipeline.start(picks(copies(1).intake));
    await settle();
    expect(world.native.begin).not.toHaveBeenCalled();
    expect(world.native.isAvailable).toHaveBeenCalledWith('local');
  });

  it('says so at once when Android takes it away, and gets it back with the app in front', async () => {
    const { timeOut, go, land, work, native, run } = await copying(3);
    await go('away');
    await timeOut();
    await land(0);
    expect([work.isOnCard(), run()?.phase, native.begin.mock.calls.length]).toEqual([false, 'copying', 1]);
    await go('back');
    expect([work.isOnCard(), native.begin.mock.calls.length]).toEqual([true, 2]);
  });

  it('asks again after a time limit in front once more comes in, once a minute and three times at most', async () => {
    const { timeOut, land, work, native } = await copying(9);
    const begun = () => native.begin.mock.calls.length;
    await timeOut();
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    expect([begun(), work.isOnCard()]).toEqual([1, false]);
    await land(0);
    expect([begun(), work.isOnCard()]).toEqual([2, true]);
    await timeOut();
    await land(1);
    expect(begun()).toBe(2);
    for (let video = 2; video < 7; video += 1) {
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      await land(video);
      await timeOut();
    }
    expect(begun()).toBe(1 + MOST_ASKED_AGAIN);
  });

  it('does not ask again by itself after their own Stop', async () => {
    const { timeOut, land, native, go } = await copying(3);
    await timeOut('user');
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    await land(0);
    expect(native.begin).toHaveBeenCalledOnce();
    await go('away');
    await go('back');
    expect(native.begin).toHaveBeenCalledTimes(2);
  });

  it('goes on without it when the request breaks', async () => {
    const world = await anAndroid();
    const begin = vi.spyOn(world.work, 'begin').mockRejectedValue(new Error('no bridge'));
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake));
    await settle();
    await land(0);
    expect([begin.mock.calls.length, world.run()?.phase, world.work.isOnCard()]).toEqual([1, 'copying', false]);
    begin.mockRestore();
    await vi.advanceTimersByTimeAsync(SECOND_TRY_MS);
    expect(world.work.isOnCard()).toBe(true);
  });
});

describe('signs of life', () => {
  /** One video that is on its way, with `bytes` of it here. */
  async function loading(bytes: number | null) {
    let move: (progress: IntakeProgress) => void = () => {};
    const onProgress = (listener: typeof move) => {
      move = listener;
      return () => {};
    };
    const world = await anAndroid();
    await world.pipeline.start(picks(copies(1, { onProgress }).intake));
    await settle();
    if (bytes !== null) {
      move({ index: 0, fraction: null, bytes });
    }
    world.native.update.mockClear();
    return world.native.update;
  }

  it('come while a video arrives, and stop once it hangs halfway', async () => {
    const update = await loading(1000);
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    expect(update).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(HUNG_MS);
    update.mockClear();
    await vi.advanceTimersByTimeAsync(10 * minute);
    expect(update).not.toHaveBeenCalled();
  });

  it('go on while a video from the cloud has no byte yet, but not for ever', async () => {
    const update = await loading(null);
    await vi.advanceTimersByTimeAsync(FIRST_BYTES_MS - 1);
    expect(update).toHaveBeenCalledTimes(FIRST_BYTES_MS / BEAT_MS - 1);
    update.mockClear();
    await vi.advanceTimersByTimeAsync(30 * minute);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('videos that get access while the run is at work', () => {
  it('keep the service through the pass that takes them in', async () => {
    const giveAccess = vi.fn(async () => {
      const video = linked('given', {}, filmed);
      here(video);
      return [video];
    });
    const world = await anAndroid({ giveAccess });
    const picked = copies(1);
    // One of the two may not be opened, and there is no room to copy it.
    world.app.room = 0;
    let read = () => {};
    world.readTicks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          read = () => resolve([tick()]);
        }),
    );
    await world.pipeline.start(async ({ ask, onPicked }) => {
      onPicked(2);
      await ask({ about: 'access', count: 1, bytes: 100 });
      return picked.intake;
    });
    await settle();
    await picked.land(0);
    expect([world.run()?.phase, world.isServiceRunning()]).toEqual(['matching', true]);
    void world.pipeline.answer({ about: 'photos-access', answer: 'give-access' });
    await settle();
    expect(giveAccess).toHaveBeenCalledOnce();
    const seen: [string | undefined, boolean][] = [];
    world.pipeline.subscribe(() => seen.push([world.run()?.phase, world.isServiceRunning()]));
    read();
    await settle();
    expect(world.readTicks).toHaveBeenCalledTimes(2);
    expect(world.native.end).toHaveBeenCalledOnce();
    expect(world.native.begin).toHaveBeenCalledOnce();
    expect([world.states(), world.run()?.phase, world.isServiceRunning()]).toEqual([
      ['landed', 'landed'],
      'needs-look',
      false,
    ]);
    expect(seen.filter(([phase, isRunning]) => phase !== 'needs-look' && !isRunning)).toEqual([]);
  });
});

describe('copies that wait for the review', () => {
  const held = async () => {
    const world = await anAndroid();
    const link = linking(['one'], { rest: copies(mostCopies + 1).intake });
    await world.pipeline.start(link);
    await settle();
    expect(world.run()).toMatchObject({ phase: 'waiting', questions: [{ about: 'copies' }] });
    return world;
  };

  it('hold no service until the first of their own', async () => {
    const world = await held();
    const own = copies(1);
    await startImport(world.archive, async () => own.intake);
    void world.pipeline.answer({ about: 'copies', answer: 'copy' });
    await settle();
    expect([world.run()?.phase, world.native.begin.mock.calls.length]).toEqual(['copying', 0]);
    await own.land(0);
    expect([world.run()?.phase, world.isServiceRunning()]).toEqual(['copying', true]);
  });

  it('let go of the service that the run had until then', async () => {
    const world = await anAndroid();
    let isBusy = false;
    let own = true;
    const listeners = new Set<() => void>();
    const { intake } = copies(2);
    world.stop();
    const stop = keepImporting({
      work: world.work,
      run: { now: world.pipeline.snapshot, subscribe: world.pipeline.subscribe },
      copies: {
        now: () => (own ? world.pipeline.copies() : null),
        isBusy: () => isBusy,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      app: { isFront: () => true, subscribe: () => () => {} },
      words: () => ({ title: '', subtitle: '' }),
      channel: () => '',
    });
    stopLater(stop);
    await world.pipeline.start(picks(intake));
    await settle();
    expect(world.isServiceRunning()).toBe(true);
    [own, isBusy] = [false, true];
    listeners.forEach((listener) => listener());
    expect(world.isServiceRunning()).toBe(false);
  });
});
