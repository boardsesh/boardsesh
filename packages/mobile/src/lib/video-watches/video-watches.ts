import { createMMKV } from 'react-native-mmkv';
import { captureAuthCredentialGeneration } from '../auth-store';
import { nowMs } from '../clock';
import { subscribeConsent } from '../consent-state';
import { isSignedInAs } from '../is-signed-in-as';
import { detailAllow, hearWatchHistory, isDetailUnasked, mayTellHow } from './watch-detail';
import { WatchLook } from './watch-look';
import { WatchQueue } from './watch-queue';
import { sendLooks, type WatchHistory } from './watch-requests';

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

type SentListener = (videoIds: readonly string[]) => void;
const sentListeners = new Set<SentListener>();
/** Calls with the videos of each batch of looks that the server took. Returns the way to stop. */
export function onWatchesSent(listener: SentListener): () => void {
  sentListeners.add(listener);
  return () => {
    sentListeners.delete(listener);
  };
}

export const videoWatches = new WatchQueue({
  storage: {
    read: () => quietly(() => storage().getString(KEY) ?? null),
    write: (looks) => quietly(() => storage().set(KEY, looks)),
    remove: () => quietly(() => storage().remove(KEY)),
  },
  send: async (looks, sentAt, signal) => {
    await sendLooks(looks, sentAt, signal);
    const videoIds = looks.map(({ id }) => id);
    sentListeners.forEach((listener) => listener(videoIds));
  },
  now: nowMs,
  generation: captureAuthCredentialGeneration,
  isSignedInAs,
  mayTellHow,
});

/** For one page of the player. */
export const createWatchLook = () =>
  new WatchLook({
    now: nowMs,
    detailAllow,
    onConsent: subscribeConsent,
    keep: (look, generation) => videoWatches.keep(look, generation),
  });

/** Strips what may not be told from the looks that wait, and sends them once it is known what may. */
export function settleDetail() {
  const how = mayTellHow();
  if (how === 'no') {
    videoWatches.dropDetail();
  }
  if (how !== 'unknown') {
    videoWatches.flush();
  }
}

/** For Settings, and for the start of the app: how their history stands at the server. */
export async function askWatchHistory(): Promise<WatchHistory> {
  const history = await hearWatchHistory();
  if (history.isOn) {
    settleDetail();
  }
  return history;
}

/** The sign-in for which the server has said this start how the history stands, and the one it is being asked for. */
let heardFor: number | null = null;
let learningFor: number | null = null;

/**
 * Asks about their history where this phone needs it: whether how they watch may be told, and whether the
 * history is on again when it was off here. Never throws. Without an answer nothing changes: what is off stays
 * off, and how they watch stays untold.
 */
export async function learnWatchHistory(): Promise<void> {
  const { switched } = videoWatches;
  const generation = captureAuthCredentialGeneration();
  learningFor = generation;
  try {
    const { isOn } = await askWatchHistory();
    // Not when they turned the switch meanwhile, or signed out: this was asked before that.
    if (switched === videoWatches.switched) {
      videoWatches.setOff(!isOn);
      heardFor = generation;
    }
  } catch {
    // Asked again when they come back to the app or find a signal.
  } finally {
    if (learningFor === generation) {
      learningFor = null;
    }
  }
}

/**
 * For the crew rings: the same, once per sign-in and start of the app. A phone where the history was never off
 * doesn't ask by itself. Call it at every visit, as it asks again after a failure.
 */
export function learnWatchHistoryOnce(): void {
  const generation = captureAuthCredentialGeneration();
  if (heardFor !== generation && learningFor !== generation) {
    void learnWatchHistory();
  }
}

/** The same, only when there is an Allow that nobody asked the server about yet. */
export const learnDetail = () => {
  if (isDetailUnasked()) {
    void learnWatchHistory();
  }
};
