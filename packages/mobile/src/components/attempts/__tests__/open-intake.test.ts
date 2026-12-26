import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoIntakeProgress, VideoPick } from '../../../../modules/video-intake/src';
import { openIntake } from '../open-intake';

const { picker, phone, native, shared, order } = vi.hoisted(() => {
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
  };
});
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
vi.mock('../../../lib/picked-videos', () => ({ markVideosPicked: () => order.push('marked') }));
vi.mock('../../../lib/share-video/shared-video-store', () => ({
  onceSharedVideoOpens: (listener: () => void) => {
    shared.opens = listener;
    return shared.stop;
  },
}));
vi.mock('../../video-compare/pick-videos', () => ({ pickVideos: picker.pick }));
vi.mock('../attempt-import', () => ({ discardCachedVideo: picker.discard }));

const wanted = () => true;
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
  expect(picker.pick).toHaveBeenCalledWith(50, { isWanted: wanted });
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
    intake?.release();
    expect(native.release).toHaveBeenCalledWith('job');
    expect(shared.stop).toHaveBeenCalled();
  });

  it('prepares two at once on an iPhone and one on Android', async () => {
    expect((await openIntake('me', wanted))?.parallel).toBe(2);
    phone.OS = 'android';
    expect((await openIntake('me', wanted))?.parallel).toBe(1);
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
    await intake?.load(0);
    expect(native.load).toHaveBeenCalledWith('before', 0);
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
    native.pick.mockRejectedValue(new Error('unavailable'));
    await expect(openIntake('me', wanted)).rejects.toThrow('unavailable');
  });
});
