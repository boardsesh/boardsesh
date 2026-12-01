import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  request: vi.fn(),
  upload: vi.fn(),
  cancelRequest: vi.fn(),
  listeners: [] as ((payload: { id: string; fraction: number }) => void)[],
}));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    join: vi.fn(),
    release: vi.fn(),
    isJoined: () => true,
    request: native.request,
    upload: native.upload,
    cancelRequest: native.cancelRequest,
    addListener: (_event: string, listener: (payload: { id: string; fraction: number }) => void) => {
      native.listeners.push(listener);
      return { remove: () => native.listeners.splice(native.listeners.indexOf(listener), 1) };
    },
  }),
}));

import { hasPinnedTransport, hotspotRequest, hotspotUpload } from '../../../../modules/wifi-join/src';

beforeEach(() => {
  vi.clearAllMocks();
  native.listeners = [];
});

describe('pinned hotspot transport', () => {
  it('is available when the binary has it', () => {
    expect(hasPinnedTransport()).toBe(true);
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
