import { reportHandledError } from './error-reporting';
import { AppState, Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from './auth-store';

const PNG_PREFIX = 'data:image/png;base64,';
const MAX_CARD_DATA_URL_LENGTH = 4 * 1024 * 1024;
const ANDROID_SHARE_GRACE_MS = 60_000;
const STALE_SHARE_MS = 24 * 60 * 60 * 1000;
const CARD_CACHE = 'boardsesh-session-cards';
const CLIP_CACHE = 'boardsesh-reel-clips';
let initialized = false;
let subscribed = false;
const cleanups = new Set<() => void>();

function shareDirectory(name: typeof CARD_CACHE | typeof CLIP_CACHE, generation: number): Directory {
  if (!initialized) {
    // A killed process loses the in-memory release timers. Reclaim only our
    // own files on the next share, never the picker's shared cache. Recent
    // Android grants may still be in use, so restart their foreground grace.
    for (const cache of [CARD_CACHE, CLIP_CACHE]) {
      const directory = new Directory(Paths.cache, cache);
      if (!directory.exists) {
        continue;
      }
      for (const entry of directory.list()) {
        if (entry instanceof File) {
          const recent = Date.now() - (entry.lastModified ?? Date.now()) < STALE_SHARE_MS;
          trackTemporaryFile(entry, generation)(recent);
        }
      }
    }
    initialized = true;
  }
  const directory = new Directory(Paths.cache, name);
  if (!directory.exists) {
    directory.create({ intermediates: true });
  }
  return directory;
}

export function validateShareImage(imageDataUrl: string, generation: number): void {
  if (!imageDataUrl.startsWith(PNG_PREFIX) || imageDataUrl.length > MAX_CARD_DATA_URL_LENGTH) {
    throw new Error('Invalid session card');
  }
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new Error('Integration account changed');
  }
}

/** Keep PNGs local to the app. Only Android readers need a grace period after handoff. */
export async function withTemporaryShareImage(
  imageDataUrl: string,
  generation: number,
  send: (uri: string) => Promise<void>,
  retainForReceiver = true,
): Promise<void> {
  validateShareImage(imageDataUrl, generation);
  const directory = shareDirectory(CARD_CACHE, generation);
  const file = new File(directory, `session-${randomUUID()}.png`);
  const release = trackTemporaryFile(file, generation);
  let shared = false;
  try {
    await file.write(imageDataUrl.slice(PNG_PREFIX.length), { encoding: 'base64' });
    if (!isAuthCredentialGenerationCurrent(generation)) {
      throw new Error('Integration account changed');
    }
    await send(file.uri);
    shared = true;
    // The chooser closing does not tell us that the athlete saved the card.
  } finally {
    release(retainForReceiver && shared);
  }
}

/** Expo exports the selected video to ImagePicker/<UUID>.<extension> on both platforms. */
export function stagePickedClip(uri: string, generation: number) {
  const folder = new Directory(Paths.cache, 'ImagePicker').uri.replace(/\/$/, '') + '/';
  const filename = uri.slice(folder.length);
  if (!uri.startsWith(folder) || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.[a-z\d]+$/i.test(filename)) {
    return undefined;
  }
  const file = new File(uri);
  try {
    if (!isAuthCredentialGenerationCurrent(generation) || !file.exists) {
      removeTemporaryFile(file);
      return undefined;
    }
    const directory = shareDirectory(CLIP_CACHE, generation);
    // Same-volume rename. Expo updates file.uri to point to the new location.
    file.moveSync(new File(directory, filename));
    // Picker metadata can describe the original asset, not the exported clip.
    const size = file.size;
    if (!Number.isFinite(size) || size <= 0) {
      removeTemporaryFile(file);
      return undefined;
    }
    return { uri: file.uri, release: trackTemporaryFile(file, generation) };
  } catch (error) {
    removeTemporaryFile(file);
    throw error;
  }
}

/**
 * A place in the cache for a clip that is about to be made there, with an extension such as `.mp4`. Call
 * `release` when nothing shows or sends it any more. It goes by itself when somebody else signs in.
 */
export function reserveClip(extension: string, generation: number) {
  const file = new File(shareDirectory(CLIP_CACHE, generation), `${randomUUID()}${extension}`);
  return { file, release: trackTemporaryFile(file, generation) };
}

/**
 * Instagram's handoff only reads from the app's cache. This copies in a clip that
 * lives somewhere else. Call `release` when nothing shows or sends the copy any more.
 */
export async function copyClipForSharing(uri: string, generation: number) {
  const extension = /\.[a-z\d]+$/i.exec(uri)?.[0] ?? '.mp4';
  const { file, release } = reserveClip(extension, generation);
  try {
    await new File(uri).copy(file);
  } catch (error) {
    release(false);
    throw error;
  }
  return { uri: file.uri, release };
}

/** Deletes a clip in the cache. With `handedOver`, Android's Instagram first gets time to read it. */
export function releaseClip(uri: string, generation: number, handedOver: boolean): void {
  trackTemporaryFile(new File(uri), generation)(handedOver);
}

function removeTemporaryFile(file: File) {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    reportHandledError(error, { tags: { source: 'integration', op: 'session-card-cleanup' } });
  }
}

function trackTemporaryFile(file: File, generation: number) {
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  let foregroundSubscription: ReturnType<typeof AppState.addEventListener> | undefined;
  const cleanup = () => {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
    }
    foregroundSubscription?.remove();
    removeTemporaryFile(file);
    cleanups.delete(cleanup);
  };
  if (!subscribed) {
    subscribeAuthCredentialGenerationChanges(() => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    });
    subscribed = true;
  }
  cleanups.add(cleanup);
  return (retainForReceiver: boolean) => {
    if (retainForReceiver && Platform.OS === 'android' && isAuthCredentialGenerationCurrent(generation)) {
      // Android may resolve the chooser before the receiver opens its URI.
      // Retain while away, then give the receiver a foreground grace period.
      const schedule = () => {
        if (cleanupTimer) {
          clearTimeout(cleanupTimer);
        }
        if (AppState.currentState === 'active') {
          cleanupTimer = setTimeout(cleanup, ANDROID_SHARE_GRACE_MS);
        }
      };
      foregroundSubscription = AppState.addEventListener('change', schedule);
      schedule();
    } else {
      cleanup();
    }
  };
}
