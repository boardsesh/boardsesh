import { beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;
const { phone } = vi.hoisted(() => ({
  phone: {
    account: 1,
    free: 0,
    /** What the download does before it ends. */
    during: async (_signal: AbortSignal) => {},
    links: async (): Promise<{ mp4Url: string }> => ({ mp4Url: 'https://videos/one.mp4?key' }),
    downloads: [] as { url: string; to: string }[],
    written: 0,
    released: [] as boolean[],
    retained: new Set<unknown>(),
  },
}));
vi.mock('expo-file-system', () => ({
  File: {
    createDownloadTask: (url: string, file: { uri: string; size: number }, { signal }: { signal: AbortSignal }) => ({
      downloadAsync: async () => {
        phone.downloads.push({ url, to: file.uri });
        await phone.during(signal);
        signal.throwIfAborted();
        file.size = phone.written;
      },
    }),
  },
}));
vi.mock('../../../offline/download-task-retention', () => ({
  retainDownloadTask: (task: unknown) => phone.retained.add(task),
  releaseDownloadTaskAfterNativeCompletion: (task: unknown) => phone.retained.delete(task),
}));
vi.mock('../../auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
}));
vi.mock('../../cache-dir-io', () => ({ measureFreeCacheSpaceBytes: () => phone.free }));
vi.mock('../../temporary-share-image', () => ({
  reserveClip: (extension: string) => ({
    file: {
      uri: `cache/clip${extension}`,
      size: 0,
      get exists() {
        return this.size > 0;
      },
    },
    release: (handedOver: boolean) => phone.released.push(handedOver),
  }),
}));
vi.mock('../../video-post/climb-video-requests', () => ({ climbVideoPlayback: () => phone.links() }));

import { fetchVideoFile, VideoFileError } from '../video-file';

const unavailable = () =>
  Object.assign(new Error('no'), {
    response: { status: 200, errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
  });
const problemOf = async (signal = new AbortController().signal) => {
  const error: unknown = await fetchVideoFile('one', 1, signal).catch((reason: unknown) => reason);
  return error instanceof VideoFileError ? error.problem : error;
};

beforeEach(() => {
  Object.assign(phone, {
    account: 1,
    free: 900 * MB,
    during: async () => {},
    links: async () => ({ mp4Url: 'https://videos/one.mp4?key' }),
    downloads: [],
    written: 9 * MB,
    released: [],
  });
  phone.retained.clear();
});

describe('the file of a video posted here', () => {
  it('comes from its MP4 into the cache, and is let go of by whoever asked', async () => {
    const file = await fetchVideoFile('one', 1, new AbortController().signal);
    expect(phone.downloads).toEqual([{ url: 'https://videos/one.mp4?key', to: 'cache/clip.mp4' }]);
    expect(file).toMatchObject({ uri: 'cache/clip.mp4', bytes: 9 * MB });
    expect([phone.released, phone.retained.size]).toEqual([[], 0]);
    file.release(true);
    expect(phone.released).toEqual([true]);
  });

  it('is not asked for on a phone without room', async () => {
    phone.free = 50 * MB;
    expect(await problemOf()).toBe('phone-full');
    expect(phone.downloads).toEqual([]);
  });

  it('leaves nothing behind when the phone fills up on the way', async () => {
    phone.during = async () => {
      phone.free = 1 * MB;
      throw new Error('ENOSPC');
    };
    expect(await problemOf()).toBe('phone-full');
    expect([phone.released, phone.retained.size]).toEqual([[false], 0]);
  });

  it('says when the video is not there any more, rather than to try again', async () => {
    phone.links = async () => {
      throw unavailable();
    };
    expect(await problemOf()).toBe('gone');
    phone.links = async () => {
      throw new Error('Network request failed');
    };
    expect(await problemOf()).toBe('failed');
  });

  it('is no video when it came in empty', async () => {
    phone.written = 0;
    expect(await problemOf()).toBe('failed');
    expect(phone.released).toEqual([false]);
  });

  it('is thrown away when they stopped it', async () => {
    const stop = new AbortController();
    phone.during = async () => stop.abort();
    expect(await problemOf(stop.signal)).toBe('failed');
    expect(phone.released).toEqual([false]);
  });

  it('is not even started for an account that signed out while the links came', async () => {
    phone.links = async () => {
      phone.account = 2;
      return { mp4Url: 'https://videos/one.mp4?key' };
    };
    expect(await problemOf()).toBe('failed');
    expect(phone.downloads).toEqual([]);
  });

  it('is thrown away for an account that signed out during the download', async () => {
    phone.during = async () => {
      phone.account = 2;
    };
    expect(await problemOf()).toBe('failed');
    expect(phone.released).toEqual([false]);
  });
});
