import { describe, expect, it, vi } from 'vitest';

const linked = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => linked.current }));
vi.mock('react-native', () => ({ findNodeHandle: () => null }));

const written = { uri: 'file:///cache/video-cut/a.mp4', seconds: 2, width: 1080, height: 1920, bytes: 10 };
const request = { sourceUri: 'file:///cache/clip.mov', startSeconds: 1, endSeconds: 3, muted: false };
const frame = { width: 1080, height: 1920, fit: 'fill', focusX: 0.25, focusY: 0.5 } as const;
const shape = { width: 1080, height: 1920, fill: true, focusX: 0.25, focusY: 0.5 };

/** A build with the editor's exporter, from before the zoom. */
function createEditor() {
  return {
    reserveCut: vi.fn(() => 'cut-1'),
    cut: vi.fn(async () => written),
    cancelCut: vi.fn(),
    addListener: vi.fn(),
    openWith: vi.fn(),
    edit: vi.fn(async (..._given: unknown[]) => written),
    snapshotView: vi.fn(),
  };
}
const createZoomer = () => ({ ...createEditor(), zoomTo: vi.fn((_id: string, _zoom: number) => {}) });

// The module resolves its native half once, at import.
async function load(native: unknown) {
  linked.current = native;
  vi.resetModules();
  return import('../../../modules/video-cut/src/index');
}

describe('a zoom in the frame', () => {
  it('is set on the reserved cut before the edit starts, with the same edit call as ever', async () => {
    const native = createZoomer();
    const { cutVideo, isVideoZoomAvailable } = await load(native);
    expect(isVideoZoomAvailable()).toBe(true);
    await expect(cutVideo({ ...request, frame: { ...frame, zoom: 1.5 } })).resolves.toEqual(written);
    expect(native.zoomTo.mock.calls).toEqual([['cut-1', 1.5]]);
    expect(native.zoomTo.mock.invocationCallOrder[0]).toBeLessThan(native.edit.mock.invocationCallOrder[0]);
    expect(native.edit.mock.calls).toEqual([['cut-1', request.sourceUri, 1, 3, false, shape, []]]);
  });

  it.each([
    ['none', { ...frame }],
    ['1', { ...frame, zoom: 1 }],
    ['one that a clip shown whole has no use for', { ...frame, fit: 'fit', zoom: 2 } as const],
  ])('makes the call of before when it is %s, on old and new builds', async (_what, given) => {
    const [before, after] = [createEditor(), createZoomer()];
    for (const native of [before, after]) {
      const { cutVideo } = await load(native);
      await expect(cutVideo({ ...request, frame: given })).resolves.toEqual(written);
      const { fit } = given;
      expect(native.edit.mock.calls).toEqual([
        ['cut-1', request.sourceUri, 1, 3, false, { ...shape, fill: fit === 'fill' }, []],
      ]);
    }
    expect(after.zoomTo).not.toHaveBeenCalled();
  });

  it('is refused by a build that does not know it, never left out', async () => {
    const native = createEditor();
    const { cutVideo, isVideoEditAvailable, isVideoOpeningAvailable, isVideoZoomAvailable } = await load(native);
    expect([isVideoEditAvailable(), isVideoOpeningAvailable(), isVideoZoomAvailable()]).toEqual([true, true, false]);
    await expect(cutVideo({ ...request, frame: { ...frame, zoom: 1.5 } })).rejects.toMatchObject({
      name: 'VideoCutError',
      code: 'ERR_UNAVAILABLE',
      message: expect.stringContaining('Zooming'),
    });
    expect(native.reserveCut).not.toHaveBeenCalled();
  });

  it('is not there without a native module', async () => {
    const { isVideoZoomAvailable } = await load(null);
    expect(isVideoZoomAvailable()).toBe(false);
  });

  it.each([0, 0.99, -1, Number.NaN, Number.POSITIVE_INFINITY])('is refused when it is %s', async (zoom) => {
    const native = createZoomer();
    const { cutVideo } = await load(native);
    for (const fit of ['fill', 'fit'] as const) {
      await expect(cutVideo({ ...request, frame: { ...frame, fit, zoom } })).rejects.toMatchObject({
        code: 'ERR_FRAME',
      });
    }
    expect(native.reserveCut).not.toHaveBeenCalled();
  });

  it('fails the cut when the native side refuses it', async () => {
    const native = createZoomer();
    native.zoomTo.mockImplementation(() => {
      throw Object.assign(new Error('bridge'), { code: 'ERR_ARGUMENT_CAST' });
    });
    const { cutVideo } = await load(native);
    await expect(cutVideo({ ...request, frame: { ...frame, zoom: 2 } })).rejects.toMatchObject({ code: 'ERR_CUT' });
    expect(native.edit).not.toHaveBeenCalled();
    expect(native.cancelCut).toHaveBeenCalledWith('cut-1');
  });
});
