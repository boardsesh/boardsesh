import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';
import {
  COPY_MAX_BYTES,
  COPY_MAX_BYTES_WIFI,
  makeSmallerCopy,
  type PickedClip,
  type SmallerCopyIO,
} from '../smaller-copy';

// A cropped video. The picked file shows more than the climber chose, so it never goes up in place of the crop.

const FRAME = { width: 1080, height: 1920, fit: 'fill', focusX: 0.2, focusY: 0.5, zoom: 1.1 } as const;
/** Small enough to go up as it is, if it had no crop. */
const SIDEWAYS: PickedClip = {
  uri: 'picked.mov',
  bytes: 20_000_000,
  edit: defaultEdit(19_000),
  clipMs: 19_000,
  frame: FRAME,
};
const CROPPED: VideoCutResult = { uri: 'crop.mp4', seconds: 19, width: 1080, height: 1920, bytes: 9_000_000 };

const cut = vi.fn<(request: VideoCutRequest) => Promise<VideoCutResult>>();
const discard = vi.fn();
const report = vi.fn();
const count = vi.fn();
const sizeOf = vi.fn<(uri: string) => number | null>();
const io: SmallerCopyIO = {
  cut,
  sizeOf,
  discard,
  app: { isActive: () => true, subscribe: () => () => {} },
  now: () => 0,
  report,
  count,
};
const make = (clip: Partial<PickedClip> = {}) =>
  makeSmallerCopy({ ...SIDEWAYS, ...clip }, { signal: new AbortController().signal, onProgress: () => {} }, io);
const failsWith = (code: string) => cut.mockRejectedValue(Object.assign(new Error(code), { code }));

beforeEach(() => {
  vi.resetAllMocks();
  cut.mockResolvedValue(CROPPED);
  sizeOf.mockReturnValue(1);
});

describe('a cropped video', () => {
  it('is cut to the frame, and that file goes up', async () => {
    expect(await make()).toMatchObject({ uri: 'crop.mp4', isCut: true, clipMs: 19_000 });
    expect(cut.mock.lastCall?.[0]).toMatchObject({ sourceUri: 'picked.mov', frame: FRAME, maxBytes: COPY_MAX_BYTES });
  });

  it('may be larger over Wi-Fi', async () => {
    await make({ isMetered: false });
    expect(cut.mock.lastCall?.[0]).toMatchObject({ frame: FRAME, maxBytes: COPY_MAX_BYTES_WIFI });
  });

  it('goes up cropped, also when that file is larger than the one they picked', async () => {
    cut.mockResolvedValue({ ...CROPPED, bytes: 44_000_000 });
    expect(await make()).toMatchObject({ uri: 'crop.mp4', isCut: true });
    expect(discard).not.toHaveBeenCalled();
  });

  it.each([
    ['the cutter fails', 'ERR_CUT', 'not-cropped'],
    ['the phone is full', 'ERR_NO_SPACE', 'phone-full'],
  ])('never goes up as it was picked when %s', async (_why, code, reason) => {
    failsWith(code);
    await expect(make()).rejects.toMatchObject({ name: 'NoSmallerCopy', reason });
  });

  it('says that the file is gone when it is', async () => {
    failsWith('ERR_CUT');
    sizeOf.mockReturnValue(null);
    await expect(make()).rejects.toMatchObject({ reason: 'file-gone' });
  });

  it('is turned down, and thrown away, in any other shape than the frame', async () => {
    cut.mockResolvedValue({ ...CROPPED, width: 1920, height: 1080 });
    await expect(make()).rejects.toMatchObject({ reason: 'not-cropped' });
    expect(discard).toHaveBeenCalledWith('crop.mp4');
    expect(report).toHaveBeenCalledOnce();
  });

  it('still has to be as long as what was approved, when it comes from the climber’s own library', async () => {
    cut.mockResolvedValue({ ...CROPPED, seconds: 12 });
    await expect(make({ requireCut: true })).rejects.toMatchObject({ reason: 'wrong-length' });
  });

  it('only counts as a copy of a large video when it is one', async () => {
    await make();
    expect(count).not.toHaveBeenCalled();
    await make({ bytes: 500_000_000 });
    expect(count).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'made' }));
  });
});

it('asks for no frame without a crop, and then the picked file may go up', async () => {
  failsWith('ERR_CUT');
  expect(await make({ frame: null })).toMatchObject({ uri: 'picked.mov', isCut: false });
  expect(cut.mock.lastCall?.[0]).not.toHaveProperty('frame');
});
