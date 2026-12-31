import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { copies, filmed, lookAtFile, minute, picks, settle } from './pipeline-phone';
import { anAndroid, stopAndroids } from './pipeline-android';
import { startImport, stopImport } from '../../import-job';
import { FIRST_BYTES_MS, importJob, type Intake, type IntakeProgress } from '../../import-job-state';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** Files from a provider that can hang. A cancelled load fails at once, like the phone's own. */
function hanging(count: number, over: Partial<Intake> = {}) {
  let move: (progress: IntakeProgress) => void = () => {};
  const cancel = vi.fn((index: number) => files.reject(index, 'cancelled'));
  const files = copies(count, {
    parallel: 1,
    cancel,
    onProgress: (listener) => {
      move = listener;
      return () => {};
    },
    ...over,
  });
  const load = vi.spyOn(files.intake, 'load');
  return { ...files, cancel, load, move: (progress: IntakeProgress) => move(progress) };
}
async function importing(count: number) {
  const world = await anAndroid();
  const files = hanging(count);
  await world.pipeline.start(picks(files.intake));
  await settle();
  expect(world.isServiceRunning()).toBe(true);
  return { ...world, ...files };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopAndroids();
  stopImport();
  vi.useRealTimers();
});

describe('a video without a first byte', () => {
  it('waits ten minutes at most', () => {
    expect(FIRST_BYTES_MS).toBe(10 * minute);
  });

  it('fails after that and lets the service go when nothing else is copied', async () => {
    const world = await importing(1);
    await pass(FIRST_BYTES_MS - 1);
    expect([world.states(), world.isServiceRunning()]).toEqual([['unlanded'], true]);
    await pass(1);
    await settle();
    expect(world.cancel).toHaveBeenCalledExactlyOnceWith(0);
    expect(world.run()?.videos).toMatchObject([{ state: 'failed', problem: 'cancelled' }]);
    expect([world.run()?.phase === 'copying', world.isServiceRunning()]).toEqual([false, false]);
  });

  it('can be tried again, with ten new minutes and the service', async () => {
    const world = await importing(1);
    await pass(FIRST_BYTES_MS);
    await settle();
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    expect([world.load.mock.calls.length, world.isServiceRunning()]).toEqual([2, true]);
    await pass(FIRST_BYTES_MS - minute);
    expect(world.cancel).toHaveBeenCalledOnce();
    await world.land(0);
    expect([world.states(), world.isServiceRunning()]).toEqual([['landed'], false]);
  });

  it('does not hold up the others, and the service stays for them', async () => {
    const world = await importing(3);
    await pass(6_000);
    await world.land(1);
    await pass(6_000);
    for (let bytes = 1; bytes <= 12; bytes += 1) {
      world.move({ index: 2, fraction: null, bytes });
      await pass(minute);
    }
    expect(world.states()).toEqual(['unlanded', 'landed', 'unlanded']);
    expect(importJob()?.slots).toMatchObject([
      { index: 0, state: 'failed', problem: 'cancelled' },
      { index: 2, state: 'loading' },
    ]);
    expect(world.isServiceRunning()).toBe(true);
    await world.land(2);
    expect([world.states(), world.isServiceRunning()]).toEqual([['failed', 'landed', 'landed'], false]);
  });

  it('is left alone once a byte came', async () => {
    const world = await importing(1);
    await pass(9 * minute);
    world.move({ index: 0, fraction: null, bytes: 1 });
    await pass(30 * minute);
    expect(world.cancel).not.toHaveBeenCalled();
  });

  it('gives no more signs of life when one after the other stays silent', async () => {
    const world = await importing(8);
    await pass(FIRST_BYTES_MS);
    await settle();
    expect(world.run()?.phase).toBe('copying');
    world.native.update.mockClear();
    await pass(FIRST_BYTES_MS - minute);
    expect(world.native.update).not.toHaveBeenCalled();
  });

  it('starts its ten minutes over when the app stood still meanwhile', async () => {
    const world = await importing(1);
    vi.setSystemTime(Date.now() + 60 * minute);
    await pass(FIRST_BYTES_MS);
    expect(world.cancel).not.toHaveBeenCalled();
    await pass(FIRST_BYTES_MS);
    expect(world.cancel).toHaveBeenCalledOnce();
  });
});

describe('the wait is as long as it was', () => {
  const library = { current: () => true, findRecording: async () => null, importForReview: vi.fn() };

  it('for the videos that the review brings in itself', async () => {
    const { intake, cancel } = hanging(1);
    await startImport(library, async () => intake);
    await pass(3 * FIRST_BYTES_MS);
    expect(cancel).not.toHaveBeenCalled();
    expect(importJob()?.phase).toBe('importing');
  });

  it('on an iPhone, which says itself when a video does not come', async () => {
    const { intake } = hanging(1, { cancel: undefined });
    await startImport(library, async () => intake, undefined, { firstBytesMs: FIRST_BYTES_MS });
    await pass(3 * FIRST_BYTES_MS);
    expect(importJob()?.phase).toBe('importing');
  });
});
