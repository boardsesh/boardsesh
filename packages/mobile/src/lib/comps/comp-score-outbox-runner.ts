import {
  addTap,
  applyFailure,
  applyResults,
  clearCategoryWait,
  clearWaits,
  discardWaiting,
  dismissRefusal,
  emptyOutbox,
  markSending,
  nextRetryAt,
  parseOutbox,
  retryCategory,
  serializeOutbox,
  takeBatch,
  type CompOutboxState,
  type CompTap,
  type CompTapResult,
} from './comp-score-outbox';

/** Everything the outbox does outside its own state, injected so it can be tested. */
export type CompOutboxIO<Base> = {
  /** The saved outbox of one account, or null. */
  load: (ownerId: string) => string | null;
  save: (ownerId: string, text: string) => void;
  /**
   * Saved text this version can't read (a newer version wrote it, then an
   * update was rolled back), copied aside before this account's next tap
   * writes over it.
   */
  keepUnreadable?: (ownerId: string, text: string) => void;
  send: (
    categoryUuid: string,
    taps: readonly CompTap[],
  ) => Promise<{ results: readonly CompTapResult[]; snapshot: Base | null }>;
  /** `retry` for anything sending again could fix; `refused` for a verdict on the batch itself. */
  classify: (error: unknown) => 'retry' | 'refused';
  /** The comp's newest snapshot on this phone, read just before a send. */
  captureBase: (compUuid: string) => Base | null;
  /** The snapshot a batch's answer carried. */
  onSnapshot: (compUuid: string, snapshot: Base, receivedAtMs: number) => void;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

export type CompScoreOutbox<Base> = {
  /** Switch to another account's outbox (null when signed out). The old one stays saved. */
  setOwner: (ownerId: string | null) => void;
  getOwner: () => string | null;
  /** False when no account is signed in: a tap needs an owner to be kept. */
  enqueue: (tap: CompTap) => boolean;
  /** Send now, ending every wait and this category's block (the judge pressed Try again). */
  flush: (categoryUuid: string) => void;
  /** Send now if only a wait holds it back (the phone came online, the app came back). A block stays. */
  wake: () => void;
  discard: (categoryUuid: string) => void;
  /** The judge dismissed the line saying a refused tap didn't count. */
  dismissRefusal: (tapId: string) => void;
  getState: () => CompOutboxState<Base>;
  subscribe: (listener: () => void) => () => void;
};

/**
 * The outbox's engine: keeps one account's taps in storage, sends them in
 * order one batch at a time, retries with a growing wait, and hands each
 * answer's snapshot on. A tap is written to storage before it is sent, and
 * only an answer from the server takes it off the waiting list.
 *
 * Sign-out keeps the taps: they stay saved under the account that made them
 * and go out when it signs in again. An answer that lands after the account
 * changed is dropped; the taps are still saved as waiting, and sending them
 * again records nothing new.
 */
export function createCompScoreOutbox<Base>(io: CompOutboxIO<Base>): CompScoreOutbox<Base> {
  let ownerId: string | null = null;
  let state: CompOutboxState<Base> = emptyOutbox();
  /** Moves on with every owner change, so a late answer can tell it is stale. */
  let generation = 0;
  let timer: unknown = null;
  const listeners = new Set<() => void>();

  const commit = (next: CompOutboxState<Base>) => {
    if (next === state) {
      return;
    }
    state = next;
    if (ownerId !== null) {
      io.save(ownerId, serializeOutbox(state));
    }
    for (const listener of listeners) {
      listener();
    }
  };

  const cancelTimer = () => {
    if (timer !== null) {
      io.clearTimer(timer);
      timer = null;
    }
  };

  const pump = () => {
    cancelTimer();
    if (ownerId === null) {
      return;
    }
    const now = io.now();
    const batch = takeBatch(state, now);
    if (!batch) {
      const retryAt = state.inFlight ? null : nextRetryAt(state);
      if (retryAt !== null) {
        timer = io.setTimer(pump, Math.max(0, retryAt - now));
      }
      return;
    }
    const sentGeneration = generation;
    commit(markSending(state, batch, now, io.captureBase(batch.compUuid)));
    io.send(batch.categoryUuid, batch.taps).then(
      ({ results, snapshot }) => {
        if (sentGeneration !== generation) {
          return;
        }
        // The cache takes the answer's snapshot first, so the pad never folds
        // these taps onto a snapshot without them once they leave the list. A
        // cache that throws must not leave the batch in flight for good.
        if (snapshot !== null) {
          try {
            io.onSnapshot(batch.compUuid, snapshot, io.now());
          } catch {
            // The stream sends the same state again; the answers still count.
          }
        }
        // A refused tap goes into the history as refused; the pad reads its
        // line from there, so it is still shown after a relaunch.
        commit(applyResults(state, batch.categoryUuid, results).state);
        pump();
      },
      (error: unknown) => {
        if (sentGeneration !== generation) {
          return;
        }
        commit(applyFailure(state, batch.categoryUuid, io.now(), io.classify(error)));
        pump();
      },
    );
  };

  return {
    setOwner(nextOwnerId) {
      if (nextOwnerId === ownerId) {
        return;
      }
      cancelTimer();
      generation += 1;
      ownerId = nextOwnerId;
      const text = nextOwnerId === null ? null : io.load(nextOwnerId);
      const loaded = parseOutbox<Base>(text);
      if (loaded === null && nextOwnerId !== null && text) {
        // Only a newer app version could write it: keep a copy before this
        // account's next tap saves over it.
        io.keepUnreadable?.(nextOwnerId, text);
      }
      state = loaded ?? emptyOutbox<Base>();
      for (const listener of listeners) {
        listener();
      }
      pump();
    },
    getOwner: () => ownerId,
    enqueue(tap) {
      if (ownerId === null) {
        return false;
      }
      const added = addTap(state, tap);
      // A new tap tries its category at once instead of waiting out the
      // backoff: the judge is at the wall, and the network may be back. A
      // block stays a block.
      commit(added === state ? state : clearCategoryWait(added, tap.categoryUuid));
      if (!state.inFlight) {
        pump();
      }
      return true;
    },
    flush(categoryUuid) {
      commit(retryCategory(state, categoryUuid));
      pump();
    },
    wake() {
      commit(clearWaits(state));
      pump();
    },
    discard(categoryUuid) {
      commit(discardWaiting(state, categoryUuid));
      pump();
    },
    dismissRefusal(tapId) {
      commit(dismissRefusal(state, tapId));
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
