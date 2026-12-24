import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BEGIN_HOSTED_BETA_UPLOAD,
  FINISH_HOSTED_BETA_UPLOAD,
  RESUME_HOSTED_BETA_UPLOAD,
} from '@boardsesh/graphql/operations/hosted-beta';
import { isSupportedClip, uploadClip, type ClipCheckpoint } from '../upload-clip';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  fetch: vi.fn(),
  current: true,
  handle: {
    offset: 0,
    readBytes: vi.fn(async (length: number) => new Uint8Array(length)),
    close: vi.fn(),
  },
}));

vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => mocks.current }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('expo/fetch', () => ({ fetch: mocks.fetch }));
vi.mock('expo-file-system', () => ({
  FileMode: { ReadOnly: 'r' },
  File: class {
    open() {
      return mocks.handle;
    }
  },
}));

const target = { boardName: 'kilter', climbUuid: 'climb', angle: 40, isMirror: true };
const partSize = 8 * 1024 * 1024;
const grant = { id: 'private', partSize, urls: ['https://video.example/1', 'https://video.example/2'] };
const asset = { uri: 'file://clip', height: 1920, width: 1080, duration: 60_000 };
const progress = vi.fn();
const partReceipt = (etag: string) => new Response(null, { headers: { ETag: etag } });
let clip: ClipCheckpoint;
let controller: AbortController;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockReset();
  mocks.fetch.mockReset();
  mocks.current = true;
  mocks.handle.offset = 0;
  clip = { uri: asset.uri, bytes: partSize + 3, etags: [], release: vi.fn() };
  controller = new AbortController();
});

describe('hosted beta validation', () => {
  it('checks display dimensions, duration and actual on-disk size', () => {
    const maxBytes = 250 * 1024 * 1024;
    expect(isSupportedClip(asset, maxBytes)).toBe(true);
    expect(isSupportedClip({ ...asset, width: asset.height }, maxBytes)).toBe(false);
    expect(isSupportedClip({ ...asset, height: 720 }, maxBytes)).toBe(false);
    expect(isSupportedClip({ ...asset, duration: null }, maxBytes)).toBe(false);
    expect(isSupportedClip({ ...asset, duration: 60_001 }, maxBytes)).toBe(false);
    expect(isSupportedClip(asset, maxBytes + 1)).toBe(false);
    expect(isSupportedClip(asset, 0)).toBe(false);
  });
});

describe('hosted beta multipart upload', () => {
  const run = () => uploadClip(target, clip, 123, controller.signal, progress);

  it('streams bounded reads to the signed URLs and submits ordered ETags', async () => {
    mocks.request
      .mockResolvedValueOnce({ beginHostedBetaUpload: grant })
      .mockResolvedValueOnce({ finishHostedBetaUpload: true });
    mocks.fetch.mockResolvedValueOnce(partReceipt('"one"')).mockResolvedValueOnce(partReceipt('two'));
    await run();
    expect(mocks.request.mock.calls).toEqual([
      [BEGIN_HOSTED_BETA_UPLOAD, { input: { ...target, bytes: clip.bytes } }],
      [FINISH_HOSTED_BETA_UPLOAD, { id: grant.id, etags: ['one', 'two'] }],
    ]);
    expect(mocks.handle.readBytes.mock.calls).toEqual([[partSize], [3]]);
    expect(mocks.handle.close).toHaveBeenCalledOnce();
    expect(mocks.fetch.mock.calls.map(([url, options]) => [url, options.method, options.body.byteLength])).toEqual([
      [grant.urls[0], 'PUT', partSize],
      [grant.urls[1], 'PUT', 3],
    ]);
    expect(mocks.fetch.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/octet-stream' });
    expect(progress).toHaveBeenLastCalledWith(100);
  });

  it('refreshes expired grants and resumes at the first missing part', async () => {
    const refreshedUrls = grant.urls.map((url) => url + '/new');
    mocks.request
      .mockResolvedValueOnce({ beginHostedBetaUpload: grant })
      .mockResolvedValueOnce({ resumeHostedBetaUpload: { ...grant, urls: refreshedUrls } })
      .mockResolvedValueOnce({ finishHostedBetaUpload: true });
    mocks.fetch
      .mockResolvedValueOnce(partReceipt('one'))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(partReceipt('two'));
    await expect(run()).rejects.toThrow('Part upload failed');
    expect(clip.etags).toEqual(['one']);
    expect(mocks.handle.close).toHaveBeenCalledOnce();
    await run();
    expect(mocks.request).toHaveBeenNthCalledWith(2, RESUME_HOSTED_BETA_UPLOAD, { id: grant.id });
    expect(mocks.fetch.mock.calls[2][0]).toBe(refreshedUrls[1]);
    expect(mocks.handle.offset).toBe(partSize);
    expect(mocks.handle.readBytes.mock.calls).toEqual([[partSize], [3], [3]]);
    expect(clip.etags).toEqual(['one', 'two']);
  });

  it('retries finish alone when all parts already arrived', async () => {
    clip.id = grant.id;
    clip.etags.push('one', 'two');
    mocks.request.mockResolvedValueOnce({ finishHostedBetaUpload: true });
    await run();
    expect(mocks.request.mock.calls).toEqual([[FINISH_HOSTED_BETA_UPLOAD, { id: grant.id, etags: clip.etags }]]);
    expect(mocks.handle.readBytes).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('cannot finalize without an ETag, even after a successful PUT', async () => {
    mocks.request.mockResolvedValueOnce({ beginHostedBetaUpload: grant });
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(run()).rejects.toThrow('Part upload failed');
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(clip.etags).toEqual([]);
  });

  it.each(['pause', 'account switch'])('stops after a %s while the first PUT is in flight', async (cause) => {
    mocks.request.mockResolvedValueOnce({ beginHostedBetaUpload: grant });
    mocks.fetch.mockImplementationOnce(async () => {
      if (cause === 'pause') {
        controller.abort();
      } else {
        mocks.current = false;
      }
      return partReceipt('one');
    });
    await expect(run()).rejects.toThrow('Upload cancelled');
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.handle.close).toHaveBeenCalledOnce();
    expect(clip.etags).toEqual([]);
  });
});
