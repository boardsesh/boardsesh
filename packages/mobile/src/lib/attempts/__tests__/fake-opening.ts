import { vi } from 'vitest';
import {
  VideoLibraryError,
  type LibraryErrorCode,
  type OpenVideo,
  type VideoOpening,
} from '../../../../modules/video-intake/src/library-contract';

/** One video on its way out of the phone's library, which a test opens, fails or lets the screen stop. */
export function fakeOpening() {
  const { promise, resolve, reject } = Promise.withResolvers<OpenVideo>();
  promise.catch(() => {});
  const listeners = new Set<(fraction: number) => void>();
  const release = vi.fn(() => reject(new VideoLibraryError('cancelled')));
  return {
    opening: { opened: promise, onProgress: (listener) => void listeners.add(listener), release } as VideoOpening,
    release,
    opens: (uri: string) => resolve({ uri, durationMs: 12_000, isCopy: false }),
    fails: (code: LibraryErrorCode) => reject(new VideoLibraryError(code)),
    progress: (fraction: number) => listeners.forEach((listener) => listener(fraction)),
  };
}

/** Everything a screen asked the archive to open, in order. */
export function fakeOpenings() {
  const asked: ({ id: string; network: boolean } & ReturnType<typeof fakeOpening>)[] = [];
  const openVideo = vi.fn((id: string, { network }: { network: boolean }) => {
    const one = fakeOpening();
    asked.push({ id, network, ...one });
    return one.opening;
  });
  return { asked, openVideo };
}
