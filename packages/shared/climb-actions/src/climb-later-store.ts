import { isClimbLaterSentBy, type ClimbLaterTick } from './climb-later-send-rule';

/** One saved climb: the shape of `ClimbLaterEntry` in the schema. */
export type ClimbLaterSave = {
  boardType: string;
  climbUuid: string;
  /** The wall angle it was saved at, when known. */
  angle: number | null;
  isMirror: boolean;
  savedAt: string;
};

export type ClimbLaterRef = Pick<ClimbLaterSave, 'boardType' | 'climbUuid'>;

/**
 * - `loading`: nothing has answered yet for this account.
 * - `ready`: the saves are known.
 * - `unsupported`: the server has no Climb later, so there is nothing to offer.
 */
export type ClimbLaterStatus = 'loading' | 'ready' | 'unsupported';

/** One tap, from the flip on screen until its write has settled. */
export type ClimbLaterToggle = {
  /**
   * Call once, when the write is safe or has failed. Returns false only when
   * this tap was undone on screen, so its button can say so.
   */
  settle: (succeeded: boolean) => boolean;
};

type PendingClimb = {
  inFlight: number;
  newest: number;
  newestFailed: boolean;
  /** What the newest successful write left, or the state before the first tap. */
  confirmed: ClimbLaterSave | undefined;
  confirmedToken: number;
};

const NO_SAVES: readonly ClimbLaterSave[] = [];

const climbKey = ({ boardType, climbUuid }: ClimbLaterRef) => `${boardType}:${climbUuid}`;

function isSameSave(left: ClimbLaterSave | undefined, right: ClimbLaterSave | undefined): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.savedAt === right.savedAt &&
      left.angle === right.angle &&
      left.isMirror === right.isMirror)
  );
}

/**
 * Every climb one account has saved for later, with a subscription per climb:
 * a list row asks for its own climb, a map read, and renders again only when
 * that climb changes. No React and no I/O, so any app can point
 * `useSyncExternalStore` at it.
 */
export class ClimbLaterStore {
  private saves = new Map<string, ClimbLaterSave>();
  private sortedSaves: readonly ClimbLaterSave[] | null = null;
  private status: ClimbLaterStatus = 'loading';
  private pending = new Map<string, PendingClimb>();
  private tokenCounter = 0;
  /** Counts single-climb writes, so a read can tell which climbs moved under it. */
  private writeClock = 0;
  private stamps = new Map<string, number>();
  /** Counts resets, so a write begun for one account cannot settle into the next. */
  private epoch = 0;
  private climbListeners = new Map<string, Set<() => void>>();
  private listeners = new Set<() => void>();

  getStatus = (): ClimbLaterStatus => this.status;

  /** The save, or undefined. The same object until the save changes. */
  getSave(climb: ClimbLaterRef): ClimbLaterSave | undefined {
    return this.saves.get(climbKey(climb));
  }

  getCount = (): number => this.saves.size;

  /** Every save, newest first. The same array until something changes. */
  getSaves = (): readonly ClimbLaterSave[] => {
    this.sortedSaves ??=
      this.saves.size === 0
        ? NO_SAVES
        : [...this.saves.values()].sort((left, right) => {
            if (left.savedAt === right.savedAt) {
              return 0;
            }
            return left.savedAt < right.savedAt ? 1 : -1;
          });
    return this.sortedSaves;
  };

  /** Told when this climb is saved, taken off or re-saved, and when the status changes. */
  subscribeToClimb(climb: ClimbLaterRef, listener: () => void): () => void {
    const key = climbKey(climb);
    const climbListeners = this.climbListeners.get(key) ?? new Set();
    this.climbListeners.set(key, climbListeners.add(listener));
    return () => {
      climbListeners.delete(listener);
      if (climbListeners.size === 0 && this.climbListeners.get(key) === climbListeners) {
        this.climbListeners.delete(key);
      }
    };
  }

  /** Told about any change: for a count or the whole list. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Take this before starting a read and hand it to `replaceAll`. */
  getWriteStamp = (): number => this.writeClock;

  /**
   * Take a full read as the truth. A climb tapped since the read began, or with
   * a tap still being written, keeps what the climber sees: the answer may be
   * from before the tap.
   */
  replaceAll(saves: readonly ClimbLaterSave[], startedAtStamp: number): void {
    const next = new Map<string, ClimbLaterSave>();
    for (const save of saves) {
      const key = climbKey(save);
      const current = this.saves.get(key);
      next.set(key, current && isSameSave(current, save) ? current : save);
    }
    for (const key of this.stamps.keys()) {
      if (!this.pending.has(key) && (this.stamps.get(key) ?? 0) <= startedAtStamp) {
        continue;
      }
      const current = this.saves.get(key);
      if (current) {
        next.set(key, current);
      } else {
        next.delete(key);
      }
    }
    const changed = new Set<string>();
    for (const key of [...this.saves.keys(), ...next.keys()]) {
      if (this.saves.get(key) !== next.get(key)) {
        changed.add(key);
      }
    }
    this.saves = next;
    const statusChanged = this.status !== 'ready';
    this.status = 'ready';
    if (changed.size > 0) {
      this.sortedSaves = null;
    }
    if (statusChanged) {
      this.notifyEveryone();
    } else if (changed.size > 0) {
      this.notify(changed);
    }
  }

  /** The server does not know Climb later: buttons go away until a read succeeds. */
  markUnsupported(): void {
    if (this.status !== 'unsupported') {
      this.status = 'unsupported';
      this.notifyEveryone();
    }
  }

  /** Another account, or none. A write still running for the last one no longer counts. */
  reset(): void {
    this.epoch += 1;
    this.saves = new Map();
    this.sortedSaves = null;
    this.pending.clear();
    this.stamps.clear();
    this.status = 'loading';
    this.notifyEveryone();
  }

  /**
   * Show a tap at once: `next` is the new save, or undefined to take the climb
   * off. When several taps on one climb are being written, the newest owns the
   * button. Its failure puts back the last state that was really written; an
   * older one's failure changes nothing.
   */
  beginToggle(climb: ClimbLaterRef, next: ClimbLaterSave | undefined): ClimbLaterToggle {
    const key = climbKey(climb);
    const epoch = this.epoch;
    this.tokenCounter += 1;
    const token = this.tokenCounter;
    const pending = this.pending.get(key) ?? {
      inFlight: 0,
      newest: token,
      newestFailed: false,
      confirmed: this.saves.get(key),
      confirmedToken: 0,
    };
    pending.inFlight += 1;
    pending.newest = token;
    pending.newestFailed = false;
    this.pending.set(key, pending);
    this.write(key, next);

    let settled = false;
    return {
      settle: (succeeded) => {
        if (settled || epoch !== this.epoch) {
          return true;
        }
        settled = true;
        pending.inFlight -= 1;
        if (pending.inFlight === 0) {
          this.pending.delete(key);
        }
        if (succeeded) {
          if (token > pending.confirmedToken) {
            pending.confirmed = next;
            pending.confirmedToken = token;
          }
        } else if (token === pending.newest) {
          pending.newestFailed = true;
        }
        // Stamped even when nothing moves: a read that began while the write was
        // running may hold the state from before it.
        this.write(key, pending.newestFailed ? pending.confirmed : this.saves.get(key));
        return succeeded || token !== pending.newest;
      },
    };
  }

  /**
   * A tick was just logged. Takes the climb off when the send rule says so,
   * without asking anyone for the list again.
   */
  noteTick(climb: ClimbLaterRef, tick: ClimbLaterTick): void {
    const save = this.getSave(climb);
    if (save && isClimbLaterSentBy(save, tick)) {
      this.write(climbKey(climb), undefined);
    }
  }

  private write(key: string, next: ClimbLaterSave | undefined): void {
    this.writeClock += 1;
    this.stamps.set(key, this.writeClock);
    if (isSameSave(this.saves.get(key), next)) {
      return;
    }
    if (next) {
      this.saves.set(key, next);
    } else {
      this.saves.delete(key);
    }
    this.sortedSaves = null;
    this.notify([key]);
  }

  private notify(keys: Iterable<string>): void {
    for (const key of keys) {
      for (const listener of [...(this.climbListeners.get(key) ?? [])]) {
        listener();
      }
    }
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  private notifyEveryone(): void {
    this.notify([...this.climbListeners.keys()]);
  }
}

export const climbLaterStore = new ClimbLaterStore();
