import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from 'fast-png';
import { frameLights } from '../frame-lights';
import { findBoardFrame } from '../board-video';
import type { LitHoldTarget } from '../lit-targets';
import { videoGridFrame } from '../video-grid-frame';

const phone = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  open: vi.fn(),
  generate: vi.fn(),
  releasePlayer: vi.fn(),
  still: { width: 1, height: 2, release: vi.fn() },
  manipulate: vi.fn(),
  render: vi.fn(),
  releaseContext: vi.fn(),
  save: vi.fn(),
  releaseImage: vi.fn(),
  bytes: vi.fn(),
  remove: vi.fn(),
  align: vi.fn(),
  scan: vi.fn(),
}));

vi.mock('../auto-line-up', () => ({ autoLineUp: phone.align }));
vi.mock('../scan-line-up', () => ({ scanLineUp: phone.scan }));
vi.mock('react-native', () => ({ Platform: phone.platform }));
vi.mock('expo-video', () => ({ createVideoPlayer: phone.open }));
vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: phone.manipulate },
  SaveFormat: { PNG: 'png' },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    bytes = phone.bytes;
    delete = () => phone.remove(this.uri);
  },
}));

const video = 'file:///cache/clip.mov';
const savedPng = 'file:///cache/still.png';
const player = {
  status: 'readyToPlay',
  duration: 24.5,
  addListener: () => ({ remove: () => {} }),
  generateThumbnailsAsync: phone.generate,
  release: phone.releasePlayer,
};
const standardPixels = new Uint8Array([11, 12, 17, 255, 39, 44, 128, 245]);

function lights(...scores: number[]) {
  return scores.map((score, holdId) => ({ score, holdId }));
}

beforeEach(() => {
  vi.resetAllMocks();
  phone.scan.mockReturnValue(lights(0.9, 0.8, 0.9, 0.85));
  phone.platform.OS = 'ios';
  phone.open.mockReturnValue(player);
  phone.generate.mockResolvedValue([phone.still]);
  phone.manipulate.mockReturnValue({ renderAsync: phone.render, release: phone.releaseContext });
  phone.render.mockResolvedValue({ saveAsync: phone.save, release: phone.releaseImage });
  phone.save.mockResolvedValue({ uri: savedPng });
  phone.bytes.mockResolvedValue(encode({ width: 1, height: 2, channels: 4, data: standardPixels }));
});

describe('choosing the clearest frame', () => {
  const corners = [
    [0.1, 0.2],
    [0.9, 0.2],
    [0.9, 1.4],
    [0.1, 1.4],
  ];
  const lineUp = { board: corners, frame: corners };
  const target = { generation: 1, board: { config: { boardName: 'kilter', layoutId: 1 } } } as LitHoldTarget;
  const homewall = { generation: 1, board: { config: { boardName: 'kilter', layoutId: 8 } } } as LitHoldTarget;
  const guess = { lineUp, score: 0.7, confident: true };

  it('can read an opening title with no grid and keeps the thumbnail alive through recognition', async () => {
    const title = { ...phone.still, release: vi.fn() };
    phone.generate.mockResolvedValueOnce([title]);
    phone.align.mockResolvedValue(null);
    const pending = Promise.withResolvers<void>();
    const inspect = vi.fn(() => pending.promise);
    const signal = new AbortController().signal;
    expect(await findBoardFrame(video, target, signal, undefined, false, inspect)).toBeNull();
    expect(phone.generate.mock.calls[0][0]).toEqual([0]);
    expect(inspect).toHaveBeenCalledExactlyOnceWith(title);
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
    expect(title.release).not.toHaveBeenCalled();
    pending.resolve();
    await vi.waitFor(() => expect(title.release).toHaveBeenCalledOnce());
  });

  it('reads a pinned time and keeps the selected grid even when recognition fails', async () => {
    const title = { ...phone.still, release: vi.fn() };
    phone.generate.mockResolvedValueOnce([title]);
    phone.align.mockResolvedValue(guess);
    const inspect = vi.fn().mockRejectedValue(new Error('No reader'));
    const best = await findBoardFrame(video, target, new AbortController().signal, 9, false, inspect);
    expect(phone.generate.mock.calls.map(([[at]]) => at)).toEqual([9, 9]);
    expect(title.release).toHaveBeenCalledOnce();
    expect(best?.atSeconds).toBe(9);
    expect(best?.frame.still).toBe(phone.still);
    best?.frame.still.release();
  });

  it('checks sharp moments first and stops at a confident lit grid, keeping its exact pixels and time', async () => {
    const stills = [0, 3.91, 12.72, 22.55, 3.91, 12.72].map((actualTime) => ({
      ...phone.still,
      width: 2,
      actualTime,
      release: vi.fn(),
    }));
    stills.forEach((still) => phone.generate.mockResolvedValueOnce([still]));
    const picture = (green: number) => {
      const data = new Uint8Array(16);
      data[13] = green;
      return encode({ width: 2, height: 2, channels: 4, data });
    };
    phone.bytes
      .mockResolvedValue(picture(0))
      .mockResolvedValueOnce(picture(0))
      .mockResolvedValueOnce(picture(200))
      .mockResolvedValueOnce(picture(21))
      .mockResolvedValueOnce(picture(0));
    phone.align.mockResolvedValueOnce({ ...guess, score: 0.95, confident: false }).mockResolvedValueOnce(guess);
    const { signal } = new AbortController();
    const best = await findBoardFrame(video, target, signal);
    expect(phone.open).toHaveBeenCalledExactlyOnceWith(video);
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
    const end = player.duration - 1 / 30;
    expect(phone.generate.mock.calls.map(([[at]]) => at)).toEqual([
      0,
      end * 0.16,
      end * 0.52,
      end * 0.92,
      end * 0.16,
      end * 0.52,
    ]);
    expect(phone.generate.mock.calls.map(([, size]) => size.maxWidth)).toEqual([192, 192, 192, 192, 1280, 1280]);
    expect(best).toMatchObject({ ...guess, atSeconds: 12.72 });
    expect(best?.frame).toBe(phone.align.mock.calls[1][0]);
    expect(best?.frame.still).toBe(stills[5]);
    expect(stills.map(({ release }) => release.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(phone.remove).toHaveBeenCalledTimes(6);
    best?.frame.still.release();
  });

  it('reuses the winning scan only for the same still, layout and corners', async () => {
    phone.align.mockResolvedValue(guess);
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(phone.scan).toHaveBeenCalledOnce();
    const { frame, lineUp: accepted } = best!;
    const copy = structuredClone(accepted);
    expect(frameLights(frame, target, copy)).toEqual(lights(0.9, 0.8, 0.9, 0.85));
    expect(phone.scan).toHaveBeenCalledOnce();
    copy.frame[0] = [0.12, 0.2];
    frameLights(frame, target, copy);
    frameLights(frame, { ...target }, copy);
    frameLights({ ...frame }, target, copy);
    expect(phone.scan).toHaveBeenCalledTimes(4);
    frame.still.release();
  });

  it('keeps searching past an unlit board and a marginal scan for a fourth light', async () => {
    phone.align.mockResolvedValue(guess);
    phone.scan.mockReturnValueOnce([]).mockReturnValueOnce(lights(0.9, 0.7, 0.1));
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(phone.scan).toHaveBeenCalledTimes(3);
    expect(best?.frame).toBe(phone.scan.mock.calls[2][0]);
    expect(best?.atSeconds).toBe((player.duration - 1 / 30) * 0.52);
    expect(phone.still.release).toHaveBeenCalledTimes(6);
    best?.frame.still.release();
  });

  it.each([false, true])('prefers a pair to an unlit frame only with history (%s)', async (allowPair) => {
    phone.align.mockResolvedValue(guess).mockResolvedValueOnce({ ...guess, score: 0.95 });
    phone.scan.mockReturnValue([]).mockReturnValueOnce([]).mockReturnValueOnce(lights(0.9, 0.87));
    const best = await findBoardFrame(video, target, new AbortController().signal, undefined, allowPair);
    expect(best?.frame).toBe(phone.scan.mock.calls[allowPair ? 1 : 0][0]);
    best?.frame.still.release();
  });

  it('shows the lit moment for review when only the unlit moments have a confident grid', async () => {
    phone.align
      .mockResolvedValue(guess)
      .mockResolvedValueOnce(guess)
      .mockResolvedValueOnce({ ...guess, confident: false });
    phone.scan
      .mockReturnValue([])
      .mockReturnValueOnce([])
      .mockReturnValueOnce(lights(0.9, 0.65, 0.1));
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(best?.frame).toBe(phone.scan.mock.calls[1][0]);
    expect(best?.confident).toBe(false);
    expect(phone.still.release).toHaveBeenCalledTimes(7);
    best?.frame.still.release();
  });

  it('uses the strongest clear grid without pooling isolated reflections across frames', async () => {
    phone.align.mockResolvedValue({ ...guess, score: 0.5 }).mockResolvedValueOnce(guess);
    phone.scan
      .mockImplementationOnce(() => {
        throw new Error('unreadable lights');
      })
      .mockReturnValueOnce(lights(0.9, 0.8))
      .mockReturnValueOnce(lights(0, 0, 0.9, 0.8))
      .mockReturnValueOnce([]);
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(phone.scan).toHaveBeenCalledTimes(4);
    expect(best).toMatchObject({ atSeconds: 0, score: 0.7 });
    best?.frame.still.release();
  });

  it('confirms a hidden Homewall light without replacing the frame or carrying it through a grid edit', async () => {
    const base = lights(0.9, 0.95, 0.82, 0.91, 0.01);
    phone.align
      .mockResolvedValue({ ...guess, confident: false })
      .mockResolvedValueOnce({ ...guess, score: 0.9, confident: false });
    phone.scan
      .mockReturnValue(base)
      .mockReturnValueOnce(base)
      .mockReturnValueOnce(lights(0.85, 0.9, 0.9, 0.9, 0.87))
      .mockReturnValueOnce(lights(0.85, 0.95, 0.95, 0.9, 0.91));
    const best = await findBoardFrame(video, homewall, new AbortController().signal);
    expect(best).toMatchObject({ atSeconds: 0, confident: false, score: 0.9 });
    const { frame, lineUp: accepted } = best!;
    expect(frameLights(frame, homewall, structuredClone(accepted))).toEqual([
      ...base.slice(0, 4),
      { holdId: 4, score: 0.7 },
    ]);
    expect(phone.generate).toHaveBeenCalledTimes(8);
    expect(phone.scan).toHaveBeenCalledTimes(4);
    expect(phone.still.release).toHaveBeenCalledTimes(7);
    const changed = structuredClone(accepted);
    changed.frame[0] = [0.12, 0.2];
    expect(frameLights(frame, homewall, changed)).toEqual(base);
    frame.still.release();
  });

  it('does not double-count nearby seeks returning the same Homewall moment', async () => {
    const base = lights(0.91, 0.91, 0.91, 0.91, 0.1);
    phone.generate.mockResolvedValue([{ ...phone.still, actualTime: 4.5 }]);
    phone.align.mockResolvedValue({ ...guess, confident: false });
    phone.scan.mockReturnValueOnce(base).mockReturnValue(lights(0.9, 0.9, 0.9, 0.9, 0.9));
    const best = await findBoardFrame(video, homewall, new AbortController().signal);
    expect(frameLights(best!.frame, homewall, best!.lineUp)).toEqual(base);
    best!.frame.still.release();
  });

  it('skips lower-ranked scans once a confident Homewall grid has enough lights', async () => {
    phone.align.mockResolvedValueOnce(guess).mockResolvedValue({ ...guess, confident: false });
    phone.scan.mockReturnValue(lights(0.91, 0.91, 0.91));
    const best = await findBoardFrame(video, homewall, new AbortController().signal);
    expect(best?.confident).toBe(true);
    expect(phone.align).toHaveBeenCalledTimes(4);
    expect(phone.scan).toHaveBeenCalledOnce();
    best?.frame.still.release();
  });

  it('lets a scrub queued while scoring the winning moment cancel the scan', async () => {
    const controller = new AbortController();
    phone.align.mockResolvedValue(guess);
    phone.scan.mockImplementationOnce(() => {
      setTimeout(() => controller.abort(), 0);
      return lights(0.9, 0.9, 0.9, 0.9);
    });
    expect(await findBoardFrame(video, target, controller.signal)).toBeNull();
    expect(phone.generate).toHaveBeenCalledTimes(5);
    expect(phone.still.release).toHaveBeenCalledTimes(5);
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
  });

  it.each([
    ['Original', target],
    ['Homewall', homewall],
  ] as const)('scans only the pinned %s moment even when the system decodes a nearby frame', async (_, board) => {
    const pinned = lights(0.9, 0.9, 0.9, 0.9, 0.01);
    phone.generate.mockResolvedValue([{ ...phone.still, actualTime: 3.004 }]);
    phone.align.mockResolvedValue({ ...guess, confident: false });
    phone.scan.mockReturnValueOnce(pinned);
    const best = await findBoardFrame(video, board, new AbortController().signal, 3);
    expect(phone.generate).toHaveBeenCalledExactlyOnceWith([3], expect.anything());
    expect(phone.scan).not.toHaveBeenCalled();
    expect(best).toMatchObject({ lineUp, atSeconds: 3, confident: false });
    expect(frameLights(best!.frame, board, best!.lineUp)).toEqual(pinned);
    expect(phone.scan).toHaveBeenCalledOnce();
    best!.frame.still.release();
  });

  it('can still suggest a grid when the opening frame is unreadable and another is impossible', async () => {
    phone.generate.mockRejectedValueOnce(new Error('missing'));
    phone.align
      .mockResolvedValueOnce({ ...guess, lineUp: { board: corners, frame: [] } })
      .mockResolvedValueOnce({ ...guess, confident: false })
      .mockResolvedValueOnce(null);
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(best?.confident).toBe(false);
    expect(best?.atSeconds).toBe(phone.generate.mock.calls[5][0][0]);
    expect(phone.still.release).toHaveBeenCalledTimes(6);
    best?.frame.still.release();
  });

  it('stops between moments and frees the current winner when the user takes over', async () => {
    const controller = new AbortController();
    phone.align.mockResolvedValueOnce({ ...guess, confident: false }).mockImplementationOnce(() => {
      controller.abort();
      return guess;
    });
    expect(await findBoardFrame(video, target, controller.signal)).toBeNull();
    expect(phone.generate).toHaveBeenCalledTimes(6);
    expect(phone.still.release).toHaveBeenCalledTimes(6);
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
    expect(await findBoardFrame(video, target, controller.signal)).toBeNull();
    expect(phone.open).toHaveBeenCalledOnce();
  });

  it('releases the current thumbnail if a scrub interrupted the comparison', async () => {
    const controller = new AbortController();
    phone.generate.mockImplementationOnce(() => {
      controller.abort();
      return [phone.still];
    });
    expect(await findBoardFrame(video, target, controller.signal)).toBeNull();
    expect(phone.generate).toHaveBeenCalledOnce();
    expect(phone.still.release).toHaveBeenCalledOnce();
    expect(phone.align).not.toHaveBeenCalled();
  });

  it('retains the strongest editable grid when the device cannot make small previews', async () => {
    const stills = [0, 3.9, 12.7, 22.5].map((actualTime) => ({ ...phone.still, actualTime, release: vi.fn() }));
    for (let index = 0; index < stills.length; index++) {
      phone.generate.mockRejectedValueOnce(new Error('no preview'));
    }
    for (const [index, score] of [0.1, 0.8, 0.6, 0.2].entries()) {
      phone.generate.mockResolvedValueOnce([stills[index]]);
      phone.align.mockResolvedValueOnce({ ...guess, score, confident: false });
    }
    const best = await findBoardFrame(video, target, new AbortController().signal);
    expect(best?.frame.still).toBe(stills[1]);
    expect(phone.scan).toHaveBeenCalledTimes(2);
    expect(best).toMatchObject({ confident: false, score: 0.8, atSeconds: 3.9 });
    expect(stills.map(({ release }) => release.mock.calls.length)).toEqual([1, 0, 1, 1]);
    best?.frame.still.release();
  });

  it('checks a single-frame clip once and declines weak or missing geometry', async () => {
    phone.open.mockReturnValue({ ...player, duration: 0.02 });
    phone.align.mockResolvedValue({ ...guess, score: Number.NaN });
    expect(await findBoardFrame(video, target, new AbortController().signal)).toBeNull();
    expect(phone.generate).toHaveBeenCalledOnce();
    expect(phone.still.release).toHaveBeenCalledOnce();
  });
});

describe('videoGridFrame', () => {
  it('seeks once and uses the same upright frame for the preview and the RGBA pixels', async () => {
    const frame = await videoGridFrame(video, 4);
    expect(phone.open).toHaveBeenCalledWith(video);
    expect(phone.generate).toHaveBeenCalledExactlyOnceWith([4], { maxWidth: 1280, maxHeight: 1280 });
    expect(phone.manipulate).toHaveBeenCalledWith(phone.still);
    expect(phone.save).toHaveBeenCalledWith({ format: 'png' });
    expect(frame.still).toBe(phone.still);
    expect([frame.width, frame.height]).toEqual([1, 2]);
    expect(frame.data).toEqual(new Uint8ClampedArray(standardPixels));
    expect(phone.remove).toHaveBeenCalledExactlyOnceWith(savedPng);
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
    expect(phone.releaseContext).toHaveBeenCalledOnce();
    expect(phone.releaseImage).toHaveBeenCalledOnce();
    expect(phone.still.release).not.toHaveBeenCalled();
    frame.still.release();
    expect(phone.still.release).toHaveBeenCalledOnce();
  });

  it('adds opaque alpha for RGB and keeps the last frame inside the clip', async () => {
    const rgb = new Uint8Array([1, 2, 3, 45, 67, 89]);
    phone.bytes.mockResolvedValue(encode({ width: 1, height: 2, channels: 3, data: rgb }));
    const frame = await videoGridFrame(video, 30);
    expect(phone.generate.mock.calls[0][0][0]).toBeLessThan(player.duration);
    expect(phone.generate.mock.calls[0][0][0]).toBeGreaterThan(player.duration - 0.1);
    expect(frame.data).toEqual(new Uint8ClampedArray([1, 2, 3, 255, 45, 67, 89, 255]));
    frame.still.release();
  });

  it('preserves each channel of a 16-bit PNG at 8-bit precision', async () => {
    const rgba = new Uint16Array([0, 257, 514, 65535, 65535, 32768, 0, 65535]);
    phone.bytes.mockResolvedValue(encode({ width: 1, height: 2, depth: 16, channels: 4, data: rgba }));
    const frame = await videoGridFrame(video, 0);
    expect(frame.data).toEqual(new Uint8ClampedArray([0, 1, 2, 255, 255, 128, 0, 255]));
    frame.still.release();
  });

  it.each([
    'content://media/picker/0/com.android.providers.media.photopicker/media/18',
    'content://media/picker_get_content/10/com.android.providers.media.photopicker/media/18',
    'content://media/external_primary/video/media/7',
    'content://com.android.providers.media.documents/document/video%3A18',
    'content://com.android.externalstorage.documents/document/primary%3AMovies%2Fa.mp4',
    'content://com.android.providers.downloads.documents/document/7',
  ])('opens a local Android library link %s and deletes only the private PNG', async (uri) => {
    phone.platform.OS = 'android';
    const frame = await videoGridFrame(uri, 0.5);
    expect(phone.open).toHaveBeenCalledWith(uri);
    expect(phone.remove).toHaveBeenCalledExactlyOnceWith(savedPng);
    frame.still.release();
  });

  it.each([
    'https://example.com/clip.mov',
    'file://example.com/clip.mov',
    'content://media/123',
    'content://media/picker/0/com.google.android.apps.photos.cloudpicker/media/18',
    'content://com.google.android.apps.docs.storage/document/acc%3D1',
    'content://media/external/images/media/7',
    'ph://cloud-link',
    'clip.mov',
  ])('rejects %s before opening a player', async (uri) => {
    phone.platform.OS = 'android';
    await expect(videoGridFrame(uri, 0.5)).rejects.toThrow();
    expect(phone.open).not.toHaveBeenCalled();
  });

  it('accepts only files on iOS', async () => {
    await expect(videoGridFrame('content://media/external_primary/video/media/7', 0.5)).rejects.toThrow();
    expect(phone.open).not.toHaveBeenCalled();
  });

  it.each([-1, Number.NaN, Infinity])('rejects an invalid time of %s before opening a player', async (at) => {
    await expect(videoGridFrame(video, at)).rejects.toThrow();
    expect(phone.open).not.toHaveBeenCalled();
  });

  it.each([0, Number.NaN, Infinity])('releases an unreadable clip with duration %s', async (duration) => {
    phone.open.mockReturnValue({ ...player, duration });
    await expect(videoGridFrame(video, 0.5)).rejects.toThrow();
    expect(phone.generate).not.toHaveBeenCalled();
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
  });

  it('does not try to render a missing frame', async () => {
    phone.generate.mockResolvedValue([]);
    await expect(videoGridFrame(video, 0.5)).rejects.toThrow();
    expect(phone.releasePlayer).toHaveBeenCalledOnce();
    expect(phone.manipulate).not.toHaveBeenCalled();
  });

  it('releases a thumbnail if the device ignored the pixel limit', async () => {
    phone.generate.mockResolvedValue([{ ...phone.still, height: 3840 }]);
    await expect(videoGridFrame(video, 0.5)).rejects.toThrow();
    expect(phone.still.release).toHaveBeenCalledOnce();
    expect(phone.manipulate).not.toHaveBeenCalled();
  });

  it.each(['render', 'save', 'read', 'decode', 'size', 'delete'])(
    'releases everything it acquired on %s failure without exposing the file name',
    async (stage) => {
      const failure = new Error('Failure reading ' + savedPng);
      if (stage === 'render') {
        phone.render.mockRejectedValue(failure);
      }
      if (stage === 'save') {
        phone.save.mockRejectedValue(failure);
      }
      if (stage === 'read') {
        phone.bytes.mockRejectedValue(failure);
      }
      if (stage === 'decode') {
        phone.bytes.mockResolvedValue(new Uint8Array(3));
      }
      if (stage === 'size') {
        phone.bytes.mockResolvedValue(encode({ width: 2, height: 1, data: standardPixels }));
      }
      if (stage === 'delete') {
        phone.remove.mockImplementation(() => {
          throw failure;
        });
      }
      await expect(videoGridFrame(video, 0.5)).rejects.toThrow('Could not read the video frame.');
      expect(phone.releasePlayer).toHaveBeenCalledOnce();
      expect(phone.still.release).toHaveBeenCalledOnce();
      expect(phone.releaseContext).toHaveBeenCalledOnce();
      expect(phone.releaseImage).toHaveBeenCalledTimes(stage === 'render' ? 0 : 1);
      if (stage === 'render' || stage === 'save') {
        expect(phone.remove).not.toHaveBeenCalled();
      } else {
        expect(phone.remove).toHaveBeenCalledExactlyOnceWith(savedPng);
      }
    },
  );
});
