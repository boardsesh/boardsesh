import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from 'fast-png';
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
}));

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

beforeEach(() => {
  vi.resetAllMocks();
  phone.platform.OS = 'ios';
  phone.open.mockReturnValue(player);
  phone.generate.mockResolvedValue([phone.still]);
  phone.manipulate.mockReturnValue({ renderAsync: phone.render, release: phone.releaseContext });
  phone.render.mockResolvedValue({ saveAsync: phone.save, release: phone.releaseImage });
  phone.save.mockResolvedValue({ uri: savedPng });
  phone.bytes.mockResolvedValue(encode({ width: 1, height: 2, channels: 4, data: standardPixels }));
});

describe('videoGridFrame', () => {
  it('seeks once and uses the same upright frame for the preview and the RGBA pixels', async () => {
    const frame = await videoGridFrame(video, 0.25);
    expect(phone.open).toHaveBeenCalledWith(video);
    expect(phone.generate).toHaveBeenCalledExactlyOnceWith([6.125], { maxWidth: 1280, maxHeight: 1280 });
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
    const frame = await videoGridFrame(video, 1);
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

  it.each([-1, Number.NaN, Infinity, 1.01])('rejects an invalid fraction of %s before opening a player', async (at) => {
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
