import { beforeEach, expect, it, vi } from 'vitest';
import { openIntake } from '../open-intake';

const picker = vi.hoisted(() => ({ pick: vi.fn(), discard: vi.fn() }));
vi.mock('../../video-compare/pick-videos', () => ({ pickVideos: picker.pick }));
vi.mock('../attempt-import', () => ({ discardCachedVideo: picker.discard }));

beforeEach(() => vi.resetAllMocks());

it('hands over the copies one by one and drops the ones nobody took', async () => {
  picker.pick.mockResolvedValue([{ uri: 'file:///cache/one', fileSize: 500 }, { uri: 'file:///cache/two' }]);
  const wanted = () => true;
  const intake = await openIntake(wanted);
  expect(picker.pick).toHaveBeenCalledWith(50, { isWanted: wanted });
  expect(intake?.items).toEqual([{ bytes: 500 }, { bytes: undefined }]);
  expect(intake?.isCopied).toBe(true);
  expect(await intake?.load(1)).toEqual({ uri: 'file:///cache/two' });
  intake?.discard('file:///cache/two');
  intake?.release();
  expect(picker.discard.mock.calls.flat()).toEqual(['file:///cache/two', 'file:///cache/one']);
});
