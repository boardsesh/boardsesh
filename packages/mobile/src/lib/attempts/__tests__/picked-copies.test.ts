import { beforeEach, expect, it, vi } from 'vitest';
import type { VideoIntakeProgress } from '../../../../modules/video-intake/src/contract';
import type { Archive } from '../archive';
import { reopenAssetsWith } from '../picked-copies';

const { calls, discard } = vi.hoisted(() => ({ calls: [] as string[], discard: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../picked-videos', () => ({ markVideosPicked: () => calls.push('marked') }));
vi.mock('../../../components/attempts/attempt-import', () => ({ discardCachedVideo: discard }));

const archive = {} as Archive;
const native = {
  pick: vi.fn(),
  pending: vi.fn(),
  cancel: vi.fn(),
  load: vi.fn(async () => ({ uri: 'file:///cache/VideoIntake/again/2.mov', bytes: 1 })),
  release: vi.fn(async () => {}),
  addProgressListener: vi.fn((_listener: (progress: VideoIntakeProgress) => void) => ({ remove: () => {} })),
};

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});

it('is not there without the native half', () => {
  expect(reopenAssetsWith(null)).toBeNull();
  expect(reopenAssetsWith({ ...native, reopen: null })).toBeNull();
});

it('gives one item for each id, in that order, over the same loads as a pick', async () => {
  const reopen = vi.fn(async () => {
    calls.push('reopened');
    return { job: 'again', items: [{ index: 0 }, { index: 1, reason: 'gone' as const }, { index: 2 }] };
  });
  const intake = await reopenAssetsWith({ ...native, reopen })?.(archive, ['a', 'b', 'c']);
  // The clean-up after launch must know before the first file is there.
  expect(calls).toEqual(['marked', 'reopened']);
  expect(intake?.items).toEqual([{ assetId: 'a' }, { assetId: 'b', problem: 'lost' }, { assetId: 'c' }]);
  expect(intake?.parallel).toBe(2);
  // So that the import looks at the room on the phone before each of them.
  expect(intake?.isCopied).toBeUndefined();
  const listener = vi.fn();
  intake?.onProgress(listener);
  native.addProgressListener.mock.calls[0][0]({ job: 'again', index: 2, fraction: 0.5, bytes: null });
  expect(listener).toHaveBeenCalledExactlyOnceWith({ index: 2, fraction: 0.5, bytes: null });
  await intake?.load(2);
  expect(native.load).toHaveBeenCalledWith('again', 2);
  expect(native.release).not.toHaveBeenCalled();
  intake?.release();
  expect(native.release).toHaveBeenCalledWith('again');
});

it('lets go of a job in which nothing can be copied', async () => {
  const reopen = async () => ({ job: 'again', items: [{ index: 0, reason: 'access' as const }] });
  expect(await reopenAssetsWith({ ...native, reopen })?.(archive, ['a'])).toBeNull();
  expect(native.release).toHaveBeenCalledWith('again');
});
