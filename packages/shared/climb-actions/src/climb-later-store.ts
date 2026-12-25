import { isClimbLaterSentBy, sendableSavedAt, type ClimbLaterTick } from './climb-later-send-rule';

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

/** One held row, with the climb it is a duplicate of when it is one. */
type HeldRef = ClimbLaterRef & Pick<ClimbLaterSave, 'canonicalUuid'>;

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
  confirmed: HeldSave;
  confirmedToken: number;
};

/** One key's save, if it is on the list, or whether it is held for a climb sent since. */
type HeldSave = { save: ClimbLaterSave | undefined; isSent: boolean };

const NO_SAVES: readonly ClimbLaterSave[] = [];

const climbKey = ({ boardType, climbUuid }: ClimbLaterRef) => `${boardType}:${climbUuid}`;

const NOT_HELD: HeldSave = { save: undefined, isSent: false };

/**
 * Newest first. Times are `toISOString` text, so text order is time order. The
 * climb breaks a tie, as in the server's `climbLaterOrder`.
 */
function byNewest(left: ClimbLaterSave, right: ClimbLaterSave): number {
  if (left.savedAt !== right.savedAt) {
    return left.savedAt < right.savedAt ? 1 : -1;
  }
  const leftClimb = [left.boardType, left.canonicalUuid ?? left.climbUuid];
  const rightClimb = [right.boardType, right.canonicalUuid ?? right.climbUuid];
  const differing = leftClimb.findIndex((part, index) => part !== rightClimb[index]);
  if (differing === -1) {
    return 0;
  }
  return leftClimb[differing] < rightClimb[differing] ? -1 : 1;
}

/**
 * One save per climb, newest first: of two saved duplicates the newest, as the
 * server lists them. `keyOfClimb` says which saves are one climb.
 */
export function newestPerClimb(
  saves: Iterable<ClimbLaterSave>,
  keyOfClimb = ({ boardType, climbUuid, canonicalUuid }: ClimbLaterSave) =>
    climbKey({ boardType, climbUuid: canonicalUuid ?? climbUuid }),
): ClimbLaterSave[] {
  const listed = new Set<string>();
  return [...saves].sort(byNewest).filter((save) => {
    const key = keyOfClimb(save);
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
  /**
   * Which rows are one climb, as far as saves have told: from a duplicate to the
   * climb the server shows, and back. Outlives the saves, so a climb taken off
   * and saved again is still known by all its rows.
   */
  private canonicalKeys = new Map<string, string>();
  private duplicateKeys = new Map<string, Set<string>>();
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
  private resetStamp = 0;
  private climbListeners = new Map<string, Set<() => void>>();
  private listeners = new Set<() => void>();

  getStatus = (): ClimbLaterStatus => this.status;

  /**
   * The climb's save, or undefined. A row shows its own save, and without one the
   * newest of its duplicates'. The same object until the save changes.
   */
  getSave(climb: ClimbLaterRef): ClimbLaterSave | undefined {
    const key = climbKey(climb);
    const save = this.saves.get(key);
    // Most rows of a list are neither saved nor a duplicate of anything.
    return save || !(this.canonicalKeys.has(key) || this.duplicateKeys.has(key)) ? save : this.getSavesOf(climb)[0];
  }

  /** Every save of the climb, its duplicates' included, newest first. Removing the climb removes them all. */
  getSavesOf(climb: ClimbLaterRef): ClimbLaterSave[] {
    return this.keysOfClimb(climbKey(climb))
      .flatMap((key) => this.saves.get(key) ?? [])
      .sort(byNewest);
  }

  /** The keys of every row of one climb. Just its own for nearly every climb. */
  private keysOfClimb(key: string): string[] {
    const canonicalKey = this.canonicalKeys.get(key) ?? key;
    const duplicates = this.duplicateKeys.get(canonicalKey);
    return duplicates ? [canonicalKey, ...duplicates] : [canonicalKey];
  }

  private learnDuplicate({ boardType, climbUuid, canonicalUuid }: HeldRef): void {
    if (canonicalUuid === undefined) {
      return;
    }
    const key = climbKey({ boardType, climbUuid });
    const canonicalKey = climbKey({ boardType, climbUuid: canonicalUuid });
    const known = this.canonicalKeys.get(key);
    if (known === canonicalKey || key === canonicalKey) {
      return;
    }
    if (known !== undefined) {
      this.duplicateKeys.get(known)?.delete(key);
    }
    this.canonicalKeys.set(key, canonicalKey);
    this.duplicateKeys.set(canonicalKey, (this.duplicateKeys.get(canonicalKey) ?? new Set()).add(key));
  }

  getCount = (): number => this.getSaves().length;

  /**
   * Every save the server holds, the climbs sent since included: what its limit
   * counts and Clear list removes, so it can be above zero on an empty list. Null
   * when this phone cannot say, which is when the list came from `myClimbLater`.
   */
  getHeldCount = (): number | null => (this.sentKeys === null ? null : this.saves.size + this.sentKeys.size);

  /**
   * How many climbs were sent since they were saved and are not on the list.
   * Climbs, not saves: `getHeldCount` counts every duplicate. Null when this
   * phone cannot say.
   */
  getSentCount = (): number | null => {
    if (this.sentKeys === null) {
      return null;
    }
    const sentClimbs = new Set([...this.sentKeys].map((key) => this.canonicalKeys.get(key) ?? key));
    this.getSaves().forEach((save) => sentClimbs.delete(this.keyOfClimb(save)));
    return sentClimbs.size;
  };

  private keyOfClimb = (save: ClimbLaterSave): string => {
    const key = climbKey(save);
    return this.canonicalKeys.get(key) ?? key;
  };

  /** The list (`newestPerClimb`). The same array until something changes. */
  getSaves = (): readonly ClimbLaterSave[] => {
    this.sortedSaves ??= this.saves.size === 0 ? NO_SAVES : newestPerClimb(this.saves.values(), this.keyOfClimb);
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
   * A read from before the last `reset` is of another session and is ignored.
   */
  replaceAll(saves: readonly ClimbLaterSave[], startedAtStamp: number, sent?: readonly HeldRef[]): void {
    if (startedAtStamp < this.resetStamp) {
      return;
    }
    const heldBefore = this.getHeldCount();
    const nextSentKeys = sent ? new Set(sent.map(climbKey)) : null;
    const next = new Map<string, ClimbLaterSave>();
    for (const save of saves) {
      const key = climbKey(save);
      const current = this.saves.get(key);
      next.set(key, current && isSameSave(current, save) ? current : save);
      this.learnDuplicate(save);
    }
    sent?.forEach((ref) => this.learnDuplicate(ref));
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
        this.keysOfClimb(key).forEach((row) => changed.add(row));
      }
    }
    this.saves = next;
    this.sentKeys = nextSentKeys;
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
    this.writeClock += 1;
    this.resetStamp = this.writeClock;
    this.saves = new Map();
    this.sentKeys = null;
    this.canonicalKeys.clear();
    this.duplicateKeys.clear();
    this.sortedSaves = null;
    this.pending.clear();
    this.stamps.clear();
    this.status = 'loading';
    this.notifyEveryone();
  }

  /**
   * Show a tap at once: `next` is the new save, or undefined to take the climb
   * off, with every duplicate of it that is saved. When several taps on one climb
   * are being written, the newest owns the button. Its failure puts back the last
   * state that was really written; an older one's failure changes nothing.
   */
  beginToggle(climb: ClimbLaterRef, next: ClimbLaterSave | undefined): ClimbLaterToggle {
    const nextKey = next && climbKey(next);
    const keys = new Set([...this.keysOfClimb(climbKey(climb)), ...(nextKey ? [nextKey] : [])]);
    const epoch = this.epoch;
    this.tokenCounter += 1;
    const token = this.tokenCounter;
    // Every row of the climb belongs to this tap, those it leaves as they are too:
    // an older tap that fails late may not bring one of them back.
    const taps = [...keys].map((key) => {
      const held = this.getHeld(key);
      const pending = this.pending.get(key) ?? {
        inFlight: 0,
        newest: token,
        newestFailed: false,
        confirmed: held,
        confirmedToken: 0,
      };
      pending.inFlight += 1;
      pending.newest = token;
      pending.newestFailed = false;
      this.pending.set(key, pending);
      let nextHeld = next ? held : NOT_HELD;
      if (key === nextKey) {
        nextHeld = { save: next, isSent: false };
      }
      return { key, pending, nextHeld };
    });
    this.write(taps.map(({ key, nextHeld }) => [key, nextHeld]));

    let settled = false;
    return {
      settle: (succeeded) => {
        if (settled || epoch !== this.epoch) {
          return true;
        }
        settled = true;
        const isNewest = taps.every(({ pending }) => pending.newest === token);
        for (const { key, pending, nextHeld } of taps) {
          pending.inFlight -= 1;
          if (pending.inFlight === 0) {
            this.pending.delete(key);
          }
          if (succeeded) {
            if (token > pending.confirmedToken) {
              pending.confirmed = nextHeld;
              pending.confirmedToken = token;
            }
          } else if (pending.newest === token) {
            pending.newestFailed = true;
          }
        }
        // Stamped even when nothing moves: a read that began while the write was
        // running may hold the state from before it.
        this.write(taps.map(({ key, pending }) => [key, pending.newestFailed ? pending.confirmed : this.getHeld(key)]));
        return succeeded || !isNewest;
      },
    };
  }

  /**
   * A tick was just logged. Takes the climb off when the send rule says so,
   * without asking anyone for the list again.
   */
  noteTick(climb: ClimbLaterRef, tick: ClimbLaterTick): void {
    const sent = this.getSavesOf(climb).filter((save) => isClimbLaterSentBy(save, tick));
    if (sent.length > 0) {
      this.write(sent.map((save) => [climbKey(save), { save: undefined, isSent: true }]));
    }
  }

  private getHeld(key: string): HeldSave {
    return { save: this.saves.get(key), isSent: this.sentKeys?.has(key) ?? false };
  }

  private write(changes: readonly (readonly [key: string, next: HeldSave])[]): void {
    this.writeClock += 1;
    const changed = new Set<string>();
    for (const [key, { save, isSent }] of changes) {
      this.stamps.set(key, this.writeClock);
      if (isSent) {
        this.sentKeys?.add(key);
      } else {
        this.sentKeys?.delete(key);
      }
      if (isSameSave(this.saves.get(key), save)) {
        continue;
      }
      if (save) {
        this.saves.set(key, save);
        this.learnDuplicate(save);
      } else {
        this.saves.delete(key);
      }
      this.keysOfClimb(key).forEach((row) => changed.add(row));
    }
    if (changed.size > 0) {
      this.sortedSaves = null;
      this.notify(changed);
    }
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

/**
 * The `savedAt` of a remove that takes all of a climb's `saves` off: the newest,
 * as the server compares each save with it. Undefined, for a remove whatever the
 * time, when the server gave one of them a time this phone does not know.
 */
export function savedAtOfRemoval(saves: readonly Pick<ClimbLaterSave, 'savedAt'>[]): string | undefined {
  const times = saves.map(({ savedAt }) => sendableSavedAt(savedAt));
  return times.includes(undefined) ? undefined : times.sort().at(-1);
}

export const climbLaterStore = new ClimbLaterStore();
