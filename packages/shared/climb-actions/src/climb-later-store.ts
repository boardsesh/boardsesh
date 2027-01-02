/**
 * One saved climb: a favourite, as Climb later shows it (`ClimbLaterEntry` in the
 * schema).
 */
export type ClimbLaterSave = {
  boardType: string;
  climbUuid: string;
  /** The wall angle it was saved at, when known. */
  angle: number | null;
  /** Always false: a favourite does not keep it. */
  isMirror: boolean;
  savedAt: string;
  /**
   * Whether the climber has flashed or sent it, at any angle and at any time. Not
   * set on a save from a tap, until the next read has looked in the logbook.
   */
  isSent?: boolean;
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

/**
 * Newest first. Times are `toISOString` text, so text order is time order. The
 * climb breaks a tie, as in the server's `climbLaterOrder`, and between two
 * duplicates of one climb their own uuid.
 */
function byNewest(left: ClimbLaterSave, right: ClimbLaterSave): number {
  if (left.savedAt !== right.savedAt) {
    return left.savedAt < right.savedAt ? 1 : -1;
  }
  const leftClimb = [left.boardType, left.canonicalUuid ?? left.climbUuid, left.climbUuid];
  const rightClimb = [right.boardType, right.canonicalUuid ?? right.climbUuid, right.climbUuid];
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
      (left.isSent ?? false) === (right.isSent ?? false) &&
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
  private aliasRevision = 0;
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

  /** Lets logbook readers reuse their grouping across unrelated saves. */
  getAliasRevision = (): number => this.aliasRevision;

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

  /**
   * The climb the server shows for this one, when a save has told that it is a
   * duplicate. Still known once that save is taken off.
   */
  getCanonicalUuid(climb: ClimbLaterRef): string | undefined {
    return this.canonicalKeys.get(climbKey(climb))?.slice(climb.boardType.length + 1);
  }

  /** The keys of every row of one climb. Just its own for nearly every climb. */
  private keysOfClimb(key: string): string[] {
    const canonicalKey = this.canonicalKeys.get(key) ?? key;
    const duplicates = this.duplicateKeys.get(canonicalKey);
    return duplicates ? [canonicalKey, ...duplicates] : [canonicalKey];
  }

  private learnDuplicate({ boardType, climbUuid, canonicalUuid }: ClimbLaterSave): void {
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
    this.aliasRevision += 1;
    this.canonicalKeys.set(key, canonicalKey);
    this.duplicateKeys.set(canonicalKey, (this.duplicateKeys.get(canonicalKey) ?? new Set()).add(key));
  }

  getCount = (): number => this.getSaves().length;

  /** How many climbs on the list the climber has sent. */
  getSentCount = (): number => this.getSaves().filter((save) => save.isSent).length;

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
   * from before the tap. A read from before the last `reset` is of another
   * session and is ignored.
   */
  replaceAll(saves: readonly ClimbLaterSave[], startedAtStamp: number): void {
    if (startedAtStamp < this.resetStamp) {
      return;
    }
    const previousRevision = this.aliasRevision;
    const next = new Map<string, ClimbLaterSave>();
    for (const save of saves) {
      const key = climbKey(save);
      const current = this.saves.get(key);
      next.set(key, current && isSameSave(current, save) ? current : save);
      this.learnDuplicate(save);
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
        this.keysOfClimb(key).forEach((row) => changed.add(row));
      }
    }
    this.saves = next;
    const statusChanged = this.status !== 'ready';
    this.status = 'ready';
    // A pending tap can hide a save while its alias still becomes known.
    const aliasesChanged = previousRevision !== this.aliasRevision;
    if (changed.size > 0 || aliasesChanged) {
      this.sortedSaves = null;
    }
    if (statusChanged) {
      this.notifyEveryone();
    } else if (changed.size > 0 || aliasesChanged) {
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
    this.aliasRevision += 1;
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
      const held = this.saves.get(key);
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
      // A save leaves the climb's other rows as they are, and a remove takes them all.
      const nextSave = key === nextKey || !next ? next : held;
      return { key, pending, nextSave };
    });
    this.write(taps.map(({ key, nextSave }) => [key, nextSave]));

    let settled = false;
    return {
      settle: (succeeded) => {
        if (settled || epoch !== this.epoch) {
          return true;
        }
        settled = true;
        const isNewest = taps.every(({ pending }) => pending.newest === token);
        for (const { key, pending, nextSave } of taps) {
          pending.inFlight -= 1;
          if (pending.inFlight === 0) {
            this.pending.delete(key);
          }
          if (succeeded) {
            if (token > pending.confirmedToken) {
              pending.confirmed = nextSave;
              pending.confirmedToken = token;
            }
          } else if (pending.newest === token) {
            pending.newestFailed = true;
          }
        }
        // Stamped even when nothing moves: a read that began while the write was
        // running may hold the state from before it.
        this.write(
          taps.map(({ key, pending }) => [key, pending.newestFailed ? pending.confirmed : this.saves.get(key)]),
        );
        return succeeded || !isNewest;
      },
    };
  }

  /** A tick was just logged: a flash or a send marks the climb sent, without asking anyone for the list again. */
  noteTick(climb: ClimbLaterRef, tick: { status: string }): void {
    if (tick.status !== 'flash' && tick.status !== 'send') {
      return;
    }
    const unmarked = this.getSavesOf(climb).filter((save) => !save.isSent);
    if (unmarked.length > 0) {
      this.write(unmarked.map((save) => [climbKey(save), { ...save, isSent: true }]));
    }
  }

  /**
   * Take off climbs that are gone from the server already, all of their duplicates
   * with them. A climb with a tap still being written keeps what the climber sees.
   */
  dropClimbs(climbs: readonly ClimbLaterRef[]): void {
    const keys = new Set(climbs.flatMap((climb) => this.keysOfClimb(climbKey(climb))));
    this.write([...keys].filter((key) => !this.pending.has(key)).map((key) => [key, undefined]));
  }

  private write(changes: readonly (readonly [key: string, next: ClimbLaterSave | undefined])[]): void {
    this.writeClock += 1;
    const changed = new Set<string>();
    for (const [key, save] of changes) {
      this.stamps.set(key, this.writeClock);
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

export const climbLaterStore = new ClimbLaterStore();
