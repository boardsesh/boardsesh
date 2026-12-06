import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({
  fetch: vi.fn(),
  createUploadTask: vi.fn(),
  upload: vi.fn(),
  cancel: vi.fn(),
  write: vi.fn(),
  digest: vi.fn(),
  share: vi.fn(),
  pinned: true,
  hotspotRequest: vi.fn(),
  hotspotUpload: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../../modules/wifi-join/src', () => ({
  hasPinnedTransport: () => runtime.pinned,
  hotspotRequest: runtime.hotspotRequest,
  hotspotUpload: runtime.hotspotUpload,
}));
vi.mock('expo-file-system', () => ({
  File: class {
    write = runtime.write;
  },
}));
vi.mock('../legacy', () => ({
  documentDirectory: 'file:///documents/',
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: vi.fn(),
  writeAsStringAsync: vi.fn(),
  readAsStringAsync: vi.fn(),
  getInfoAsync: vi.fn(async () => ({ exists: false })),
  deleteAsync: vi.fn(),
  createUploadTask: runtime.createUploadTask,
  FileSystemUploadType: { MULTIPART: 1 },
  FileSystemSessionType: { FOREGROUND: 1 },
}));
vi.mock('expo-crypto', () => ({ digest: runtime.digest, CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
vi.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: vi.fn(), deactivateKeepAwake: vi.fn() }));
vi.mock('expo-sharing', () => ({ shareAsync: runtime.share }));
import { nativeInstallerIO } from '../native';
import type { FirmwareRelease } from '../engine';
const release = {
  url: 'https://example.com/firmware.bin',
  imageBytes: 3,
  sha256: 'ab'.repeat(32),
} as FirmwareRelease;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', runtime.fetch);
  runtime.createUploadTask.mockReturnValue({ uploadAsync: runtime.upload, cancelAsync: runtime.cancel });
  runtime.upload.mockResolvedValue({ status: 200, body: 'update accepted' });
  runtime.cancel.mockResolvedValue(undefined);
  runtime.digest.mockResolvedValue(new Uint8Array(32).fill(171).buffer);
  runtime.pinned = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('native WLED installer IO', () => {
  it('uploads native multipart only to the normalized local /update endpoint', async () => {
    const progress = vi.fn();
    await nativeInstallerIO.upload('192.168.1.5', 'file:///firmware.bin', new AbortController().signal, progress);
    expect(runtime.createUploadTask).toHaveBeenCalledWith(
      'http://192.168.1.5/update',
      'file:///firmware.bin',
      {
        httpMethod: 'POST',
        uploadType: 1,
        fieldName: 'update',
        mimeType: 'application/octet-stream',
        sessionType: 1,
        headers: { Accept: 'text/html' },
      },
      expect.any(Function),
    );
    const callback = runtime.createUploadTask.mock.calls[0][3] as (event: {
      totalBytesSent: number;
      totalBytesExpectedToSend: number;
    }) => void;
    callback({ totalBytesSent: 50, totalBytesExpectedToSend: 100 });
    expect(progress).toHaveBeenCalledWith(0.5);
  });
  it('refuses public controller IPs before native upload', async () => {
    await expect(
      nativeInstallerIO.upload('https://example.com', 'file:///firmware.bin', new AbortController().signal, vi.fn()),
    ).rejects.toThrow();
    expect(runtime.createUploadTask).not.toHaveBeenCalled();
  });
  it('does not bypass PIN or OTA locks', async () => {
    runtime.fetch.mockResolvedValue({ ok: false, status: 401 });
    await expect(
      nativeInstallerIO.checkUpdateAccess('192.168.1.5', new AbortController().signal),
    ).rejects.toMatchObject({ code: 'locked' });
    expect(runtime.fetch).toHaveBeenCalledWith(
      'http://192.168.1.5/update',
      expect.objectContaining({ credentials: 'omit', redirect: 'error', headers: { Accept: 'application/json' } }),
    );
    runtime.upload.mockResolvedValue({ status: 401 });
    await expect(
      nativeInstallerIO.upload('192.168.1.5', 'file:///firmware.bin', new AbortController().signal, vi.fn()),
    ).rejects.toMatchObject({ code: 'locked' });
  });
  it('cancels the native task when the owner leaves', async () => {
    let finish: ((result: { status: number }) => void) | undefined;
    runtime.upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const controller = new AbortController();
    const pending = nativeInstallerIO.upload('192.168.1.5', 'file:///firmware.bin', controller.signal, vi.fn());
    controller.abort();
    expect(runtime.cancel).toHaveBeenCalledOnce();
    finish?.({ status: 200 });
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  });
  it('checks size and SHA256 before persisting downloaded firmware', async () => {
    runtime.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      url: 'https://example.com/firmware.bin',
      headers: new Headers({ 'content-length': '3' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    });
    const downloaded = await nativeInstallerIO.download(release, new AbortController().signal);
    expect(downloaded).toMatchObject({ bytes: 3, sha256: release.sha256 });
    expect(runtime.digest).toHaveBeenCalledWith('SHA-256', new Uint8Array([1, 2, 3]).buffer);
    expect(runtime.write).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
  });
  it('follows firmware asset redirects over HTTPS without changing local-controller requests', async () => {
    runtime.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      redirected: true,
      url: 'https://release-assets.githubusercontent.com/firmware.bin?signature=asset',
      headers: new Headers({ 'content-length': '3' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    });
    await nativeInstallerIO.download(
      { ...release, url: 'https://github.com/boardsesh/wled-usermod-ble-json/releases/download/beta/firmware.bin' },
      new AbortController().signal,
    );
    expect(runtime.fetch).toHaveBeenCalledWith(
      'https://github.com/boardsesh/wled-usermod-ble-json/releases/download/beta/firmware.bin',
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'follow',
        headers: { Accept: 'application/octet-stream' },
      }),
    );
    expect(runtime.write).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
    runtime.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ name: 'WLED' }) });
    await nativeInstallerIO.readJson('http://192.168.1.5/json/info', new AbortController().signal);
    expect(runtime.fetch).toHaveBeenLastCalledWith(
      'http://192.168.1.5/json/info',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  });
  it.each(['http://example.com/firmware.bin', 'https://user:secret@example.com/firmware.bin', '', 'not-a-url'])(
    'rejects unsafe final firmware redirect targets before reading or saving: %s',
    async (url) => {
      const readBytes = vi.fn();
      runtime.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        redirected: true,
        url,
        headers: new Headers(),
        arrayBuffer: readBytes,
      });
      await expect(nativeInstallerIO.download(release, new AbortController().signal)).rejects.toMatchObject({
        code: 'incompatible',
      });
      expect(readBytes).not.toHaveBeenCalled();
      expect(runtime.write).not.toHaveBeenCalled();
    },
  );
  it('does not persist a bad checksum or incorrect image length', async () => {
    runtime.fetch.mockResolvedValue({
      ok: true,
      status: 200,
      url: 'https://example.com/firmware.bin',
      headers: new Headers(),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    });
    runtime.digest.mockResolvedValue(new Uint8Array(32).fill(0).buffer);
    await expect(nativeInstallerIO.download(release, new AbortController().signal)).rejects.toMatchObject({
      code: 'checksum',
    });
    expect(runtime.write).not.toHaveBeenCalled();
    await expect(
      nativeInstallerIO.download({ ...release, imageBytes: 5 }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'imageSize' });
  });
  it('rejects plaintext image downloads before network access', async () => {
    await expect(
      nativeInstallerIO.download({ ...release, url: 'http://example.com/firmware.bin' }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'incompatible' });
    expect(runtime.fetch).not.toHaveBeenCalled();
  });
  it('keeps request deadlines active while a JSON response body is pending', async () => {
    vi.useFakeTimers();
    runtime.fetch.mockImplementation(async (_url, options: RequestInit) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) =>
          options.signal?.addEventListener('abort', () => reject(new Error('body aborted'))),
        ),
    }));
    const pending = nativeInstallerIO.readJson('http://192.168.1.5/json/info', new AbortController().signal);
    const rejected = expect(pending).rejects.toThrow('body aborted');
    await vi.advanceTimersByTimeAsync(8000);
    await rejected;
  });
  it('never uploads a task after prior cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      nativeInstallerIO.upload('192.168.1.5', 'file:///firmware.bin', controller.signal, vi.fn()),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(runtime.createUploadTask).not.toHaveBeenCalled();
  });
});

describe('iOS requests to the controller hotspot', () => {
  it('reads and writes 4.3.2.1 over the pinned connection, never fetch', async () => {
    runtime.hotspotRequest
      .mockResolvedValueOnce({ status: 200, body: '{"ver":"16.0.1"}' })
      .mockResolvedValueOnce({ status: 200, body: '{"success":true}' });
    const signal = new AbortController().signal;
    await expect(nativeInstallerIO.readJson('http://4.3.2.1/json/info', signal)).resolves.toEqual({ ver: '16.0.1' });
    await nativeInstallerIO.writeConfig('http://4.3.2.1', { ota: { 'same-subnet': true } }, signal);
    expect(runtime.hotspotRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'http://4.3.2.1/json/cfg',
        method: 'POST',
        body: '{"ota":{"same-subnet":true}}',
        contentType: 'application/json',
        signal,
      }),
    );
    expect(runtime.fetch).not.toHaveBeenCalled();
  });
  it('fails instead of sending anything when the hotspot is gone', async () => {
    runtime.hotspotRequest.mockResolvedValue({ error: 'unavailable' });
    await expect(
      nativeInstallerIO.readJson('http://4.3.2.1/cfg.json', new AbortController().signal),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(runtime.fetch).not.toHaveBeenCalled();
  });
  it('maps a refused settings write to locked and a redirect to unavailable', async () => {
    runtime.hotspotRequest
      .mockResolvedValueOnce({ status: 401, body: '' })
      .mockResolvedValueOnce({ status: 302, body: '' });
    const signal = new AbortController().signal;
    await expect(nativeInstallerIO.writeConfig('http://4.3.2.1', {}, signal)).rejects.toMatchObject({ code: 'locked' });
    await expect(nativeInstallerIO.readJson('http://4.3.2.1/json/info', signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });
  it('uploads the firmware over the pinned connection with progress, and reports a refusal as locked', async () => {
    runtime.hotspotUpload.mockImplementationOnce(async ({ onProgress }: { onProgress: (fraction: number) => void }) => {
      onProgress(0.25);
      return { status: 200, body: 'Update successful' };
    });
    const progress = vi.fn();
    await nativeInstallerIO.upload('http://4.3.2.1', 'file:///firmware.bin', new AbortController().signal, progress);
    expect(runtime.hotspotUpload).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://4.3.2.1/update', fileUri: 'file:///firmware.bin', field: 'update' }),
    );
    expect(progress).toHaveBeenCalledWith(0.25);
    expect(runtime.createUploadTask).not.toHaveBeenCalled();
    runtime.hotspotUpload.mockResolvedValueOnce({ status: 401, body: 'Client is not on local subnet.' });
    await expect(
      nativeInstallerIO.upload('http://4.3.2.1', 'file:///firmware.bin', new AbortController().signal, vi.fn()),
    ).rejects.toMatchObject({ code: 'locked' });
  });
  it('never falls back to an unbound request on a binary without the pinned transport', async () => {
    runtime.pinned = false;
    const signal = new AbortController().signal;
    await expect(nativeInstallerIO.readJson('http://4.3.2.1/json/info', signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(
      nativeInstallerIO.upload('http://4.3.2.1', 'file:///firmware.bin', signal, vi.fn()),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(runtime.fetch).not.toHaveBeenCalled();
    expect(runtime.createUploadTask).not.toHaveBeenCalled();
  });
  it('keeps a controller on the local Wi-Fi on fetch', async () => {
    runtime.fetch.mockResolvedValue(new Response('{"ver":"16.0.1"}', { status: 200 }));
    await nativeInstallerIO.readJson('http://192.168.1.5/json/info', new AbortController().signal);
    expect(runtime.fetch).toHaveBeenCalledOnce();
    expect(runtime.hotspotRequest).not.toHaveBeenCalled();
  });
});
