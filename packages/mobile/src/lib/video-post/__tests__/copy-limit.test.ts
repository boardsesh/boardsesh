import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';
import { copyLimit, makeSmallerCopy, needsSmallerCopy, type PickedClip, type SmallerCopyIO } from '../smaller-copy';

// How large a copy may be on each connection, and which videos never go up as they were picked. Making the copy
// is in smaller-copy.test.ts.

const MB = 1_000_000;
const MIB = 1024 * 1024;
const IN_8K = { width: 4320, height: 7680 };

const clipOf = (bytes: number, clipMs: number, changes: Partial<PickedClip> = {}): PickedClip => ({
  uri: 'picked.mov',
  bytes,
  clipMs,
  edit: defaultEdit(clipMs),
  isMetered: false,
  ...changes,
});
const firstHalf = { ...defaultEdit(60_000), trim: { startMs: 0, endMs: 30_000 } };

describe('what a copy may weigh', () => {
  it.each([
    ['twice a small one', clipOf(25 * MB, 60_000), 50 * MB],
    ['never less than on mobile data', clipOf(10 * MB, 60_000), 45 * MB],
    ['never more than 200 MB', clipOf(240 * MB, 60_000, { edit: firstHalf }), 200 * MB],
    ['only what is kept counts', clipOf(80 * MB, 60_000, { edit: firstHalf }), 80 * MB],
    ['no length', clipOf(240 * MB, 0, { edit: firstHalf }), 45 * MB],
    ['a length that is not known', clipOf(240 * MB, Number.NaN, { edit: firstHalf }), 45 * MB],
  ])('over Wi-Fi: %s', (_what, clip, limit) => {
    expect(copyLimit(clip)).toBe(limit);
    expect(copyLimit({ ...clip, isMetered: true })).toBe(45 * MB);
    expect(copyLimit({ ...clip, isMetered: undefined })).toBe(45 * MB);
  });
});

describe('over Wi-Fi', () => {
  it.each([
    [150 * MIB, true, false],
    [250 * MIB, true, false],
    [250 * MIB + 1, true, true],
    [300 * MIB, false, false],
  ])('one of %i bytes, on a phone that can cut: %s', (bytes, canCut, isNeeded) =>
    expect(needsSmallerCopy(clipOf(bytes, 60_000), canCut)).toBe(isNeeded),
  );

  it.each([
    ['150 MiB in 5 seconds', 150 * MIB, 5000, true],
    ['240 MiB in 30 seconds', 240 * MIB, 30_000, false],
    ['exactly the most', 150 * MB, 10_000, false],
    ['no length', 150 * MIB, 0, false],
    ['a length that is not known', 150 * MIB, Number.NaN, false],
  ])('one with more bits than a camera makes gets a copy: %s', (_what, bytes, clipMs, isNeeded) => {
    expect(needsSmallerCopy(clipOf(bytes, clipMs), true)).toBe(isNeeded);
    expect(needsSmallerCopy(clipOf(bytes, clipMs), false)).toBe(false);
  });
});

describe('a picture that the server refuses', () => {
  it.each([
    ['8K', IN_8K, true],
    ['one edge too long', { width: 1000, height: 4097 }, true],
    ['too many pixels', { width: 3000, height: 4000 }, true],
    ['4K', { width: 2160, height: 3840 }, false],
    ['exactly the most it takes', { width: 2160, height: 4096 }, false],
    ['no size', { width: 0, height: 0 }, false],
    ['a size that is not known', undefined, false],
  ])('gets a copy on any connection, whatever it weighs: %s', (_what, picture, isNeeded) => {
    for (const isMetered of [true, false, undefined]) {
      const clip = clipOf(20 * MB, 60_000, { picture, isMetered });
      expect(needsSmallerCopy(clip, true)).toBe(isNeeded);
      expect(needsSmallerCopy(clip, false)).toBe(false);
    }
  });
});

describe('a video that the server would refuse as it was picked', () => {
  const cut = vi.fn<(request: VideoCutRequest) => Promise<VideoCutResult>>();
  const count = vi.fn();
  const io: SmallerCopyIO = {
    cut,
    count,
    sizeOf: () => 1,
    discard: vi.fn(),
    app: { isActive: () => true, subscribe: () => () => {} },
    now: () => 0,
    report: vi.fn(),
  };
  const make = (clip: PickedClip) =>
    makeSmallerCopy(clip, { signal: new AbortController().signal, onProgress: () => {} }, io);
  const comesOut = (bytes: number, seconds: number) =>
    cut.mockResolvedValue({ uri: 'copy.mp4', width: 1080, height: 1920, bytes, seconds });

  beforeEach(() => vi.resetAllMocks());

  const LARGE_PICTURE = clipOf(60 * MB, 60_000, { picture: IN_8K });
  const PRORES = clipOf(150 * MIB, 5000);

  it.each([
    ['8K over Wi-Fi', LARGE_PICTURE, 120 * MB],
    ['8K on mobile data', { ...LARGE_PICTURE, isMetered: true }, 45 * MB],
    ['ProRes over Wi-Fi', PRORES, 200 * MB],
  ])('goes up as a copy, also when that is the larger file: %s', async (_what, clip, maxBytes) => {
    comesOut(clip.bytes + 1, clip.clipMs / 1000);
    expect(await make(clip)).toMatchObject({ uri: 'copy.mp4', isCut: true });
    expect(cut.mock.lastCall?.[0]).toMatchObject({ sourceUri: 'picked.mov', maxBytes });
    // Nothing was made smaller.
    expect(count).not.toHaveBeenCalled();
  });

  it('counts a copy that did come out smaller', async () => {
    comesOut(30 * MB, 5);
    await make(PRORES);
    expect(count.mock.calls).toMatchObject([[{ outcome: 'made', fromBytes: 150 * MIB, toBytes: 30 * MB }]]);
  });

  it.each([
    ['8K over Wi-Fi', LARGE_PICTURE],
    ['8K on mobile data', { ...LARGE_PICTURE, isMetered: true }],
    ['ProRes over Wi-Fi', PRORES],
  ])('never goes up itself, and a shorter part is no help: %s', async (_what, clip) => {
    cut.mockRejectedValue(Object.assign(new Error('ERR_CUT'), { code: 'ERR_CUT' }));
    await expect(make(clip)).rejects.toMatchObject({ reason: 'not-copied' });
  });
});
