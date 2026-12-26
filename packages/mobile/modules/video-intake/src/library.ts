import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  VideoLibraryError,
  type LibraryAccess,
  type LibraryErrorCode,
  type LinkedVideo,
  type LinkLook,
  type OpenVideo,
  type PickedLink,
  type VideoLibrary,
  type VideoLink,
} from './library-contract';

export * from './library-contract';

type OpenProgress = { handle: string; fraction: number };

type VideoLibraryNativeModule = {
  access(): Promise<LibraryAccess>;
  ask(readChosen: boolean): Promise<{ access: LibraryAccess; chosen: LinkedVideo[] }>;
  extend(): Promise<{ chosen: LinkedVideo[]; skipped: number }>;
  link(job: string, holder: string): Promise<PickedLink[]>;
  look(links: readonly string[]): Promise<LinkLook[]>;
  still(link: string, atMs: number | null, edge: number): Promise<{ uri: string }>;
  open(handle: string, link: string, network: boolean): Promise<OpenVideo>;
  release(handle: string): Promise<void>;
  held(holder: string): Promise<VideoLink[]>;
  forget(holder: string, links: readonly string[]): Promise<void>;
  room(): Promise<{ used: number; most: number } | null>;
  save(key: string, uri: string, takenMs: number, holder: string): Promise<LinkedVideo>;
  saved(key: string): Promise<void>;
  makeAlbum(title: string): Promise<string>;
  fillAlbum(album: string, add: readonly string[], remove: readonly string[]): Promise<boolean>;
  sharedIds(links: readonly string[]): Promise<(string | null)[]>;
  fromSharedIds(ids: readonly string[]): Promise<(VideoLink | null)[] | null>;
  addListener(event: 'onVideoOpenProgress', listener: (progress: OpenProgress) => void): { remove(): void };
};

const CODES: readonly LibraryErrorCode[] = [
  'cloud',
  'offline',
  'full',
  'access',
  'gone',
  'unreadable',
  'cancelled',
  'busy',
  'unavailable',
];

/** Expo puts the text of the native error into the message. A new error leaves all of that behind. */
async function codesOnly<Answer>(answer: Promise<Answer>, otherwise: LibraryErrorCode): Promise<Answer> {
  try {
    return await answer;
  } catch (failure) {
    const { code } = (failure ?? {}) as { code?: unknown };
    throw new VideoLibraryError(CODES.find((known) => known === code) ?? otherwise);
  }
}

let openings = 0;

function overNative(native: VideoLibraryNativeModule): VideoLibrary {
  // Two screens can open the same video, so what is opened has a name of its own.
  const open: VideoLibrary['open'] = (link, { network }) => {
    const handle = `${Date.now()}-${(openings += 1)}`;
    const listeners = new Set<(fraction: number) => void>();
    const subscription = native.addListener('onVideoOpenProgress', (progress) => {
      if (progress.handle === handle) {
        listeners.forEach((listener) => listener(progress.fraction));
      }
    });
    let isReleased = false;
    const opened = codesOnly(native.open(handle, link, network), 'unreadable').finally(() => subscription.remove());
    return {
      opened,
      onProgress: (listener) => void listeners.add(listener),
      release: () => {
        if (isReleased) {
          return;
        }
        isReleased = true;
        listeners.clear();
        subscription.remove();
        // Whoever stopped listening doesn't want to hear about a cancelled opening either.
        opened.catch(() => undefined);
        native.release(handle).catch(() => undefined);
      },
    };
  };
  return {
    access: () => codesOnly(native.access(), 'unavailable'),
    ask: ({ readChosen }) => codesOnly(native.ask(readChosen), 'unavailable'),
    extend: () => codesOnly(native.extend(), 'unavailable'),
    link: (job, holder) => codesOnly(native.link(job, holder), 'unavailable'),
    look: (links) => codesOnly(native.look(links), 'unavailable'),
    still: (link, { atMs, edge }) => codesOnly(native.still(link, atMs, edge), 'unreadable'),
    open,
    held: (holder) => codesOnly(native.held(holder), 'unavailable'),
    forget: (holder, links) => codesOnly(native.forget(holder, links), 'unavailable'),
    room: () => codesOnly(native.room(), 'unavailable'),
    save: ({ key, uri, takenMs, holder }) => codesOnly(native.save(key, uri, takenMs, holder), 'unavailable'),
    saved: (key) => codesOnly(native.saved(key), 'unavailable'),
    makeAlbum: (title) => codesOnly(native.makeAlbum(title), 'unavailable'),
    fillAlbum: (album, { add, remove }) => codesOnly(native.fillAlbum(album, add, remove), 'unavailable'),
    sharedIds: (links) => codesOnly(native.sharedIds(links), 'unavailable'),
    fromSharedIds: (ids) => codesOnly(native.fromSharedIds(ids), 'unavailable'),
  };
}

// Null in a browser, in Expo Go and in every binary built before this module.
const nativeModule = requireOptionalNativeModule<VideoLibraryNativeModule>('BoardseshVideoLibrary');

export const videoLibrary: VideoLibrary | null = nativeModule ? overNative(nativeModule) : null;
