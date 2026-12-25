import { createMMKV } from 'react-native-mmkv';
import { captureAuthCredentialGeneration } from '../auth-store';
import { nowMs } from '../clock';
import { getConsentSnapshot, isAttributionAuthorityGranted, subscribeConsent } from '../consent-state';
import { isSignedInAs } from '../is-signed-in-as';
import { sendLooks } from './watch-requests';
import { WatchLook } from './watch-look';
import { WatchQueue, type WatchQueueIO } from './watch-queue';

// Its own MMKV instance with one key, for the one account it names.
const STORAGE_ID = 'boardsesh-video-watches-v1';
const KEY = 'looks';

let opened: ReturnType<typeof createMMKV> | null = null;
const storage = () => (opened ??= createMMKV({ id: STORAGE_ID }));

/** A phone that can't read or write its storage still sends the looks of this run. */
function quietly<Answer>(use: () => Answer): Answer | null {
  try {
    return use();
  } catch {
    return null;
  }
}

/** False for a moment after every start and sign-in. */
export function isConsentKnown(): boolean {
  const { loaded, authSettled, accountResolved, flagsResolved } = getConsentSnapshot();
  return loaded && authSettled && accountResolved && flagsResolved;
}

/**
 * Their own Allow, not the "on" outside the regions where we ask: that one isn't on the account, so the server
 * would throw the detail away.
 */
function mayTellHow(): ReturnType<WatchQueueIO['mayTellHow']> {
  if (isAttributionAuthorityGranted()) {
    return 'yes';
  }
  return isConsentKnown() ? 'no' : 'unknown';
}

export const videoWatches = new WatchQueue({
  storage: {
    read: () => quietly(() => storage().getString(KEY) ?? null),
    write: (looks) => quietly(() => storage().set(KEY, looks)),
    remove: () => quietly(() => storage().remove(KEY)),
  },
  send: sendLooks,
  now: nowMs,
  generation: captureAuthCredentialGeneration,
  isSignedInAs,
  mayTellHow,
});

/** For one page of the player. */
export const createWatchLook = () =>
  new WatchLook({
    now: nowMs,
    mayTellHow: isAttributionAuthorityGranted,
    onConsent: subscribeConsent,
    keep: (look, generation) => videoWatches.keep(look, generation),
  });
