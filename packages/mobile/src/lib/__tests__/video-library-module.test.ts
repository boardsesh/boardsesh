import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoLink, VideoVersion } from '../../../modules/video-intake/src/library-contract';

const optionalModule = vi.hoisted(() => vi.fn());
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: optionalModule }));

const LINK = 'ph://1' as VideoLink;

async function libraryOver(native: Record<string, unknown>) {
  optionalModule.mockReturnValue(native);
  const { videoLibrary } = await import('../../../modules/video-intake/src/library');
  if (!videoLibrary) {
    throw new Error('there is no library');
  }
  return videoLibrary;
}

const nativeFailure = (code: string) =>
  Object.assign(new Error(`Call to function 'BoardseshVideoLibrary.open' failed: ph://9F98 IMG_1234.MOV`), { code });

function nativeOpening(open: () => Promise<unknown>) {
  const listeners = new Set<(progress: { handle: string; fraction: number }) => void>();
  return {
    listeners,
    open: vi.fn((_handle: string, _link: string, _network: boolean) => open()),
    release: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn((_event: string, listener: (progress: { handle: string; fraction: number }) => void) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    }),
  };
}

beforeEach(() => {
  vi.resetModules();
  optionalModule.mockReset();
});

describe('links to the phone’s library', () => {
  it('is not there on an older binary, or in a browser', async () => {
    optionalModule.mockReturnValue(null);
    expect((await import('../../../modules/video-intake/src/library')).videoLibrary).toBeNull();
    expect((await import('../../../modules/video-intake/src/library.web')).videoLibrary).toBeNull();
  });

  it('says a fixed code, and nothing of the phone', async () => {
    const library = await libraryOver({
      look: vi.fn().mockRejectedValue(nativeFailure('ERR_SOMETHING')),
      still: vi.fn().mockRejectedValueOnce(nativeFailure('cloud')).mockRejectedValueOnce(nativeFailure('ERR_X')),
    });
    const failure = await library.look([LINK]).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'VideoLibraryError', code: 'unavailable', message: 'unavailable' });
    expect(String((failure as Error).stack)).not.toMatch(/IMG_1234|9F98/);
    await expect(library.still(LINK, { atMs: null, edge: 10 })).rejects.toMatchObject({ code: 'cloud' });
    await expect(library.still(LINK, { atMs: 5, edge: 10 })).rejects.toMatchObject({ code: 'unreadable' });
  });

  it('opens each video under its own name, and tells only its own progress', async () => {
    let finish: (video: unknown) => void = () => undefined;
    const native = nativeOpening(() => new Promise((resolve) => (finish = resolve)));
    const library = await libraryOver(native);
    const one = library.open(LINK, { network: true });
    const two = library.open(LINK, { network: false });
    const [[first, , network], [second]] = native.open.mock.calls;
    expect(first).not.toBe(second);
    expect(network).toBe(true);

    const heard = vi.fn();
    two.onProgress(heard);
    native.listeners.forEach((listener) => listener({ handle: first, fraction: 0.2 }));
    native.listeners.forEach((listener) => listener({ handle: second, fraction: 0.4 }));
    expect(heard.mock.calls).toEqual([[0.4]]);

    finish({ uri: 'file:///x.mov', durationMs: 1, isCopy: false });
    await expect(two.opened).resolves.toMatchObject({ uri: 'file:///x.mov' });
    expect(native.listeners.size).toBe(1);
    one.release();
    expect(native.listeners.size).toBe(0);
  });

  it('releases once, and a cancelled opening that nobody waits for is not an unhandled failure', async () => {
    let fail: (failure: Error) => void = () => undefined;
    const native = nativeOpening(() => new Promise((_resolve, reject) => (fail = reject)));
    const library = await libraryOver(native);
    const opening = library.open(LINK, { network: false });
    opening.release();
    opening.release();
    fail(nativeFailure('cancelled'));
    expect(native.release).toHaveBeenCalledTimes(1);
    expect(native.release).toHaveBeenCalledWith(native.open.mock.calls[0][0]);
    await expect(opening.opened).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('isSameVersion', () => {
  const version: VideoVersion = {
    durationMs: 9000,
    width: 1080,
    height: 1920,
    edited: false,
    editedAtMs: null,
    bytes: null,
  };

  it('sees an edit, and not that the phone began to say more', async () => {
    const { isSameVersion } = await import('../../../modules/video-intake/src/library-contract');
    expect(isSameVersion(version, { ...version })).toBe(true);
    expect(isSameVersion(version, { ...version, editedAtMs: 5, bytes: 6 })).toBe(true);
    expect(isSameVersion({ ...version, editedAtMs: 4 }, { ...version, editedAtMs: 5 })).toBe(false);
    for (const change of [{ durationMs: 8000 }, { width: 1920 }, { height: 1080 }, { edited: true }]) {
      expect(isSameVersion(version, { ...version, ...change })).toBe(false);
    }
  });
});
