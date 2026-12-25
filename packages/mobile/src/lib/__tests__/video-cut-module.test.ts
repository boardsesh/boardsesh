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
vi.mock('react-native', () => ({ findNodeHandle: (view: { tag: number } | null) => view?.tag ?? null }));

const written: Cut = { uri: 'file:///cache/video-cut/a.mp4', seconds: 2, width: 1080, height: 1920, bytes: 10 };
const picture = { uri: 'file:///cache/view-snapshot/a.png', width: 540, height: 270 };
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

describe('a limit on the size', () => {
  const MAX_BYTES = 45_000_000;
  /** The builds that came after the first ones with a cutter. */
  function createLimited() {
    const native = createNative();
    return { ...native, module: { ...native.module, limitCut: vi.fn((_id: string, _maxBytes: number) => {}) } };
  }

  it('is set on the reserved cut before the cut starts', async () => {
    const { module, running } = createLimited();
    const { cutVideo } = await load(module);
    const cut = cutVideo({ ...request, maxBytes: MAX_BYTES });
    expect(module.limitCut.mock.calls).toEqual([['cut-1', MAX_BYTES]]);
    expect(module.limitCut.mock.invocationCallOrder[0]).toBeLessThan(module.cut.mock.invocationCallOrder[0]);
    // Android refuses a call with one argument more than it knows.
    expect(module.cut.mock.calls).toEqual([['cut-1', request.sourceUri, 1, 3, false]]);
    running.get('cut-1')?.finish(written);
    await expect(cut).resolves.toEqual(written);
  });

  it('is left out by a build that does not know it, and the video is cut all the same', async () => {
    const { module, running } = createNative();
    const { cutVideo } = await load(module);
    const cut = cutVideo({ ...request, maxBytes: MAX_BYTES });
    expect(module.cut.mock.calls).toEqual([['cut-1', request.sourceUri, 1, 3, false]]);
    running.get('cut-1')?.finish(written);
    await expect(cut).resolves.toEqual(written);
  });

  it('stays away from a cut that asks for none', async () => {
    const { module } = createLimited();
    const { cutVideo } = await load(module);
    void cutVideo(request);
    expect(module.cut).toHaveBeenCalled();
    expect(module.limitCut).not.toHaveBeenCalled();
  });

  it('fails like the cut itself when the native side refuses it', async () => {
    const { module } = createLimited();
    module.limitCut.mockImplementation(() => {
      throw Object.assign(new Error('bridge'), { code: 'ERR_ARGUMENT_CAST' });
    });
    const { cutVideo } = await load(module);
    await expect(cutVideo({ ...request, maxBytes: MAX_BYTES })).rejects.toMatchObject({ code: 'ERR_CUT' });
    expect(module.cut).not.toHaveBeenCalled();
    expect(module.cancelCut).toHaveBeenCalledWith('cut-1');
  });
});

describe('a frame and layers', () => {
  const frame = { width: 1080, height: 1920, fit: 'fill', focusX: 0.25, focusY: 0.5 } as const;
  const layer = {
    imageUri: 'file:///cache/sticker.png',
    centerX: 0.5,
    centerY: 1.1,
    width: 0.4,
    rotationDegrees: -12,
    startSeconds: 0,
    endSeconds: null,
  };

  /** A build with the editor's exporter, which has two more functions than the cutter. */
  function createEditor() {
    const native = createNative();
    const edit = vi.fn(
      (id: string, ..._rest: unknown[]) => new Promise<Cut>((finish, fail) => native.running.set(id, { finish, fail })),
    );
    const snapshotView = vi.fn(async (_tag: number, _width: number) => picture);
    return { ...native, module: { ...native.module, edit, snapshotView } };
  }

  it('go to the native side as they are, in the order they were given', async () => {
    const native = createEditor();
    const { cutVideo, isVideoEditAvailable } = await load(native.module);
    expect(isVideoEditAvailable()).toBe(true);
    const later = { ...layer, startSeconds: 1, endSeconds: 9 };

    const cut = cutVideo({ ...request, frame, layers: [layer, later] });
    const { fit: _fit, ...size } = frame;
    const shape = { ...size, fill: true };
    expect(native.module.edit).toHaveBeenCalledWith('cut-1', request.sourceUri, 1, 3, false, shape, [layer, later]);
    native.running.get('cut-1')?.finish(written);
    await expect(cut).resolves.toEqual(written);
    expect(native.module.cut).not.toHaveBeenCalled();
  });

  it('go with a limit on the size too', async () => {
    const native = createEditor();
    const limitCut = vi.fn();
    const { cutVideo } = await load({ ...native.module, limitCut });
    void cutVideo({ ...request, layers: [layer], maxBytes: 45_000_000 });
    expect(limitCut).toHaveBeenCalledWith('cut-1', 45_000_000);
    expect(native.module.edit).toHaveBeenCalledWith('cut-1', request.sourceUri, 1, 3, false, null, [layer]);
  });

  it('work one without the other', async () => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    void cutVideo({ ...request, frame: { ...frame, fit: 'fit' } });
    void cutVideo({ ...request, layers: [layer] });
    expect(native.module.edit.mock.calls.map((call) => call.slice(5))).toEqual([
      [expect.objectContaining({ fill: false, focusX: 0.25 }), []],
      [null, [layer]],
    ]);
  });

  it('leave a plain cut on its own path when there are none', async () => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    void cutVideo(request);
    void cutVideo({ ...request, layers: [] });
    expect(native.module.cut.mock.calls).toEqual([
      ['cut-1', request.sourceUri, 1, 3, false],
      ['cut-2', request.sourceUri, 1, 3, false],
    ]);
    expect(native.module.edit).not.toHaveBeenCalled();
  });

  it('are refused by a build that can only cut, never left out', async () => {
    const native = createNative();
    const { cutVideo, isVideoCutAvailable, isVideoEditAvailable, snapshotView } = await load(native.module);
    expect(isVideoCutAvailable()).toBe(true);
    expect(isVideoEditAvailable()).toBe(false);
    await expect(cutVideo({ ...request, layers: [layer] })).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    await expect(cutVideo({ ...request, frame })).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    await expect(snapshotView({ current: null }, { width: 540 })).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    expect(native.module.cut).not.toHaveBeenCalled();
  });

  it.each([
    ['a fraction of a pixel', { width: 1080.5 }],
    ['NaN edge', { height: Number.NaN }],
    ['NaN focus', { focusX: Number.NaN }],
    ['focus outside the clip', { focusY: 1.2 }],
  ])('refuse a frame with %s', async (_name, wrong) => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    await expect(cutVideo({ ...request, frame: { ...frame, ...wrong } })).rejects.toMatchObject({ code: 'ERR_FRAME' });
    expect(native.module.reserveCut).not.toHaveBeenCalled();
  });

  it.each([
    ['NaN place', { centerX: Number.NaN }],
    ['endless turn', { rotationDegrees: Number.POSITIVE_INFINITY }],
    ['no width', { width: 0 }],
    ['an end at its start', { startSeconds: 2, endSeconds: 2 }],
    ['an end before its start', { startSeconds: 2, endSeconds: 1 }],
    ['NaN end', { endSeconds: Number.NaN }],
  ])('refuse a layer with %s and say which', async (_name, wrong) => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    await expect(cutVideo({ ...request, layers: [layer, { ...layer, ...wrong }] })).rejects.toMatchObject({
      code: 'ERR_LAYER',
      message: expect.stringContaining('Layer 2'),
    });
    expect(native.module.reserveCut).not.toHaveBeenCalled();
  });

  it('take twenty layers and no more, and times outside the cut', async () => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    const twenty = Array.from({ length: 20 }, (_, index) => ({ ...layer, startSeconds: index - 4, endSeconds: 40 }));
    void cutVideo({ ...request, layers: twenty });
    expect(native.module.edit).toHaveBeenCalledTimes(1);
    await expect(cutVideo({ ...request, layers: [...twenty, layer] })).rejects.toMatchObject({ code: 'ERR_LAYER' });
  });

  describe('with a picture before the video', () => {
    const opening = { imageUri: 'file:///cache/card.png', seconds: 2 };
    function createOpener() {
      const native = createEditor();
      return { ...native, module: { ...native.module, openWith: vi.fn((..._given: unknown[]) => {}) } };
    }

    it('set it on the reserved cut before the edit starts, with the same edit call as ever', async () => {
      const { module, running } = createOpener();
      const { cutVideo, isVideoOpeningAvailable } = await load(module);
      expect(isVideoOpeningAvailable()).toBe(true);
      const cut = cutVideo({ ...request, layers: [layer], opening });
      expect(module.openWith.mock.calls).toEqual([['cut-1', opening.imageUri, 2]]);
      expect(module.openWith.mock.invocationCallOrder[0]).toBeLessThan(module.edit.mock.invocationCallOrder[0]);
      expect(module.edit).toHaveBeenCalledWith('cut-1', request.sourceUri, 1, 3, false, null, [layer]);
      running.get('cut-1')?.finish(written);
      await expect(cut).resolves.toEqual(written);
    });

    it('are an edit even when there is nothing else to draw', async () => {
      const { module } = createOpener();
      const { cutVideo } = await load(module);
      void cutVideo({ ...request, opening });
      expect(module.edit).toHaveBeenCalledWith('cut-1', request.sourceUri, 1, 3, false, null, []);
      expect(module.cut).not.toHaveBeenCalled();
    });

    it('stay away from an edit that has none', async () => {
      const { module } = createOpener();
      const { cutVideo } = await load(module);
      void cutVideo({ ...request, layers: [layer] });
      expect(module.openWith).not.toHaveBeenCalled();
    });

    it('are refused by a build that only knows stickers, never left out', async () => {
      const { module } = createEditor();
      const { cutVideo, isVideoEditAvailable, isVideoOpeningAvailable } = await load(module);
      expect([isVideoEditAvailable(), isVideoOpeningAvailable()]).toEqual([true, false]);
      await expect(cutVideo({ ...request, layers: [layer], opening })).rejects.toMatchObject({
        code: 'ERR_UNAVAILABLE',
      });
      expect(module.reserveCut).not.toHaveBeenCalled();
    });

    it.each([0, -1, 10.1, Number.NaN])('refuse a length of %s', async (seconds) => {
      const { module } = createOpener();
      const { cutVideo } = await load(module);
      await expect(cutVideo({ ...request, opening: { ...opening, seconds } })).rejects.toMatchObject({
        code: 'ERR_LAYER',
      });
      expect(module.reserveCut).not.toHaveBeenCalled();
    });
  });

  it.each(['ERR_FRAME', 'ERR_LAYER'])('pass %s through', async (code) => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    const cut = cutVideo({ ...request, frame, layers: [layer] });
    native.running.get('cut-1')?.fail(Object.assign(new Error('reason'), { code }));
    await expect(cut).rejects.toMatchObject({ code, message: 'reason' });
  });

  it('stop on an abort like a plain cut', async () => {
    const native = createEditor();
    const { cutVideo } = await load(native.module);
    const controller = new AbortController();
    const cut = cutVideo({ ...request, layers: [layer] }, { signal: controller.signal });
    controller.abort();
    await expect(cut).rejects.toMatchObject({ code: 'ERR_CANCELLED' });
  });

  describe('snapshotView', () => {
    // The real one is a mounted view. findNodeHandle above only needs something with a tag.
    const mounted = { current: { tag: 42 } } as unknown as Parameters<
      Awaited<ReturnType<typeof load>>['snapshotView']
    >[0];

    it('asks for whole pixels of the mounted view', async () => {
      const native = createEditor();
      const { snapshotView } = await load(native.module);
      await expect(snapshotView(mounted, { width: 453.6 })).resolves.toEqual(picture);
      expect(native.module.snapshotView).toHaveBeenCalledWith(42, 454);
    });

    it('refuses a view that is not mounted and a width that is no number', async () => {
      const native = createEditor();
      const { snapshotView } = await load(native.module);
      await expect(snapshotView({ current: null }, { width: 540 })).rejects.toMatchObject({ code: 'ERR_SNAPSHOT' });
      await expect(snapshotView(mounted, { width: Number.NaN })).rejects.toMatchObject({ code: 'ERR_SNAPSHOT' });
      expect(native.module.snapshotView).not.toHaveBeenCalled();
    });

    it.each([
      ['ERR_NO_SPACE', 'ERR_NO_SPACE'],
      ['ERR_ARGUMENT_CAST', 'ERR_SNAPSHOT'],
    ])('turns %s into %s', async (code, reported) => {
      const native = createEditor();
      native.module.snapshotView.mockRejectedValue(Object.assign(new Error('reason'), { code }));
      const { snapshotView, VideoCutError } = await load(native.module);
      const failure: unknown = await snapshotView(mounted, { width: 540 }).catch((caught: unknown) => caught);
      expect(failure).toBeInstanceOf(VideoCutError);
      expect(failure).toMatchObject({ code: reported });
    });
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
