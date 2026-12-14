import { reportHandledError } from '../error-reporting';
import { AppState, Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../auth-store';

const PNG_PREFIX = 'data:image/png;base64,';
const MAX_CARD_DATA_URL_LENGTH = 4 * 1024 * 1024;
const ANDROID_SHARE_GRACE_MS = 60_000;
let initialized = false;
const cleanups = new Set<() => void>();

function cardDirectory(): Directory {
  return new Directory(Paths.cache, 'boardsesh-session-cards');
}

/** A short-lived image file for the OS share sheet; no public hosting is needed. */
export async function shareSessionCard(imageDataUrl: string, title: string, generation: number): Promise<void> {
  if (!imageDataUrl.startsWith(PNG_PREFIX) || imageDataUrl.length > MAX_CARD_DATA_URL_LENGTH) {
    throw new Error('Invalid session card');
  }
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new Error('Integration account changed');
  }
  if (!(await isAvailableAsync())) {
    throw new Error('Image sharing unavailable');
  }
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new Error('Integration account changed');
  }
  const directory = cardDirectory();
  if (!initialized) {
    if (directory.exists) {
      directory.delete();
    }
    directory.create({ intermediates: true });
    subscribeAuthCredentialGenerationChanges(() => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    });
    initialized = true;
  }
  const file = new File(directory, `session-${randomUUID()}.png`);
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
  cleanups.add(cleanup);
  let shared = false;
  try {
    await file.write(imageDataUrl.slice(PNG_PREFIX.length), { encoding: 'base64' });
    if (!isAuthCredentialGenerationCurrent(generation)) {
      throw new Error('Integration account changed');
    }
    await shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: title });
    shared = true;
    // The chooser closing does not tell us that the athlete saved the card.
  } finally {
    if (shared && Platform.OS === 'android' && isAuthCredentialGenerationCurrent(generation)) {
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
  }
}
