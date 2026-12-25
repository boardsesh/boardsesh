import { createMMKV } from 'react-native-mmkv';
import type { ClimbVideoAccess } from './climb-video-requests';

// What the server last said this account may do with climb videos. Without it a start with no signal,
// in a gym below ground, would hide the way in to a queue that waits for a signal by itself. It only
// decides what is on the screen: the server still refuses a video that may not be posted. The record is
// served to the account in it and to nobody else, and every way out of an account forgets it
// (`clearAccountScopedCaches`).

type AccessStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
type KeptAccess = ClimbVideoAccess & { account: string };

const STORAGE_ID = 'boardsesh-climb-video-access-v1';
const KEY = 'access';

let opened: AccessStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: STORAGE_ID }));

/** Null when nothing was kept for this account. */
export function readKeptAccess(account: string): ClimbVideoAccess | null {
  try {
    const kept = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<KeptAccess> | null;
    if (kept?.account !== account) {
      return null;
    }
    return {
      canPost: kept.canPost === true,
      canWatch: kept.canWatch === true,
      commentsOpen: kept.commentsOpen === true,
      rulesAccepted: kept.rulesAccepted === true,
      rulesVersion: typeof kept.rulesVersion === 'number' ? kept.rulesVersion : 0,
      postingStopped: kept.postingStopped === true,
    };
  } catch {
    return null;
  }
}

export function keepAccess(account: string, access: ClimbVideoAccess): void {
  const { canPost, canWatch, commentsOpen, rulesAccepted, rulesVersion, postingStopped } = access;
  const kept: KeptAccess = { account, canPost, canWatch, commentsOpen, rulesAccepted, rulesVersion, postingStopped };
  try {
    storage().set(KEY, JSON.stringify(kept));
  } catch {
    // Not kept: a start without a signal shows no way in, and the next answer is kept again.
  }
}

export function forgetKeptAccess(): void {
  try {
    storage().remove(KEY);
  } catch {
    // Nothing to forget.
  }
}
