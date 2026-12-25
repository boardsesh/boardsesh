import { WATCH_DETAIL_COPY_VERSION } from '@boardsesh/consent';
import { captureAuthCredentialGeneration } from '../auth-store';
import { getConsentSnapshot, isAttributionAuthorityGranted } from '../consent-state';
import { watchHistory, type WatchHistory } from './watch-requests';

/**
 * Whether how a climber watches may be kept on this phone and sent. It takes their own Allow, and that Allow has
 * to be to a text that named it. The account knows which text that was and this phone doesn't, so it asks.
 *
 * An Allow is named after the account, the sign-in and the moment it was given: what the server says about one
 * Allow never counts for another.
 */
type Allow = string;

/** What the server said, and about which Allow. */
let answer: { allow: Allow; isKept: boolean } | null = null;
/** The Allow it is being asked about now. */
let asking: Allow | null = null;

/** Their own Allow to any text. Null when there is none, undefined as long as this phone doesn't know. */
function ownAllow(): Allow | null | undefined {
  // Not the "on" outside the regions where we ask: that is nobody's answer. First, because in a browser this reads
  // the cookie of the website, which can change what is read below.
  const isAllowed = isAttributionAuthorityGranted();
  const { record, loaded, settled, authSettled, accountResolved, flagsResolved, accountId } = getConsentSnapshot();
  if (record?.analytics === 'denied') {
    return null;
  }
  // So for a moment after every start and sign-in, and each time they come back to the app.
  if (!loaded || !settled || !authSettled || !accountResolved || !flagsResolved) {
    return undefined;
  }
  return isAllowed && record ? JSON.stringify([accountId, captureAuthCredentialGeneration(), record.decidedAt]) : null;
}

/**
 * The Allow under which how they watch may be kept, right now. Null when it may not. Undefined when that isn't
 * known: before the server answered, without a signal, or from a server that is too old to say. Then it may not
 * either, but what was kept under an Allow can wait for the answer.
 */
export function detailAllow(): Allow | null | undefined {
  const allow = ownAllow();
  if (!allow) {
    return allow;
  }
  const { record, accountId } = getConsentSnapshot();
  // Given on this phone, and not at the account yet. After that the server is asked like for any other.
  if (record?.ownerAccountId === accountId && (record.copyVersion ?? 0) >= WATCH_DETAIL_COPY_VERSION) {
    return allow;
  }
  if (answer?.allow !== allow) {
    return undefined;
  }
  return answer.isKept ? allow : null;
}

export function mayTellHow(): 'yes' | 'no' | 'unknown' {
  const allow = detailAllow();
  if (allow === undefined) {
    return 'unknown';
  }
  return allow === null ? 'no' : 'yes';
}

/** Whether there is an Allow about which the server still has to be asked. */
export function isDetailUnasked(): boolean {
  const allow = ownAllow();
  return typeof allow === 'string' && allow !== asking && detailAllow() === undefined;
}

/** Asks how their history stands, and remembers what it says about the Allow there was when it was asked. */
export async function hearWatchHistory(): Promise<WatchHistory> {
  const allow = ownAllow() ?? null;
  asking = allow;
  try {
    const history = await watchHistory();
    if (allow !== null) {
      answer = { allow, isKept: history.hasDetail };
    }
    return history;
  } finally {
    if (asking === allow) {
      asking = null;
    }
  }
}
