import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoIntakeProgress, VideoPick } from '../../../../modules/video-intake/src';
import type { ImportWay } from '../import-way';
import { hadNoPicker, hadNoRoom, openIntake as open } from '../open-intake';

const { picker, phone, native, shared, order, library, links, ask } = vi.hoisted(() => {
  const calls: string[] = [];
  return {
    order: calls,
    picker: { pick: vi.fn(), discard: vi.fn() },
    shared: { opens: () => {}, stop: vi.fn() },
    phone: { OS: 'ios', hasPicker: true },
    native: {
      pick: vi.fn(),
      load: vi.fn(),
      cancel: vi.fn(),
      release: vi.fn(),
      pending: vi.fn(),
      addProgressListener: vi.fn(),
    },
    library: { access: vi.fn(), extend: vi.fn(), room: vi.fn() },
    links: { take: vi.fn(), add: vi.fn() },
    ask: vi.fn(),
  };
});
const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.OS;
    },
  },
}));
vi.mock('../../../../modules/video-intake/src', () => ({
  get videoIntake() {
    return phone.hasPicker ? native : null;
  },
}));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: library }));
vi.mock('../../../lib/picked-videos', () => ({ markVideosPicked: () => order.push('marked') }));
vi.mock('../../../lib/share-video/shared-video-store', () => ({
  onceSharedVideoOpens: (listener: () => void) => {
    shared.opens = listener;
    return shared.stop;
  },
}));
vi.mock('../../video-compare/pick-videos', () => ({ pickVideos: picker.pick }));
vi.mock('../../../lib/attempts/discard-cached-video', () => ({ discardCachedVideo: picker.discard }));

const wanted = () => true;
const openIntake = (key: string, isWanted: () => boolean, way: ImportWay = { kind: 'copy' }) =>
  open({ archive: { key, links } as never, way, ask, wanted: isWanted });
const picked: VideoPick = { job: 'job', items: [{ index: 0, bytes: 5, takenMs: 7, durationMs: 9 }, { index: 2 }] };

beforeEach(() => {
  vi.resetAllMocks();
  order.length = 0;
  Object.assign(phone, { OS: 'ios', hasPicker: true });
  native.pending.mockResolvedValue(null);
  native.release.mockResolvedValue(undefined);
  native.pick.mockImplementation(async () => {
    order.push('picker');
    return picked;
  });
});

it('hands over the copies one by one and drops the ones nobody took, in an app without the newer picker', async () => {
  phone.hasPicker = false;
  picker.pick.mockResolvedValue([{ uri: 'file:///cache/one', fileSize: 500 }, { uri: 'file:///cache/two' }]);
  const intake = await openIntake('me', wanted);
  expect(picker.pick).toHaveBeenCalledWith(50, { isWanted: expect.any(Function) });
  expect(intake?.items).toEqual([{ bytes: 500 }, { bytes: undefined }]);
  expect(intake?.isCopied).toBe(true);
  expect(await intake?.load(1)).toEqual({ uri: 'file:///cache/two' });
  intake?.discard('file:///cache/two');
  intake?.release();
  expect(picker.discard.mock.calls.flat()).toEqual(['file:///cache/two', 'file:///cache/one']);
});

describe('the picker that answers before it copies', () => {
  it('asks for each video by its own number, and ends the job', async () => {
    native.load.mockResolvedValue({ uri: 'file:///cache/VideoIntake/job/2.mov', bytes: 1 });
    const intake = await openIntake('me', wanted);
    // The clean-up after launch must know before the first file is there.
    expect(order).toEqual(['marked', 'picker']);
    expect(native.pick).toHaveBeenCalledWith({ owner: 'me', limit: 50 });
    expect(picker.pick).not.toHaveBeenCalled();
    expect(intake?.items).toEqual([{ bytes: 5, takenMs: 7, durationMs: 9 }, {}]);
    expect(intake?.isCopied).toBeUndefined();
    expect(native.load).not.toHaveBeenCalled();
    await intake?.load(1);
    expect(native.load).toHaveBeenCalledWith('job', 2);
    // A repeat or a damaged file goes at once, not when the whole import is over.
    intake?.discard('file:///cache/VideoIntake/job/2.mov');
    expect(picker.discard).toHaveBeenCalledWith('file:///cache/VideoIntake/job/2.mov');
    expect(intake?.isRecovered).toBeUndefined();
    intake?.release();
    expect(native.release).toHaveBeenCalledWith('job');
    expect(shared.stop).toHaveBeenCalled();
  });

  it('hands on the id that the phone has for a video', async () => {
    native.pick.mockResolvedValue({ job: 'job', items: [{ index: 0 }, { index: 1, assetId: 'asset' }] });
    expect((await openIntake('me', wanted))?.items.map(({ assetId }) => assetId)).toEqual([undefined, 'asset']);
    library.access.mockResolvedValue('all');
    links.take.mockResolvedValue([
      { index: 0, saved: { id: 'new', isRepeat: false } },
      { index: 1, reason: 'unsupported' },
    ]);
    expect((await openIntake('me', wanted, { kind: 'link' }))?.items).toMatchObject([{ assetId: 'asset' }]);
  });

  it('counts the videos as soon as the picker closes, before it links or copies any', async () => {
    const onPicked = vi.fn();
    links.add.mockResolvedValue([]);
    const start = (way: ImportWay) => open({ archive: { key: 'me', links } as never, way, ask, wanted, onPicked });
    await start({ kind: 'copy' });
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(2);
    await start({ kind: 'chosen', videos: [{ link: 'ph://one' }] as never });
    expect(onPicked).toHaveBeenLastCalledWith(1);
    native.pick.mockResolvedValue(null);
    await start({ kind: 'copy' });
    expect(onPicked).toHaveBeenCalledTimes(2);
  });

  it('prepares two at once on an iPhone and one on Android', async () => {
    expect((await openIntake('me', wanted))?.parallel).toBe(2);
    phone.OS = 'android';
    expect((await openIntake('me', wanted))?.parallel).toBe(1);
  });

  it('can give up on one video on Android only, by its own number', async () => {
    expect(await openIntake('me', wanted)).not.toHaveProperty('cancel');
    phone.OS = 'android';
    native.cancel.mockRejectedValue(new Error('unavailable'));
    const intake = await openIntake('me', wanted);
    intake?.cancel?.(1);
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith('job', 2);
  });

  it('passes on the progress of its own job, and nothing before something moved', async () => {
    const remove = vi.fn();
    native.addProgressListener.mockReturnValue({ remove });
    const listener = vi.fn();
    const stop = (await openIntake('me', wanted))?.onProgress(listener);
    const say = native.addProgressListener.mock.calls[0][0] as (progress: VideoIntakeProgress) => void;
    say({ job: 'other', index: 2, fraction: 0.5, bytes: null });
    say({ job: 'job', index: 1, fraction: 0.5, bytes: null });
    say({ job: 'job', index: 2, fraction: 0.01, bytes: null });
    say({ job: 'job', index: 2, fraction: 0.5, bytes: 10 });
    expect(listener.mock.calls.flat()).toEqual([
      { index: 1, fraction: null, bytes: null },
      { index: 1, fraction: 0.5, bytes: 10 },
    ]);
    stop?.();
    expect(remove).toHaveBeenCalled();
  });

  it('takes the pick that outlived the app before it asks again', async () => {
    native.pending.mockResolvedValue({ job: 'before', items: [{ index: 0 }] });
    const intake = await openIntake('me', wanted);
    expect(native.pending).toHaveBeenCalledWith('me');
    expect(native.pick).not.toHaveBeenCalled();
    expect(intake?.isRecovered).toBe(true);
    await intake?.load(0);
    expect(native.load).toHaveBeenCalledWith('before', 0);
    // The phone hands it over only once, so a screen that is gone does not lose it.
    expect((await openIntake('me', () => false))?.isRecovered).toBe(true);
  });

  it('opens the picker when the phone cannot say what outlived the app', async () => {
    native.pending.mockRejectedValue(new Error('no'));
    expect((await openIntake('me', wanted))?.items).toHaveLength(2);
  });

  it('opens nothing over a video that was shared before the picker was up', async () => {
    let answer = () => {};
    native.pending.mockReturnValue(new Promise((resolve) => (answer = () => resolve(null))));
    const opening = openIntake('me', wanted);
    shared.opens();
    answer();
    expect(await opening).toBeNull();
    expect(native.pick).not.toHaveBeenCalled();
    expect(shared.stop).toHaveBeenCalled();
  });

  it.each(['shared first', 'picked first'])('never keeps nor loses a pick in a dead heat: %s', async (first) => {
    let answer = () => {};
    native.pick.mockReturnValue(new Promise<VideoPick>((resolve) => (answer = () => resolve(picked))));
    const opening = openIntake('me', wanted);
    await vi.waitFor(() => expect(native.pick).toHaveBeenCalled());
    const both = [() => shared.opens(), answer];
    (first === 'shared first' ? both : both.reverse()).forEach((happen) => happen());
    const isTaken = (await opening) !== null;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.release).toHaveBeenCalledTimes(isTaken ? 0 : 1);
  });

  it('opens nothing for a screen that is gone, and null when the climber goes back', async () => {
    expect(await openIntake('me', () => false)).toBeNull();
    expect(native.pick).not.toHaveBeenCalled();
    native.pick.mockResolvedValue(null);
    expect(await openIntake('me', wanted)).toBeNull();
  });

  it('gives way to a video shared from another app, and lets go of what it still brings', async () => {
    let answer = (_: VideoPick) => {};
    native.pick.mockReturnValue(new Promise<VideoPick>((resolve) => (answer = resolve)));
    const opening = openIntake('me', wanted);
    await vi.waitFor(() => expect(native.pick).toHaveBeenCalled());
    shared.opens();
    expect(await opening).toBeNull();
    answer(picked);
    await vi.waitFor(() => expect(native.release).toHaveBeenCalledWith('job'));
  });

  it('says so when the phone has no picker to show', async () => {
    native.pick.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
    const failure = await openIntake('me', wanted).catch((error: unknown) => error);
    expect(hadNoPicker(failure)).toBe(true);
    expect(hadNoPicker(new Error('disk'))).toBe(false);
  });
});

describe('videos that stay in their photos', () => {
  beforeEach(() => {
    library.access.mockResolvedValue('all');
  });

  const link = { kind: 'link' } as const;
  const saved = (id: string, isRepeat = false) => ({ saved: { id, isRepeat } });

  it('takes a whole trip at once, and copies nothing', async () => {
    links.take.mockResolvedValue([
      { index: 0, ...saved('new') },
      { index: 2, ...saved('known', true) },
    ]);
    const intake = await openIntake('me', wanted, link);
    expect(native.pick).toHaveBeenCalledWith({ owner: 'me', limit: 300 });
    expect(intake).toMatchObject({ items: [], linked: { landed: ['new'], repeats: ['known'] } });
    expect(intake?.copyReason).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });

  it('copies only the ones without a link, by the number they have in the pick', async () => {
    links.take.mockResolvedValue([
      { index: 0, ...saved('new') },
      { index: 2, reason: 'cloud' },
    ]);
    const intake = await openIntake('me', wanted, link);
    expect(intake).toMatchObject({ items: [{}], linked: { landed: ['new'], repeats: [] }, copyReason: 'cloud' });
    await intake?.load(0);
    expect(native.load).toHaveBeenCalledWith('job', 2);
  });

  it('offers to give access only where that can help', async () => {
    library.access.mockResolvedValue('limited');
    links.take.mockResolvedValue([{ index: 0, reason: 'access' }]);
    ask.mockResolvedValue('leave');
    expect((await openIntake('me', wanted, link))?.items).toEqual([]);
    expect(ask).toHaveBeenCalledExactlyOnceWith({ about: 'access', count: 1, bytes: 5 });
    // They gave us everything, so there is nothing to ask and only a copy is left.
    library.access.mockResolvedValue('all');
    expect(await openIntake('me', wanted, link)).toMatchObject({ items: [{ bytes: 5 }], copyReason: 'unsupported' });
    expect(ask).toHaveBeenCalledOnce();
  });

  it('lets go of the pick when it can not be saved', async () => {
    links.take.mockRejectedValue(new Error('no'));
    ask.mockRejectedValue(new Error('gone'));
    native.pick.mockResolvedValue({ job: 'job', items: Array.from({ length: 51 }, (_, index) => ({ index })) });
    await expect(openIntake('me', wanted, link)).rejects.toThrow('gone');
    expect(native.release).toHaveBeenCalledWith('job');
  });

  it('brings in the ones they just gave us, without a picker', async () => {
    links.add.mockResolvedValue([{ id: 'new', isRepeat: false }, null, { id: 'known', isRepeat: true }]);
    const videos = [{ link: 'ph://one' }] as never;
    const intake = await openIntake('me', wanted, { kind: 'chosen', videos });
    expect(links.add).toHaveBeenCalledWith(videos);
    expect(intake).toMatchObject({ items: [{ problem: 'damaged' }], linked: { landed: ['new'], repeats: ['known'] } });
    expect(native.pick).not.toHaveBeenCalled();
  });

  it('knows a picker that stays closed because the phone keeps no more links', async () => {
    const failure = Object.assign(new Error('unavailable'), { code: 'unavailable' });
    library.room.mockResolvedValue({ used: 512, most: 512 });
    expect(await hadNoRoom(failure)).toBe(true);
    expect(await hadNoRoom(new Error('disk'))).toBe(false);
    library.room.mockResolvedValue({ used: 5, most: 512 });
    expect(await hadNoRoom(failure)).toBe(false);
  });
});

it('counts what the picker answered with, in a bucket, and nothing when they go back', async () => {
  await openIntake('me', wanted);
  native.pick.mockResolvedValue(null);
  await openIntake('me', wanted);
  expect(counted.mock.calls).toEqual([
    [{ name: 'Video Import Picked', properties: { count_bucket: '2-5', access: 'copied' } }],
  ]);
});
