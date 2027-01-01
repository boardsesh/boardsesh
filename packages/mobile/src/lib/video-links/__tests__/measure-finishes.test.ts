import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import {
  VideoLibraryError,
  type OpenVideo,
  type VideoLink,
} from '../../../../modules/video-intake/src/library-contract';
import { isPhoneNeeded } from '../../attempts/scan-rests';
import { summarizeFinishes } from '../finish-summary';
import { canMeasureFinishes, measureFinishes, pickFinishBatch, retainFinishLinks } from '../measure-finishes';

const scanner = vi.hoisted(() => ({
  readFinishMemory: vi.fn(),
  endingNeedsCooling: vi.fn(() => false),
  reserveEnding: vi.fn(() => 'reservation'),
  cancelEnding: vi.fn(),
  reviewOpenEnding: vi.fn<() => Promise<EndingReading & { device?: number }>>(),
}));
const photos = vi.hoisted(() => ({
  held: vi.fn(),
  forget: vi.fn(),
  access: vi.fn(),
  ask: vi.fn(),
  link: vi.fn(),
  look: vi.fn(),
  open: vi.fn(),
}));
const picker = vi.hoisted(() => ({ pick: vi.fn(), release: vi.fn() }));
const battery = vi.hoisted(() => ({ addBatteryStateListener: vi.fn(), getPowerStateAsync: vi.fn() }));
vi.mock('expo-battery', () => ({ ...battery, BatteryState: { UNPLUGGED: 1 } }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: scanner }));
vi.mock('../../../../modules/video-intake/src', () => ({ videoIntake: picker }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  videoLibrary: photos,
}));

const version = { durationMs: 45000, width: 1080, height: 1920, edited: false, editedAtMs: null, bytes: null };
const video = (id: string) => ({ link: ('ph://' + id) as VideoLink, version });
const one = video('first');
const two = video('second');
const movie = { durationMs: 45000, uri: 'file:///IMG_private.mov', isCopy: false };
const progress = vi.fn();
const release = vi.fn();
const remove = vi.fn();
const here = (link: VideoLink) => [{ state: 'here', video: { link, version, takenMs: 83334333 } }];
const run = (signal = new AbortController().signal) =>
  measureFinishes({ requested: 3, videos: [one, two] }, 'attempts', signal, progress);

beforeEach(() => {
  photos.access.mockResolvedValue('limited');
  picker.pick.mockResolvedValue({ job: 'job', items: [0, 1, 2, 3, 4].map((index) => ({ index })) });
  photos.look.mockImplementation(async ([link]: VideoLink[]) => here(link));
  photos.open.mockImplementation(() => ({ opened: Promise.resolve(movie), release }));
  scanner.reviewOpenEnding.mockResolvedValue({});
  battery.addBatteryStateListener.mockReturnValue({ remove });
  battery.getPowerStateAsync.mockResolvedValue({ batteryLevel: 0.84, batteryState: 1 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('keeps unique, trackable picks in order without retaining capture dates or the picker job', async () => {
  expect(canMeasureFinishes()).toBe(true);
  photos.link.mockResolvedValue([
    { index: 4, video: { ...two, takenMs: 128 } },
    { index: 2, video: one },
    { index: 3, video: { ...video('edit'), version: { ...version, edited: true } } },
    { index: 0, video: { ...one, takenMs: 3923 } },
    { index: 1, reason: 'access' },
  ]);
  await expect(pickFinishBatch(new AbortController().signal)).resolves.toEqual({
    requested: 5,
    videos: [one, two],
    skipCounts: { access: 1, edit: 1, duplicate: 1 },
  });
  expect(picker.pick).toHaveBeenCalledWith({ owner: 'finish-timings', limit: 50 });
  expect(photos.link).toHaveBeenCalledWith('job', 'finish-timings');
  expect(picker.release).toHaveBeenCalledWith('job');
  expect(photos.open).not.toHaveBeenCalled();
});

it('keeps only the policy and score band from native and removes side fields before interpreting a match', async () => {
  const locked = { device: 2, anchorMs: 41000, rank: 0.17432, matchReview: 1 } as const;
  const oldBuild = { anchorMs: 42000, rank: 0.92 };
  scanner.reviewOpenEnding.mockResolvedValueOnce(locked).mockResolvedValueOnce(oldBuild);
  const measurement = await run();
  const [first, second] = measurement.samples;
  expect(first.priority).toBe('possible');
  expect(first.policy).toEqual({
    device: 'neuralEngine',
    band: 0,
    openedMs: 45000,
    askOnAttempt: true,
    remindOnSend: false,
  });
  expect(second.policy).toBeUndefined();
  expect(JSON.stringify(measurement)).not.toMatch(/0\.17432|ph:|IMG_private/);
  expect(summarizeFinishes(measurement)).not.toMatch(/neuralEngine|0\.17432|ph:|IMG_private/);
});

it('ignores the permission selection and asks for a separate batch without saving chosen links', async () => {
  photos.access.mockResolvedValueOnce('unasked');
  photos.ask.mockResolvedValueOnce({ access: 'limited', chosen: [one] });
  photos.link.mockResolvedValueOnce([{ index: 1, video: two }]);
  await expect(pickFinishBatch(new AbortController().signal)).resolves.toEqual({
    requested: 5,
    videos: [two],
    skipCounts: { unlinked: 4 },
  });
  expect(photos.ask).toHaveBeenCalledExactlyOnceWith({ readChosen: false });
});

it('does not reopen prior videos, re-request denied access, or keep a failed job', async () => {
  const { signal } = new AbortController();
  photos.access.mockResolvedValueOnce('denied');
  await expect(pickFinishBatch(signal)).resolves.toBe('access');
  expect(picker.pick).not.toHaveBeenCalled();
  expect(photos.ask).not.toHaveBeenCalled();
  picker.pick.mockResolvedValueOnce(null);
  await expect(pickFinishBatch(signal)).resolves.toBeNull();
  photos.link.mockRejectedValueOnce(new Error('interrupted'));
  await expect(pickFinishBatch(signal)).rejects.toThrow('interrupted');
  expect(picker.release).toHaveBeenCalledExactlyOnceWith('job');
});

it('releases the picker after leaving during a selection', async () => {
  const controller = new AbortController();
  picker.pick.mockImplementationOnce(async () => {
    controller.abort();
    return { job: 'late', items: [{ index: 0 }] };
  });
  await expect(pickFinishBatch(controller.signal)).resolves.toBeNull();
  expect(picker.release).toHaveBeenCalledWith('late');
  expect(photos.link).not.toHaveBeenCalled();
});

it('times local Photos and the actual scanner separately and ignores group labels when ranking', async () => {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  photos.open.mockImplementation(() => {
    clock += 10;
    return { opened: Promise.resolve(movie), release };
  });
  scanner.reviewOpenEnding
    .mockImplementationOnce(async () => {
      clock += 50;
      return { anchorMs: 41000, rank: 0.58, mirrorSupport: 1 };
    })
    .mockResolvedValueOnce({ setupStartMs: 3000, setupDurationMs: 45000 });
  battery.getPowerStateAsync.mockResolvedValueOnce({ batteryLevel: 0.87, batteryState: 1 });
  const result = await run();
  expect(photos.open.mock.calls).toEqual([
    [one.link, { network: false }],
    [two.link, { network: false }],
  ]);
  expect(scanner.reviewOpenEnding).toHaveBeenCalledWith('reservation', movie.uri);
  expect(release).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledOnce();
  expect(progress.mock.calls).toEqual([[2], [3]]);
  expect(result).toEqual({
    group: 'attempts',
    status: 'complete',
    requested: 3,
    skipped: 1,
    skipCounts: { unlinked: 1 },
    elapsedMs: 70,
    batteryDrop: 3,
    samples: [
      {
        priority: 'possible',
        loop: { startMs: 37500, endMs: 42500 },
        crowded: false,
        durationMs: 45000,
        openMs: 10,
        scanMs: 50,
      },
      {
        priority: 'manual',
        trim: { startMs: 3000, endMs: 45000 },
        crowded: false,
        durationMs: 45000,
        openMs: 10,
        scanMs: 0,
      },
    ],
  });
});

it.each([-50, 2])('measures setup cuts against the opened movie (%i ms) and keeps both bounds', async (delta) => {
  const durationMs = movie.durationMs + delta;
  photos.open.mockImplementation(() => ({ opened: Promise.resolve({ ...movie, durationMs }), release }));
  scanner.reviewOpenEnding
    .mockResolvedValueOnce({ setupStartMs: 3000, setupDurationMs: durationMs })
    .mockResolvedValueOnce({ setupStartMs: 3000, setupDurationMs: version.durationMs });
  const { samples } = await run();
  expect(samples.map(({ trim }) => trim)).toEqual([
    { startMs: 3000, endMs: Math.min(durationMs, version.durationMs) },
    undefined,
  ]);
});

it('measures the app only during the timed loop and stops on a thrown progress callback', async () => {
  const read = scanner.readFinishMemory.mockReturnValue({ currentBytes: 256, lifetimePeakBytes: 450 });
  const oneVideo = { requested: 1, videos: [one] };
  const measure = () => measureFinishes(oneVideo, 'mixed', new AbortController().signal, progress);
  scanner.reviewOpenEnding.mockImplementation(async () => {
    expect(read).toHaveBeenCalled();
    return {};
  });
  vi.useFakeTimers();
  try {
    expect((await measure()).memory).toEqual({ startBytes: 256, highestSampleBytes: 256, endBytes: 256, readings: 2 });
    expect(read).toHaveBeenCalledTimes(2);
    progress.mockImplementationOnce(() => {
      throw new Error('left screen');
    });
    await expect(measure()).rejects.toThrow('left screen');
    vi.advanceTimersByTime(1000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('counts both a withheld crowded ending and a safe replay separately from send suggestions', async () => {
  scanner.reviewOpenEnding
    .mockResolvedValueOnce({ reviewOnlyCrowded: 1 })
    .mockResolvedValueOnce({ reviewOnlyStartMs: 37000 });
  const { samples } = await run();
  expect(samples).toMatchObject([
    { priority: 'check', loop: undefined, crowded: true },
    { priority: 'check', loop: { startMs: 37000, endMs: 42000 }, crowded: true },
  ]);
});

it('skips cloud and incompatible movies without ever passing them to Vision', async () => {
  photos.open
    .mockImplementationOnce(() => ({ opened: Promise.reject(new VideoLibraryError('cloud')), release }))
    .mockImplementationOnce(() => ({ opened: Promise.resolve({ ...movie, durationMs: 44949 }), release }));
  expect(await run()).toMatchObject({
    skipped: 3,
    skipCounts: { unlinked: 1, cloud: 1, duration: 1 },
    status: 'complete',
    samples: [],
  });
  expect(scanner.reviewOpenEnding).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(2);
});

it('counts four different skips once each across picking and scanning, then retries only the linked videos', async () => {
  const { signal } = new AbortController();
  const items = Array.from({ length: 6 }, (_, index) => ({ index }));
  picker.pick.mockResolvedValueOnce({ job: 'private', items });
  photos.link.mockResolvedValueOnce([
    { index: 0, reason: 'access' },
    ...items.slice(1).map(({ index }) => ({ index, video: video('private-' + index) })),
  ]);
  photos.open
    .mockImplementationOnce(() => ({ opened: Promise.reject(new Error('cloud file:///private.mov')), release }))
    .mockImplementationOnce(() => ({ opened: Promise.resolve({ ...movie, durationMs: 45500 }), release }));
  scanner.reviewOpenEnding.mockResolvedValueOnce({ unreadable: 1 });
  const selection = await pickFinishBatch(signal);
  if (!selection || selection === 'access') {
    throw new Error('Expected a selection');
  }
  const measure = () => measureFinishes(selection, 'mixed', signal, progress);
  const first = await measure();
  const summary = summarizeFinishes(first);
  expect(summary).toContain('6 requested · 2 completed calls · 4 skipped · 0 unfinished');
  expect(summary).toContain(
    'Skipped · Missing or restricted in Photos × 1 · Could not open video × 1 · Could not confirm length × 1 · Scanner could not read video × 1',
  );
  expect(summary).not.toMatch(/private|file:|ph:|Download/);
  expect(progress.mock.calls).toEqual([[2], [3], [4], [5], [6]]);
  const second = await measure();
  expect(second.skipCounts).toEqual({ access: 1 });
  expect(second.samples).toHaveLength(5);
  expect(first.skipCounts).toEqual({ access: 1, open: 1, duration: 1, unreadable: 1 });
  expect(release).toHaveBeenCalledTimes(10);
});

it('measures the same bounded replay as review when Photos and the movie disagree slightly', async () => {
  photos.open.mockImplementationOnce(() => ({ opened: Promise.resolve({ ...movie, durationMs: 44990 }), release }));
  scanner.reviewOpenEnding.mockResolvedValueOnce({ anchorMs: 44_000, rank: 0.92 });
  const result = await run();
  expect(result.skipped).toBe(1);
  expect(result.samples[0]).toMatchObject({
    durationMs: version.durationMs,
    priority: 'possible',
    loop: { startMs: 39_990, endMs: 44_990 },
  });
});

it('times the normal-speed movie only when Photos agrees with the verified slow edit', async () => {
  const normal = { ...movie, isCopy: true, durationMs: 26_000, slowMotionDurationMs: version.durationMs };
  photos.open
    .mockImplementationOnce(() => ({ opened: Promise.resolve(normal), release }))
    .mockImplementationOnce(() => ({ opened: Promise.resolve({ ...normal, slowMotionDurationMs: 45_001 }), release }));
  scanner.reviewOpenEnding.mockResolvedValueOnce({ setupStartMs: 3000, setupDurationMs: 26_000 });
  const result = await run();
  expect(result.skipCounts).toEqual({ unlinked: 1, duration: 1 });
  expect(result.samples).toMatchObject([{ durationMs: 26_000, trim: { startMs: 3000, endMs: 26_000 } }]);
  expect(scanner.reviewOpenEnding).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(2);
});

it('skips a decoder failure but counts a completed scan without a release', async () => {
  scanner.reviewOpenEnding.mockResolvedValueOnce({ unreadable: 1 }).mockResolvedValueOnce({});
  const result = await run();
  expect(result).toMatchObject({ status: 'complete', requested: 3, skipped: 2, samples: [{ priority: 'manual' }] });
  expect(progress.mock.calls).toEqual([[2], [3]]);
  expect(release).toHaveBeenCalledTimes(2);
});

it('discards same-length edits during the scan and does not open a revoked pick', async () => {
  photos.look
    .mockResolvedValueOnce(here(one.link))
    .mockResolvedValueOnce([{ state: 'here', video: { ...one, version: { ...version, editedAtMs: 32 } } }])
    .mockResolvedValueOnce([{ state: 'access' }]);
  expect(await run()).toMatchObject({
    status: 'complete',
    skipped: 3,
    samples: [],
    skipCounts: { verification: 1, access: 1, unlinked: 1 },
  });
  expect(photos.open).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it('cancels an opening immediately and exactly once when leaving', async () => {
  const controller = new AbortController();
  const waiting = Promise.withResolvers<OpenVideo>();
  const started = Promise.withResolvers<void>();
  photos.open.mockImplementationOnce(() => {
    started.resolve();
    return { opened: waiting.promise, release };
  });
  const pending = run(controller.signal);
  await started.promise;
  controller.abort();
  expect(release).toHaveBeenCalledOnce();
  waiting.resolve(movie);
  expect(await pending).toMatchObject({ status: 'stopped', samples: [], skipped: 1, skipCounts: { unlinked: 1 } });
  expect(release).toHaveBeenCalledOnce();
  expect(scanner.reserveEnding).not.toHaveBeenCalled();
});

it.each([undefined, 'android'])('cancels the reservation and any pending provider open (%s)', async (scanHandle) => {
  photos.open.mockReturnValueOnce({ opened: Promise.resolve({ ...movie, scanHandle }), release });
  const controller = new AbortController();
  const waiting = Promise.withResolvers<EndingReading>();
  const started = Promise.withResolvers<void>();
  scanner.reviewOpenEnding.mockImplementationOnce(() => {
    started.resolve();
    return waiting.promise;
  });
  const pending = run(controller.signal);
  await started.promise;
  expect(isPhoneNeeded()).toBe(true);
  controller.abort();
  expect(isPhoneNeeded()).toBe(false);
  expect(scanner.cancelEnding).toHaveBeenCalledExactlyOnceWith('reservation');
  expect(release).toHaveBeenCalledTimes(scanHandle ? 1 : 0);
  waiting.resolve({ anchorMs: 23112, rank: 1 });
  expect(await pending).toMatchObject({ status: 'stopped', samples: [], skipped: 1 });
  expect(release).toHaveBeenCalledOnce();
  expect(photos.open).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
});

it('stops before opening when hot and discards a partial optional scan when heat rises', async () => {
  scanner.endingNeedsCooling.mockReturnValueOnce(true);
  expect(await run()).toMatchObject({ status: 'cooling', samples: [] });
  expect(photos.open).not.toHaveBeenCalled();
  scanner.endingNeedsCooling.mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(await run()).toMatchObject({ status: 'cooling', samples: [] });
  expect(release).toHaveBeenCalledOnce();
});

it('keeps completed calls separate from interrupted, cooling or failed calls', async () => {
  scanner.reviewOpenEnding.mockResolvedValueOnce({}).mockResolvedValueOnce({ unavailable: 1 });
  expect(await run()).toMatchObject({ status: 'interrupted', samples: [{ priority: 'manual' }] });
  scanner.reviewOpenEnding.mockResolvedValueOnce({ cooling: 1, unavailable: 1 });
  expect(await run()).toMatchObject({ status: 'cooling', samples: [] });
  scanner.reviewOpenEnding.mockRejectedValueOnce(new Error(movie.uri));
  expect(await run()).toMatchObject({ status: 'interrupted', samples: [] });
  expect(release).toHaveBeenCalledTimes(4);
});

it('omits battery estimates across charger changes or missing readings', async () => {
  scanner.reviewOpenEnding.mockImplementationOnce(async () => {
    const [listener] = battery.addBatteryStateListener.mock.calls[0];
    listener({ batteryState: 2 });
    listener({ batteryState: 1 });
    return {};
  });
  expect((await run()).batteryDrop).toBeUndefined();
  battery.getPowerStateAsync.mockRejectedValueOnce(new Error('unknown'));
  expect((await run()).batteryDrop).toBeUndefined();
  battery.addBatteryStateListener.mockImplementationOnce(() => {
    throw new Error('unavailable');
  });
  expect((await run()).batteryDrop).toBeUndefined();
  expect(remove).toHaveBeenCalledTimes(2);
});

it('releases only discarded tester grants, then the selection on close', async () => {
  photos.held.mockResolvedValueOnce([one.link, two.link]).mockResolvedValueOnce([one.link]);
  await retainFinishLinks({ requested: 1, videos: [one] });
  expect(photos.forget).toHaveBeenCalledWith('finish-timings', [two.link]);
  await retainFinishLinks();
  expect(photos.forget).toHaveBeenLastCalledWith('finish-timings', [one.link]);
});

it('uses the specific Android scan handle instead of its shared playback URI', async () => {
  photos.open.mockImplementation(() => ({ opened: Promise.resolve({ ...movie, scanHandle: 'own-opening' }), release }));
  scanner.reviewOpenEnding.mockResolvedValue({ device: 3 });
  const measurement = await run();
  expect(scanner.reviewOpenEnding).toHaveBeenCalledWith('reservation', 'own-opening');
  expect(measurement.samples[0].policy?.device).toBe('androidCpu');
});

it('makes an active review rest until a cancelled tester run releases the reader', async () => {
  const stop = new AbortController();
  const resting = vi.fn();
  scanner.reviewOpenEnding.mockImplementationOnce(async () => {
    resting(isPhoneNeeded());
    stop.abort();
    return {};
  });
  expect((await run(stop.signal)).status).toBe('stopped');
  expect(resting).toHaveBeenCalledWith(true);
  expect(isPhoneNeeded()).toBe(false);
});
