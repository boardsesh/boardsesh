import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PairRequest, PairSide } from '../../../modules/video-cut/src/pair';

type Progress = { id: string; fraction: number };

const linked = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => (name === 'BoardseshVideoCut' ? linked.current : null),
}));
vi.mock('react-native', () => ({ findNodeHandle: () => null }));

const WHOLE = { left: 0, top: 0, width: 1, height: 1 };
const side: PairSide = {
  sourceUri: 'file:///cache/a.mp4',
  crop: WHOLE,
  frame: WHOLE,
  clip: WHOLE,
  flipped: false,
  segments: [
    { at: 0, seconds: 1, from: 3, to: 3 },
    { at: 1, seconds: 2, from: 3, to: 5 },
  ],
};
const request: PairRequest = { width: 1080, height: 1920, seconds: 3, sides: [side, side], layers: [] };
const layer = {
  imageUri: 'file:///cache/a.png',
  centerX: 0.5,
  centerY: 0.5,
  width: 1,
  rotationDegrees: 0,
  startSeconds: 0,
  endSeconds: null,
};
const written = { uri: 'file:///cache/video-cut/pair.mp4', seconds: 3, width: 1080, height: 1920, bytes: 10 };

function createNative() {
  const listeners = new Set<(event: Progress) => void>();
  let settle = { finish: (_cut: typeof written) => {}, fail: (_failure: unknown) => {} };
  return {
    listeners,
    emit: (event: Progress) => listeners.forEach((listener) => listener(event)),
    finish: () => settle.finish(written),
    fail: (code: string) => settle.fail(Object.assign(new Error(code), { code })),
    module: {
      reserveCut: vi.fn(() => 'pair-1'),
      cut: vi.fn(),
      edit: vi.fn(),
      snapshotView: vi.fn(),
      composePair: vi.fn(
        (_id: string, _request: PairRequest) =>
          new Promise<typeof written>((finish, fail) => {
            settle = { finish, fail };
          }),
      ),
      cancelCut: vi.fn((_id: string) => settle.fail(Object.assign(new Error('stopped'), { code: 'ERR_CANCELLED' }))),
      saveVideo: vi.fn(async (_uri: string) => {}),
      addListener: vi.fn((_event: string, listener: (event: Progress) => void) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      }),
    },
  };
}

async function load(native: unknown) {
  linked.current = native;
  vi.resetModules();
  return import('../../../modules/video-cut/src/pair');
}

let native: ReturnType<typeof createNative>;
beforeEach(() => {
  native = createNative();
});

describe('a build that cannot make one video of two', () => {
  it('says so, and rejects', async () => {
    const { composePair: _none, saveVideo: _no, ...today } = native.module;
    for (const module of [null, today]) {
      const pair = await load(module);
      expect(pair.isPairExportAvailable()).toBe(false);
      expect(pair.canSaveVideo()).toBe(false);
      await expect(pair.composePair(request)).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
      await expect(pair.saveVideo('file:///a.mp4')).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    }
  });
});

describe('composePair', () => {
  it('is there on a build with all of it', async () => {
    const pair = await load(native.module);
    expect(pair.isPairExportAvailable()).toBe(true);
    expect(pair.canSaveVideo()).toBe(true);
  });

  it('hands over the request, tells only its own progress, and cleans up', async () => {
    const { composePair } = await load(native.module);
    const told: number[] = [];
    const made = composePair(request, { onProgress: (fraction) => told.push(fraction) });
    expect(native.module.composePair).toHaveBeenCalledWith('pair-1', request);
    native.emit({ id: 'another', fraction: 0.9 });
    [0.2, 0.1, 0.5, 1.2].forEach((fraction) => native.emit({ id: 'pair-1', fraction }));
    native.finish();
    await expect(made).resolves.toEqual(written);
    expect(told).toEqual([0.2, 0.5, 1]);
    expect(native.listeners.size).toBe(0);
  });

  it('stops when it is not wanted any more, also before it began', async () => {
    const { composePair } = await load(native.module);
    const stopping = new AbortController();
    const made = composePair(request, { signal: stopping.signal });
    stopping.abort();
    await expect(made).rejects.toMatchObject({ code: 'ERR_CANCELLED' });
    expect(native.module.cancelCut).toHaveBeenCalledWith('pair-1');
    await expect(composePair(request, { signal: stopping.signal })).rejects.toMatchObject({ code: 'ERR_CANCELLED' });
    expect(native.module.composePair).toHaveBeenCalledTimes(1);
  });

  it('takes two keyframes at one moment, and none at all', async () => {
    const { composePair } = await load(native.module);
    const still = { at: 1, opacity: 1, x: 0, y: 0, scale: 1, turn: 0 };
    for (const keyframes of [[still, { ...still, x: 0.2 }], []]) {
      const made = composePair({ ...request, sides: [side, { ...side, keyframes }] });
      native.finish();
      await expect(made).resolves.toEqual(written);
    }
  });

  it('passes on why the phone failed', async () => {
    const { composePair } = await load(native.module);
    for (const code of ['ERR_NO_SPACE', 'ERR_UNSUPPORTED']) {
      const made = composePair(request);
      native.fail(code);
      await expect(made).rejects.toMatchObject({ code });
    }
  });

  it('refuses what makes no sense before the phone starts', async () => {
    const { composePair } = await load(native.module);
    const withSide = (changes: Partial<PairSide>): PairRequest => ({
      ...request,
      sides: [side, { ...side, ...changes }],
    });
    const [hold, play] = side.segments;
    const still = { at: 1, opacity: 1, x: 0, y: 0, scale: 1, turn: 0 };
    const refused: [string, PairRequest][] = [
      ['ERR_FRAME', { ...request, width: 1081 }],
      ['ERR_RANGE', { ...request, seconds: 181 }],
      ['ERR_RANGE', { ...request, seconds: Number.NaN }],
      ['ERR_LAYER', { ...request, layers: Array.from({ length: 65 }, () => layer) }],
      ['ERR_FRAME', withSide({ clip: { ...WHOLE, width: 0 } })],
      ['ERR_FRAME', withSide({ frame: { ...WHOLE, left: Number.NaN } })],
      ['ERR_FRAME', withSide({ keyframes: [{ at: 0, opacity: 1, x: 0, y: 0, scale: 0, turn: 0 }] })],
      ['ERR_FRAME', withSide({ keyframes: [{ ...still, opacity: 1.1 }] })],
      ['ERR_FRAME', withSide({ keyframes: [{ ...still, opacity: -0.1 }] })],
      ['ERR_FRAME', withSide({ keyframes: [still, { ...still, at: 0.5 }] })],
      ['ERR_LAYER', { ...request, layers: [{ ...layer, centerX: Number.NaN }] }],
      ['ERR_RANGE', withSide({ segments: [] })],
      ['ERR_RANGE', withSide({ segments: [hold, { ...play, from: 2, to: 4 }] })],
      ['ERR_RANGE', withSide({ segments: [hold, play, { at: 3, seconds: 0.001, from: 5.001, to: 5 }] })],
      ['ERR_RANGE', withSide({ segments: [hold] })],
      ['ERR_RANGE', withSide({ segments: [hold, { ...play, at: 1.5 }] })],
      ['ERR_RANGE', withSide({ segments: [hold, { ...play, to: 6 }] })],
    ];
    for (const [code, wrong] of refused) {
      await expect(composePair(wrong)).rejects.toMatchObject({ code });
    }
    expect(native.module.composePair).not.toHaveBeenCalled();
  });
});

describe('saveVideo', () => {
  it('tells a no from the climber apart from a failure', async () => {
    const { saveVideo } = await load(native.module);
    await expect(saveVideo('file:///a.mp4')).resolves.toBe('saved');
    native.module.saveVideo.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'ERR_PERMISSION' }));
    await expect(saveVideo('file:///a.mp4')).resolves.toBe('denied');
    native.module.saveVideo.mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'ERR_NO_SPACE' }));
    await expect(saveVideo('file:///a.mp4')).rejects.toMatchObject({ code: 'ERR_NO_SPACE' });
  });
});
