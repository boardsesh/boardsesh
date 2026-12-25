import type { Look } from './watch-look';

/** What this phone still has to send, for one account. */
export type KeptLooks = {
  account: string;
  /** They switched the history off, so there is nothing to keep. */
  isOff: boolean;
  looks: readonly Look[];
};

const amount = (kept: unknown) => (typeof kept === 'number' && Number.isInteger(kept) && kept >= 0 ? kept : 0);

function readLook(kept: unknown): Look[] {
  const { id, watchedAt, ...how } = (kept ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || typeof watchedAt !== 'string' || !Number.isFinite(Date.parse(watchedAt))) {
    return [];
  }
  if (typeof how.watchedMs !== 'number') {
    return [{ id, watchedAt }];
  }
  return [
    {
      id,
      watchedAt,
      furthestMs: amount(how.furthestMs),
      watchedMs: amount(how.watchedMs),
      replays: amount(how.replays),
      slowedDown: how.slowedDown === true,
      openedClimb: how.openedClimb === true,
      putOnBoard: how.putOnBoard === true,
    },
  ];
}

/** Null for anything that isn't this account's. */
export function readKeptLooks(stored: string | null, account: string): KeptLooks | null {
  try {
    const kept = JSON.parse(stored ?? 'null') as Record<string, unknown> | null;
    if (kept?.account !== account) {
      return null;
    }
    return {
      account,
      isOff: kept.isOff === true,
      looks: Array.isArray(kept.looks) ? kept.looks.flatMap(readLook) : [],
    };
  } catch {
    return null;
  }
}

export const hasDetail = (look: Look) => look.watchedMs !== undefined;
/** Only that they watched it, and when. */
export const withoutDetail = ({ id, watchedAt }: Look): Look => ({ id, watchedAt });
export const isSameLook = (one: Look, other: Look) => one.id === other.id && one.watchedAt === other.watchedAt;
