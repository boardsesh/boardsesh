import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// The mobile vitest project only collects `src/**` and `app/**`, so the module's
// JS side is covered from here, like storefront and install-referrer.

type Progress = { id: string; fraction: number };
type Cut = { uri: string; seconds: number; width: number; height: number; bytes: number };

const linked = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => (name === 'BoardseshVideoCut' ? linked.current : null),
}));

const written: Cut = { uri: 'file:///cache/video-cut/a.mp4', seconds: 2, width: 1080, height: 1920, bytes: 10 };
const request = { sourceUri: 'file:///cache/clip.mov', startSeconds: 1, endSeconds: 3, muted: false };

/** Behaves like the native side: a cut settles on its own, and a cancel rejects a running one. */
function createNative() {
  const listeners = new Set<(event: Progress) => void>();
  const running = new Map<string, { finish: (cut: Cut) => void; fail: (failure: unknown) => void }>();
  let reserved = 0;
  return {
    listeners,
    running,
    emit: (event: Progress) => listeners.forEach((listener) => listener(event)),
    module: {
      reserveCut: vi.fn(() => {
        reserved += 1;
        return `cut-${reserved}`;
      }),
      cut: vi.fn(
        (id: string, _sourceUri: string, _start: number, _end: number, _muted: boolean) =>
          new Promise<Cut>((finish, fail) => running.set(id, { finish, fail })),
      ),
      cancelCut: vi.fn((id: string) => {
        running.get(id)?.fail(Object.assign(new Error('stopped'), { code: 'ERR_CANCELLED' }));
      }),
      addListener: vi.fn((_event: string, listener: (event: Progress) => void) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      }),
    },
  };
}

// The module resolves its native half once, at import.
async function load(native: unknown) {
  linked.current = native;
  vi.resetModules();
  return import('../../../modules/video-cut/src/index');
}

describe('video-cut without its native module', () => {
  it('reports itself unavailable and rejects instead of throwing', async () => {
    const { cutVideo, isVideoCutAvailable } = await load(null);
    expect(isVideoCutAvailable()).toBe(false);
    await expect(cutVideo(request)).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
  });

  it('is unavailable when the binary has the module but not the method', async () => {
    const { cutVideo, isVideoCutAvailable } = await load({ addListener: vi.fn() });
    expect(isVideoCutAvailable()).toBe(false);
    await expect(cutVideo(request)).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
  });
});

describe('cutVideo', () => {
  it('hands the range to the native side and returns the new file', async () => {
    const native = createNative();
    const { cutVideo, isVideoCutAvailable } = await load(native.module);
    expect(isVideoCutAvailable()).toBe(true);

    const cut = cutVideo({ ...request, muted: true });
    expect(native.module.cut).toHaveBeenCalledWith('cut-1', request.sourceUri, 1, 3, true);
    native.running.get('cut-1')?.finish(written);

    await expect(cut).resolves.toEqual(written);
    expect(native.module.addListener).not.toHaveBeenCalled();
  });

  it('gives each cut only its own progress, moving forward and never past 1', async () => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    const first = vi.fn();
    const second = vi.fn();
    const cuts = [cutVideo(request, { onProgress: first }), cutVideo(request, { onProgress: second })];

    native.emit({ id: 'cut-1', fraction: 0.25 });
    native.emit({ id: 'cut-2', fraction: 0.5 });
    native.emit({ id: 'cut-1', fraction: 0.2 });
    native.emit({ id: 'cut-1', fraction: 1.01 });
    expect(first.mock.calls).toEqual([[0.25], [1]]);
    expect(second.mock.calls).toEqual([[0.5]]);

    native.running.get('cut-1')?.finish(written);
    await cuts[0];
    expect(native.listeners.size).toBe(1);
    native.running.get('cut-2')?.finish(written);
    await cuts[1];
    expect(native.listeners.size).toBe(0);
  });

  it('never reaches the native side when the signal is already aborted', async () => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    await expect(cutVideo(request, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'ERR_CANCELLED' });
    expect(native.module.reserveCut).not.toHaveBeenCalled();
  });

  it('cancels only the aborted cut and stops listening to it', async () => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    const controller = new AbortController();
    const stopped = cutVideo(request, { signal: controller.signal, onProgress: vi.fn() });
    const kept = cutVideo(request);

    controller.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'VideoCutError', code: 'ERR_CANCELLED' });
    expect(native.listeners.size).toBe(0);
    expect(native.module.cancelCut).not.toHaveBeenCalledWith('cut-2');

    native.running.get('cut-2')?.finish(written);
    await expect(kept).resolves.toEqual(written);
  });

  it('returns the file when the abort comes after it was written', async () => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    const controller = new AbortController();
    const cut = cutVideo(request, { signal: controller.signal });
    native.running.get('cut-1')?.finish(written);
    controller.abort();
    await expect(cut).resolves.toEqual(written);
  });

  it.each([
    ['start equal to end', 2, 2],
    ['start after end', 3, 2],
    ['NaN start', Number.NaN, 2],
    ['NaN end', 1, Number.NaN],
    ['endless', 1, Number.POSITIVE_INFINITY],
    ['negative start', -1, 2],
  ])('refuses a range with %s before starting', async (_name, startSeconds, endSeconds) => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    await expect(cutVideo({ ...request, startSeconds, endSeconds })).rejects.toMatchObject({ code: 'ERR_RANGE' });
    expect(native.module.reserveCut).not.toHaveBeenCalled();
  });

  it.each(['ERR_SOURCE', 'ERR_RANGE', 'ERR_NO_SPACE', 'ERR_CUT'])('passes %s through', async (code) => {
    const native = createNative();
    const { cutVideo, VideoCutError } = await load(native.module);
    const cut = cutVideo(request);
    native.running.get('cut-1')?.fail(Object.assign(new Error('reason'), { code }));
    const failure: unknown = await cut.catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(VideoCutError);
    expect(failure).toMatchObject({ code, message: 'reason' });
  });

  it('turns any other native failure into ERR_CUT', async () => {
    const native = createNative();
    const { cutVideo } = await load(native.module);
    const cut = cutVideo(request);
    native.running.get('cut-1')?.fail(Object.assign(new Error('bridge'), { code: 'ERR_ARGUMENT_CAST' }));
    await expect(cut).rejects.toMatchObject({ code: 'ERR_CUT' });
  });
});

// Two media3 versions on one classpath resolve to the newer one, and the app then
// runs a player or a cutter it was never built against.
describe('media3 version', () => {
  const mobileRoot = join(__dirname, '../../..');
  const versionIn = (gradleFile: string) =>
    readFileSync(join(mobileRoot, gradleFile), 'utf8').match(/androidxMedia3Version = "([^"]+)"/)?.[1];

  it.each(['expo-audio', 'expo-video'])('matches %s where the app has it', (name) => {
    const gradleFile = `node_modules/${name}/android/build.gradle`;
    if (name === 'expo-audio' || existsSync(join(mobileRoot, gradleFile))) {
      expect(versionIn('modules/video-cut/android/build.gradle')).toBeDefined();
      expect(versionIn('modules/video-cut/android/build.gradle')).toBe(versionIn(gradleFile));
    }
  });
});
