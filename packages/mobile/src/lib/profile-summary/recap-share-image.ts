import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { AppState, Platform, Share } from 'react-native';
import { isAuthCredentialGenerationCurrent } from '../auth-store';
import { reportHandledError } from '../error-reporting';

/**
 * What the share sheet told us. `opened`: the sheet showed and closed, and the platform does not
 * say whether anything was sent (expo-sharing on both platforms, React Native's `Share` on
 * Android). `shared` and `dismissed` only where the platform answers (React Native's `Share` on
 * iOS, the Web Share API).
 */
export type RecapImageShareOutcome = 'shared' | 'dismissed' | 'opened';

export type ShareRecapImageInput = {
  /** The signed share card URL from `createProfileRecapShareLink`. */
  url: string;
  /** The share sheet's title on Android. */
  title: string;
  /** The account the link was minted for: a sign-out mid-download shares nothing. */
  generation: number;
  /** False once the climber has left the recap: the sheet stays shut and the share reads `dismissed`. */
  shouldOpen: () => boolean;
};

// Android can resolve the chooser before the receiving app has read the file.
const ANDROID_SHARE_GRACE_MS = 60_000;
let directoryReady = false;

function cardDirectory(): Directory {
  const directory = new Directory(Paths.cache, 'boardsesh-recap-cards');
  // Cards left by an earlier launch go: each one is a private month of sends.
  if (!directoryReady) {
    if (directory.exists) {
      directory.delete();
    }
    directory.create({ intermediates: true });
    directoryReady = true;
  }
  return directory;
}

function deleteCard(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    reportHandledError(error, { tags: { source: 'profile-recap', op: 'card-cleanup' } });
  }
}

/** Keep the card while the climber is away, then give the receiving app a foreground minute. */
function deleteCardAfterAndroidGrace(file: File): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    subscription.remove();
    deleteCard(file);
  };
  const schedule = () => {
    if (timer) {
      clearTimeout(timer);
    }
    if (AppState.currentState === 'active') {
      timer = setTimeout(finish, ANDROID_SHARE_GRACE_MS);
    }
  };
  const subscription = AppState.addEventListener('change', schedule);
  schedule();
}

/** The link alone, when this device cannot share a file. */
async function shareRecapLink(url: string, title: string): Promise<RecapImageShareOutcome> {
  const result = await Share.share(Platform.OS === 'ios' ? { url } : { message: url, title }, { dialogTitle: title });
  if (Platform.OS !== 'ios') {
    return 'opened';
  }
  return result.action === Share.sharedAction ? 'shared' : 'dismissed';
}

/**
 * Downloads the recap card and opens the share sheet with the image itself, so a friend sees the
 * picture without following a link. The file lives in the cache only as long as the sheet needs it.
 */
export async function shareRecapImage({
  url,
  title,
  generation,
  shouldOpen,
}: ShareRecapImageInput): Promise<RecapImageShareOutcome> {
  if (!(await isAvailableAsync())) {
    return shouldOpen() ? shareRecapLink(url, title) : 'dismissed';
  }
  const file = new File(cardDirectory(), `recap-${randomUUID()}.png`);
  let opened = false;
  try {
    await File.downloadFileAsync(url, file, { idempotent: true });
    if (!isAuthCredentialGenerationCurrent(generation)) {
      throw new Error('Account changed while the recap card downloaded');
    }
    if (!shouldOpen()) {
      return 'dismissed';
    }
    await shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: title });
    opened = true;
    return 'opened';
  } finally {
    if (opened && Platform.OS === 'android') {
      deleteCardAfterAndroidGrace(file);
    } else {
      deleteCard(file);
    }
  }
}
