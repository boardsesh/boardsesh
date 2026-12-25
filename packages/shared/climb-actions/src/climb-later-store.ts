import { isClimbLaterSentBy, type ClimbLaterTick } from './climb-later-send-rule';

/** One saved climb: the shape of `ClimbLaterEntry` in the schema. */
export type ClimbLaterSave = {
  boardType: string;
  climbUuid: string;
  /** The wall angle it was saved at, when known. */
  angle: number | null;
  isMirror: boolean;
  savedAt: string;
  /**
   * Set when `climbUuid` is a duplicate: the climb the server shows for it. A
   * save keeps the uuid of the row that was tapped, and both rows read as saved.
   */
  canonicalUuid?: string;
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

const canonicalKey = (save: ClimbLaterSave | undefined): string | null =>
  save?.canonicalUuid ? climbKey({ boardType: save.boardType, climbUuid: save.canonicalUuid }) : null;

/** One save per climb, newest first: of two saved duplicates the newest, as the server lists them. */
export function newestPerClimb(saves: Iterable<ClimbLaterSave>): ClimbLaterSave[] {
  const listed = new Set<string>();
  const newestFirst = [...saves].sort((left, right) => {
    if (left.savedAt === right.savedAt) {
      return 0;
    }
    return left.savedAt < right.savedAt ? 1 : -1;
  });
  return newestFirst.filter((save) => {
    const key = canonicalKey(save) ?? climbKey(save);
    const isFirst = !listed.has(key);
    listed.add(key);
    return isFirst;
  });
}

function isSameSave(left: ClimbLaterSave | undefined, right: ClimbLaterSave | undefined): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.savedAt === right.savedAt &&
      left.angle === right.angle &&
      left.isMirror === right.isMirror &&
      left.canonicalUuid === right.canonicalUuid)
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
  /** From a climb to the key of its duplicate that was saved. May outlive that save. */
  private savedDuplicates = new Map<string, string>();
  /**
   * Saves of climbs sent since: held by the server and counted in its limit, but
   * not on the list. Null while the source of the list does not name them.
   */
  private sentKeys: Set<string> | null = null;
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
    return this.saves.get(this.savedKey(climb));
  }

  /** The key this climb is saved under: its own, or a duplicate's. */
  private savedKey(climb: ClimbLaterRef): string {
    const key = climbKey(climb);
    const duplicate = this.saves.has(key) ? undefined : this.savedDuplicates.get(key);
    return duplicate !== undefined && this.saves.has(duplicate) ? duplicate : key;
  }

  getCount = (): number => this.getSaves().length;

  /**
   * Every save the server holds, the climbs sent since included: what its limit
   * counts and Clear list removes, so it can be above zero on an empty list. Null
   * when this phone cannot say, which is when the list came from `myClimbLater`.
   */
  getHeldCount = (): number | null => (this.sentKeys === null ? null : this.saves.size + this.sentKeys.size);

  /**
   * One save per climb, newest first: of two saved duplicates the newest, as the
   * server lists them. The same array until something changes.
   */
  getSaves = (): readonly ClimbLaterSave[] => {
    this.sortedSaves ??= this.saves.size === 0 ? NO_SAVES : newestPerClimb(this.saves.values());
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
   * from before the tap. `sent` are the saves of climbs sent since, when known.
   */
  replaceAll(saves: readonly ClimbLaterSave[], startedAtStamp: number, sent?: readonly ClimbLaterRef[]): void {
    const heldBefore = this.getHeldCount();
    const nextSentKeys = sent ? new Set(sent.map(climbKey)) : null;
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
      if (this.sentKeys?.has(key)) {
        nextSentKeys?.add(key);
      } else {
        nextSentKeys?.delete(key);
      }
    }
    const changed = new Set<string>();
    for (const key of [...this.saves.keys(), ...next.keys()]) {
      if (this.saves.get(key) !== next.get(key)) {
        this.addRowsOf(changed, key, this.saves.get(key), next.get(key));
      }
    }
    this.saves = next;
    this.sentKeys = nextSentKeys;
    this.savedDuplicates.clear();
    for (const [key, save] of next) {
      this.indexDuplicate(key, save);
    }
    const statusChanged = this.status !== 'ready';
    this.status = 'ready';
    if (changed.size > 0) {
      this.sortedSaves = null;
    }
    if (statusChanged) {
      this.notifyEveryone();
    } else if (changed.size > 0 || this.getHeldCount() !== heldBefore) {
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
    this.sentKeys = null;
    this.savedDuplicates.clear();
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
    const key = this.savedKey(climb);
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
      const key = this.savedKey(climb);
      this.sentKeys?.add(key);
      this.write(key, undefined);
    }
  }

  private write(key: string, next: ClimbLaterSave | undefined): void {
    this.writeClock += 1;
    this.stamps.set(key, this.writeClock);
    const current = this.saves.get(key);
    if (isSameSave(current, next)) {
      return;
    }
    if (next) {
      this.sentKeys?.delete(key);
      this.saves.set(key, next);
      this.indexDuplicate(key, next);
    } else {
      this.saves.delete(key);
    }
    this.sortedSaves = null;
    this.notify(this.addRowsOf(new Set(), key, current, next));
  }

  /** The newest saved duplicate answers for the climb. */
  private indexDuplicate(key: string, save: ClimbLaterSave): void {
    const canonical = canonicalKey(save);
    if (canonical === null) {
      return;
    }
    const other = this.saves.get(this.savedDuplicates.get(canonical) ?? '');
    if (!other || other.savedAt <= save.savedAt) {
      this.savedDuplicates.set(canonical, key);
    }
  }

  /** The rows a save shows on: its own, and the climb it is a duplicate of. */
  private addRowsOf(rows: Set<string>, key: string, ...saves: (ClimbLaterSave | undefined)[]): Set<string> {
    rows.add(key);
    for (const canonical of saves.map(canonicalKey)) {
      if (canonical !== null) {
        rows.add(canonical);
      }
    }
    return rows;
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

/**
 * Put back the uuids the climber tapped. `myClimbLater` answers with the climb
 * the server shows, which can be another uuid than the one that was saved: a
 * save of a duplicate would then read as unsaved on its own row. `known` is what
 * this phone knows it saved or took off; the millisecond of the tap says which
 * entry that is.
 */
export function nameSavesAsTapped(
  entries: readonly ClimbLaterSave[],
  known: readonly (ClimbLaterRef & Partial<Pick<ClimbLaterSave, 'savedAt'>>)[],
): ClimbLaterSave[] {
  const tapped = new Map(known.map((save) => [`${save.boardType}@${save.savedAt}`, save.climbUuid]));
  return entries.map((entry) => {
    const climbUuid = tapped.get(`${entry.boardType}@${entry.savedAt}`);
    return climbUuid === undefined || climbUuid === entry.climbUuid
      ? entry
      : { ...entry, climbUuid, canonicalUuid: entry.climbUuid };
  });
}

export const climbLaterStore = new ClimbLaterStore();
