import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  request: vi.fn(),
  upload: vi.fn(),
  reserveRequest: vi.fn(),
  cancelRequest: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  listeners: [] as ((payload: { id: string; fraction: number }) => void)[],
}));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    join: vi.fn(),
    release: vi.fn(),
    isJoined: () => true,
    reserveRequest: native.reserveRequest,
    request: native.request,
    upload: native.upload,
    cancelRequest: native.cancelRequest,
    addListener: native.addListener,
  }),
}));

import { hasPinnedTransport, hotspotRequest, hotspotUpload } from '../../../../modules/wifi-join/src';

beforeEach(() => {
  vi.clearAllMocks();
  native.listeners = [];
  native.reserveRequest.mockReturnValue('reserved-id');
  native.cancelRequest.mockReset();
  native.removeListener.mockReset();
  native.addListener.mockImplementation(
    (_event: string, listener: (payload: { id: string; fraction: number }) => void) => {
      native.listeners.push(listener);
      return {
        remove: () => {
          native.removeListener();
          native.listeners.splice(native.listeners.indexOf(listener), 1);
        },
      };
    },
  );
});

describe('pinned hotspot transport', () => {
  it('is available when the binary has it', () => {
    expect(hasPinnedTransport()).toBe(true);
  });
  it('sends nothing if the join ended before reserving the native exchange', async () => {
    native.reserveRequest.mockReturnValueOnce(null);
    await expect(hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000 })).resolves.toEqual({
      error: 'unavailable',
    });
    expect(native.request).not.toHaveBeenCalled();
  });
  it('retires the native reservation if the bridge rejects before attaching an exchange', async () => {
    native.request.mockRejectedValueOnce(new Error('bridge'));
    await expect(hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000 })).resolves.toEqual({
      error: 'unavailable',
    });
    expect(native.cancelRequest).toHaveBeenCalledWith('reserved-id');
  });
  it('returns the answer, and maps anything unexpected to unavailable', async () => {
    native.request.mockResolvedValueOnce({ status: 200, body: '{}' }).mockResolvedValueOnce({ error: 'odd' });
    await expect(hotspotRequest({ url: 'http://4.3.2.1/json/info', timeoutMs: 8000 })).resolves.toEqual({
      status: 200,
      body: '{}',
    });
    expect(native.request).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://4.3.2.1/json/info', method: 'GET', accept: 'application/json' }),
    );
    await expect(hotspotRequest({ url: 'http://4.3.2.1/json/info', timeoutMs: 8000 })).resolves.toEqual({
      error: 'unavailable',
    });
    native.request.mockRejectedValueOnce(new Error('bridge'));
    await expect(hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000 })).resolves.toEqual({
      error: 'unavailable',
    });
  });
  it('cancels the native request when the signal aborts, and sends nothing once aborted', async () => {
    const controller = new AbortController();
    native.request.mockImplementationOnce(async ({ id }: { id: string }) => {
      controller.abort();
      expect(native.cancelRequest).toHaveBeenCalledWith(id);
      return { error: 'cancelled' };
    });
    await expect(
      hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000, signal: controller.signal }),
    ).resolves.toEqual({ error: 'cancelled' });
    await expect(
      hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000, signal: controller.signal }),
    ).resolves.toEqual({ error: 'cancelled' });
    expect(native.request).toHaveBeenCalledOnce();
  });
  it('preserves the HTTP answer when the native bridge disappears during cleanup', async () => {
    native.request.mockResolvedValueOnce({ status: 200, body: '{}' });
    native.cancelRequest.mockImplementation(() => {
      throw new Error('AppContextLost');
    });
    await expect(hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000 })).resolves.toEqual({
      status: 200,
      body: '{}',
    });
  });
  it('keeps cancellation authoritative when the native bridge throws on abort and cleanup', async () => {
    const controller = new AbortController();
    native.cancelRequest.mockImplementation(() => {
      throw new Error('AppContextLost');
    });
    native.request.mockImplementationOnce(async () => {
      controller.abort();
      return { status: 200, body: '{}' };
    });
    await expect(
      hotspotRequest({ url: 'http://4.3.2.1/', timeoutMs: 8000, signal: controller.signal }),
    ).resolves.toEqual({ error: 'cancelled' });
  });
  it('sends nothing when progress subscription fails during native teardown', async () => {
    native.addListener.mockImplementationOnce(() => {
      throw new Error('AppContextLost');
    });
    await expect(
      hotspotUpload({
        url: 'http://4.3.2.1/update',
        fileUri: 'file:///f.bin',
        field: 'update',
        timeoutMs: 8000,
        onProgress: vi.fn(),
      }),
    ).resolves.toEqual({ error: 'unavailable' });
    expect(native.reserveRequest).not.toHaveBeenCalled();
    expect(native.upload).not.toHaveBeenCalled();
  });
  it('preserves the upload answer when progress cleanup throws during native teardown', async () => {
    native.upload.mockResolvedValueOnce({ status: 200, body: 'ok' });
    native.removeListener.mockImplementationOnce(() => {
      throw new Error('AppContextLost');
    });
    await expect(
      hotspotUpload({
        url: 'http://4.3.2.1/update',
        fileUri: 'file:///f.bin',
        field: 'update',
        timeoutMs: 8000,
        onProgress: vi.fn(),
      }),
    ).resolves.toEqual({ status: 200, body: 'ok' });
  });
  it("reports only its own upload's progress and stops listening afterwards", async () => {
    native.upload.mockImplementationOnce(async ({ id }: { id: string }) => {
      native.listeners.forEach((listener) => listener({ id: 'someone-else', fraction: 0.9 }));
      native.listeners.forEach((listener) => listener({ id, fraction: 0.5 }));
      return { status: 200, body: 'ok' };
    });
    const onProgress = vi.fn();
    await hotspotUpload({
      url: 'http://4.3.2.1/update',
      fileUri: 'file:///f.bin',
      field: 'update',
      timeoutMs: 1,
      onProgress,
    });
    expect(onProgress.mock.calls).toEqual([[0.5]]);
    expect(native.listeners).toEqual([]);
  });
});
