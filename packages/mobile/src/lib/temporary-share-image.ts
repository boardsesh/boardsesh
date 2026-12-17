import { reportHandledError } from './error-reporting';
import { AppState, Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from './auth-store';

const PNG_PREFIX = 'data:image/png;base64,';
const MAX_CARD_DATA_URL_LENGTH = 4 * 1024 * 1024;
const ANDROID_SHARE_GRACE_MS = 60_000;
let initialized = false;
let subscribed = false;
const cleanups = new Set<() => void>();

function cardDirectory(): Directory {
  return new Directory(Paths.cache, 'boardsesh-session-cards');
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
  const directory = cardDirectory();
  if (!initialized) {
    if (directory.exists) {
      directory.delete();
    }
    directory.create({ intermediates: true });
    initialized = true;
  }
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

/** Only the picker's generated copy is ours. Never remove a library asset or another app file. */
export function trackPickedClip(uri: string, generation: number) {
  const folder = new Directory(Paths.cache, 'ImagePicker').uri.replace(/\/$/, '') + '/';
  if (!uri.startsWith(folder) || !/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(uri.slice(folder.length))) {
    return undefined;
  }
  return trackTemporaryFile(new File(uri), generation);
}

function trackTemporaryFile(file: File, generation: number) {
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  let foregroundSubscription: ReturnType<typeof AppState.addEventListener> | undefined;
  const cleanup = () => {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
    }
    foregroundSubscription?.remove();
    try {
      if (file.exists) {
        file.delete();
      }
    } catch (error) {
      reportHandledError(error, { tags: { source: 'integration', op: 'session-card-cleanup' } });
    } finally {
      cleanups.delete(cleanup);
    }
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
