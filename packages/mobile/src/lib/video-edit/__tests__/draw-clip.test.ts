import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addSticker, changeSticker, defaultEdit, newSticker, type VideoEdit } from '@boardsesh/video-edit';

const { phone } = vi.hoisted(() => ({
  phone: {
    /** Files that are on the phone right now. */
    files: new Set<string>(),
    pictures: [] as number[],
    cuts: [] as { request: unknown; signal?: AbortSignal; onProgress?: (done: number) => void }[],
    /** What happens while a picture is taken, and while the video is made. */
    onPicture: (_count: number) => {},
    cut: null as (() => Promise<unknown>) | null,
    generation: 1,
    listeners: new Set<() => void>(),
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  isVideoEditAvailable: () => true,
  snapshotView: async (_view: unknown, { width }: { width: number }) => {
    phone.pictures.push(width);
    const uri = `sticker-${phone.pictures.length}.png`;
    phone.files.add(uri);
    phone.onPicture(phone.pictures.length);
    return { uri, width, height: width };
  },
  cutVideo: async (
    request: { startSeconds: number; endSeconds: number; opening?: { seconds: number } },
    options: Partial<(typeof phone.cuts)[number]>,
  ) => {
    phone.cuts.push({ request, ...options });
    await phone.cut?.();
    phone.files.add('copy.mp4');
    return { uri: 'copy.mp4', seconds: request.endSeconds - request.startSeconds + (request.opening?.seconds ?? 0) };
  },
}));
// Every view is drawn right away here. take-picture.test.ts has the wait.
vi.mock('react-native-reanimated', () => ({
  runOnUI: (worklet: () => void) => worklet,
  runOnJS: (callback: () => void) => callback,
}));
vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frame());
vi.mock('../../auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.listeners.add(listener);
    return () => phone.listeners.delete(listener);
  },
}));
vi.mock('../../temporary-share-image', () => ({ releaseClip: (uri: string) => void phone.files.delete(uri) }));

import { drawClip, type DrawClipRequest } from '../draw-clip';

const PORTRAIT = 9 / 16;
/** Seconds 5 to 15 of 19, with two stickers. */
const EDIT: VideoEdit = [
  newSticker('sent', { kind: 'attempts', tries: 6 }),
  newSticker('board', { kind: 'board' }),
].reduce(addSticker, { ...defaultEdit(19_000), trim: { startMs: 5_000, endMs: 15_000 }, muted: true });
const stands = (width: number, height = width) => ({ view: { current: null }, width, height });
const STANDING = { sent: stands(270, 66), board: stands(168, 240) };
const make = (changes: Partial<DrawClipRequest> = {}) =>
  drawClip({
    sourceUri: 'try.mov',
    edit: EDIT,
    aspect: PORTRAIT,
    generation: 1,
    waitForStickers: async () => STANDING,
    signal: new AbortController().signal,
    onProgress: () => {},
    ...changes,
  });
const switchAccount = () => {
  phone.generation = 2;
  phone.listeners.forEach((listener) => listener());
};

beforeEach(() => {
  phone.listeners.clear();
  phone.files.clear();
  Object.assign(phone, { pictures: [], cuts: [], onPicture: () => {}, cut: null, generation: 1 });
});

describe('the copy for Instagram', () => {
  it('has every sticker in it, on top of what is kept of the video', async () => {
    const onProgress = vi.fn();
    expect(await make({ onProgress })).toMatchObject({ uri: 'copy.mp4', seconds: 10 });
    // As large as they are in a frame of 1080 wide: twice the design frame.
    expect(phone.pictures).toEqual([540, 336]);
    expect(phone.cuts[0].request).toEqual({
      sourceUri: 'try.mov',
      startSeconds: 5,
      endSeconds: 15,
      muted: true,
      maxBytes: 45_000_000,
      frame: { width: 1080, height: 1920, fit: 'fill', focusX: 0.5, focusY: 0.5 },
      layers: [
        {
          imageUri: 'sticker-1.png',
          centerX: 0.5,
          centerY: 0.56,
          width: 0.5,
          rotationDegrees: 0,
          startSeconds: expect.closeTo(7),
          endSeconds: null,
        },
        {
          imageUri: 'sticker-2.png',
          centerX: 0.22,
          centerY: 0.3,
          width: expect.closeTo(168 / 540),
          rotationDegrees: 0,
          startSeconds: 0,
          endSeconds: null,
        },
      ],
    });
    phone.cuts[0].onProgress?.(0.5);
    expect(onProgress).toHaveBeenCalledWith(0.5);
  });

  it('leaves only the video behind', async () => {
    await make();
    expect([...phone.files]).toEqual(['copy.mp4']);
    expect(phone.listeners.size).toBe(0);
  });

  it('starts with the board when that goes before the video, as wide as the frame', async () => {
    const edit = changeSticker(EDIT, 'board', { show: 'before', beforeMs: 3_000 });
    const card = { ...STANDING, board: stands(540, 960) };
    expect(await make({ edit, waitForStickers: async () => card })).toMatchObject({ seconds: 13 });
    expect(phone.pictures).toEqual([540, 1080]);
    expect(phone.cuts[0].request).toMatchObject({
      startSeconds: 5,
      endSeconds: 15,
      layers: [{ imageUri: 'sticker-1.png', startSeconds: expect.closeTo(7) }],
      opening: { imageUri: 'sticker-2.png', seconds: 3 },
    });
    expect([...phone.files]).toEqual(['copy.mp4']);
    phone.cut = () => Promise.reject(new Error('ERR_CUT'));
    await expect(make({ edit, waitForStickers: async () => card })).rejects.toThrow('ERR_CUT');
    expect([...phone.files]).toEqual(['copy.mp4']);
  });

  it('never asks for a picture larger than the phone can make', async () => {
    const tall = { ...STANDING, sent: stands(270, 5_400) };
    await make({ waitForStickers: async () => tall });
    expect(phone.pictures[0]).toBe(204);
    // The height the phone makes of it. With 205 it would be 4100, and the phone says no.
    expect(Math.round((204 * 5_400) / 270)).toBeLessThanOrEqual(4096);
  });

  it('fails when a sticker never gets ready, before anything is made', async () => {
    const broken = new Error('A sticker did not get ready');
    await expect(make({ waitForStickers: () => Promise.reject(broken) })).rejects.toBe(broken);
    await expect(make({ waitForStickers: async () => ({ sent: STANDING.sent }) })).rejects.toThrow('board');
    expect([phone.files.size, phone.cuts.length, phone.listeners.size]).toEqual([0, 0, 0]);
  });

  it('leaves nothing behind when the video can not be made', async () => {
    phone.cut = () => Promise.reject(new Error('ERR_FRAME'));
    await expect(make()).rejects.toThrow('ERR_FRAME');
    expect([phone.files.size, phone.listeners.size]).toEqual([0, 0]);
  });
});

describe.each([
  ['Cancel', (controller: AbortController) => controller.abort()],
  ['another account', () => switchAccount()],
])('%s', (_who, stop) => {
  const cancelled = { code: 'ERR_CANCELLED' };

  it('before it starts', async () => {
    const controller = new AbortController();
    stop(controller);
    const waitForStickers = vi.fn();
    await expect(make({ signal: controller.signal, waitForStickers })).rejects.toMatchObject(cancelled);
    expect(waitForStickers).not.toHaveBeenCalled();
  });

  it('between two pictures', async () => {
    const controller = new AbortController();
    phone.onPicture = () => stop(controller);
    await expect(make({ signal: controller.signal })).rejects.toMatchObject(cancelled);
    expect([phone.pictures.length, phone.cuts.length, phone.files.size]).toEqual([1, 0, 0]);
  });

  it('while the video is being made, also when that is finished in the same moment', async () => {
    const controller = new AbortController();
    phone.cut = async () => stop(controller);
    await expect(make({ signal: controller.signal })).rejects.toMatchObject(cancelled);
    // The cutter heard it, and the copy it made anyway is gone.
    expect(phone.cuts[0].signal?.aborted).toBe(true);
    expect([phone.files.size, phone.listeners.size]).toEqual([0, 0]);
  });
});
