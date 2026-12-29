// The background guard: one flag that stops the engine when the app leaves the
// foreground, and the hold that lets a download the climber started carry on.
//
// Why the flag exists (Sentry BOARDSESH-AN): iOS suspends a backgrounded process
// within seconds, and a SQLite statement dispatched as that happens crashes in
// expo-sqlite. So a backgrounded engine starts nothing new.
//
// Why a hold exists: that danger is the suspension, not the background. While a
// system task keeps the process running, the named boards may keep pulling. The
// danger returns the moment the task ends, so dropping a hold in the background
// is a teardown like backgrounding itself.
//
// Module state, not a SyncOptions predicate: a transfer can sit in one `await`
// for minutes, so losing the hold has to be pushed at it, not polled for.
//
// WHO MAY HOLD: a download a person started, for as long as the system task that
// keeps the process alive is running. Never automatic sync.

/** `expired`: whoever set the hold took it away, because the system ended the task. `deferred`: `deferToForeground` did. */
export type HoldEnd = 'expired' | 'deferred';

let isAppBackgrounded = false;
let heldScopeKeys: ReadonlySet<string> | null = null;

/** Counts coverage changes, so a cycle can ask what changed since it began. */
let holdClock = 0;
/** When each board last stopped running in the background under a hold. */
const coverageEndedAt = new Map<string, number>();
/** When each board last lost its hold with the app in the background, and who ended it. */
const holdEnded = new Map<string, { at: number; by: HoldEnd }>();
/** Boards that lost their hold since the app left. Their work stops inside a transaction, not after it. */
const lostSinceLeaving = new Set<string>();
/** Boards whose next step may only run with the app in front. No hold covers them until it is back. */
const foregroundOnly = new Set<string>();

/**
 * Fired the instant a teardown transition happens — sign-out starts, a local
 * purge bumps the epoch, the app goes to background, or a background hold ends.
 *
 * Everything else in the engine POLLS its guards across its awaits, which is
 * enough for a loop that keeps reaching one. A single native artifact download
 * does not: it can sit for minutes inside one `await` with no progress event to
 * poll from (a stalled connection sends nothing), so the transfer would keep
 * running over a metered link long after the cycle was torn down. Those callers
 * subscribe instead of polling. Listeners must never throw and must never assume
 * they run once — a listener that reads the guards itself gets the truth
 * regardless of which transition woke it.
 */
const teardownListeners = new Set<() => void>();

export function onTeardown(listener: () => void): () => void {
  teardownListeners.add(listener);
  return () => {
    teardownListeners.delete(listener);
  };
}

export function notifyTeardown(): void {
  // Snapshot first: a listener that unsubscribes itself must not mutate the set
  // being iterated.
  for (const listener of [...teardownListeners]) {
    try {
      listener();
    } catch {
      // A broken listener must never stop sign-out, a purge, or backgrounding.
    }
  }
}

function markCoverageEnded(scopeKeys: Iterable<string>): void {
  holdClock += 1;
  for (const scopeKey of scopeKeys) {
    coverageEndedAt.set(scopeKey, holdClock);
  }
}

export function setBackgrounded(value: boolean): void {
  const wasBackgrounded = isAppBackgrounded;
  isAppBackgrounded = value;
  if (value !== wasBackgrounded) {
    lostSinceLeaving.clear();
    foregroundOnly.clear();
  }
  if (value && !wasBackgrounded) {
    notifyTeardown();
  }
  if (!value && wasBackgrounded && heldScopeKeys) {
    markCoverageEnded(heldScopeKeys);
  }
}

/** Is the app in the background, hold or no hold? The outbox drainer's guard. */
export function isBackgrounded(): boolean {
  return isAppBackgrounded;
}

/**
 * Let these boards keep downloading while the app is in the background. Replaces
 * any earlier hold; null or an empty set releases it.
 *
 * Synchronous, listeners included: when a system task expires, every guard reads
 * "stop" by the time this returns.
 *
 * Set one with the app ALREADY in the background only once the system task is
 * confirmed running: it lets a cycle that was tearing down carry on.
 *
 * The caller releases it on every way out: completion, expiry, service timeout,
 * sign-out, board removal. Sign-out also clears it here, as a backstop.
 *
 * Keys come from `offlineBoardKeyForBoard`. Any other shape matches no board.
 */
export function setBackgroundHold(scopeKeys: ReadonlySet<string> | null): void {
  if (replaceHold(scopeKeys)) {
    notifyTeardown();
  }
}

/**
 * Sign-out's teardown: one notice, and no hold left behind. A release the caller
 * missed must not leave the engine writing in the background with no system task.
 */
export function endHoldForSignOut(): void {
  replaceHold(null);
  notifyTeardown();
}

/** Returns whether a board lost its hold with the app in the background, which is a teardown. */
function replaceHold(scopeKeys: ReadonlySet<string> | null): boolean {
  const previous = heldScopeKeys;
  // A copy: a caller editing its own set must not change the hold unannounced.
  const allowed = [...(scopeKeys ?? [])].filter((scopeKey) => !foregroundOnly.has(scopeKey));
  heldScopeKeys = allowed.length > 0 ? new Set(allowed) : null;
  if (!isAppBackgrounded || !previous) {
    return false;
  }
  const dropped = [...previous].filter((scopeKey) => !heldScopeKeys?.has(scopeKey));
  if (dropped.length === 0) {
    return false;
  }
  markCoverageEnded(dropped);
  for (const scopeKey of dropped) {
    // Only `deferToForeground` puts a held board in this set, and then drops it here.
    holdEnded.set(scopeKey, { at: holdClock, by: foregroundOnly.has(scopeKey) ? 'deferred' : 'expired' });
    lostSinceLeaving.add(scopeKey);
  }
  return true;
}

/**
 * Is the engine running in the background only because of a hold? Then the system
 * can end it with half a second's notice, so nothing may start that can't stop
 * within that: no unbatched delete, no index build.
 */
export function isHeldInBackground(): boolean {
  return isAppBackgrounded && heldScopeKeys !== null;
}

/**
 * The next step of this board (of every held one without a key) must wait for the
 * app. Ends its hold, and refuses a new one until the app is back, so nothing
 * tries again and the platform can say so. Does nothing without a hold.
 */
export function deferToForeground(scopeKey?: string): void {
  if (!isAppBackgrounded || !heldScopeKeys) {
    return;
  }
  for (const heldKey of scopeKey === undefined ? heldScopeKeys : [scopeKey]) {
    foregroundOnly.add(heldKey);
  }
  setBackgroundHold(heldScopeKeys);
}

/** Does this board wait for the app to be in front? */
export function isWaitingForForeground(scopeKey: string): boolean {
  return foregroundOnly.has(scopeKey);
}

/**
 * Did this work run under a hold that has ended, with the app still away? Without
 * a key: work the whole cycle needs. Never true for work no hold covered, which
 * finishes the transaction it is in as it always has.
 */
export function hasLostHold(scopeKey?: string): boolean {
  return shouldYield(scopeKey) && (scopeKey === undefined ? lostSinceLeaving.size > 0 : lostSinceLeaving.has(scopeKey));
}

/**
 * Must this work stop because the app is in the background?
 *
 * Pass a board's scope key for work on that board; leave it out for work the
 * whole cycle needs (deletions, the user tables), which runs under any hold
 * because it comes before the board's last pages. Without a hold both forms are
 * `isBackgrounded()`.
 */
export function shouldYield(scopeKey?: string): boolean {
  if (!isAppBackgrounded) {
    return false;
  }
  return heldScopeKeys === null || (scopeKey !== undefined && !heldScopeKeys.has(scopeKey));
}

/** Does a hold keep the engine running without covering this board? Then skip the board, not the cycle. */
export function isOutsideHold(scopeKey: string): boolean {
  return !shouldYield() && shouldYield(scopeKey);
}

/** What a download event says about a hold. Absent, never false, when no hold was involved. */
export type BackgroundHoldTelemetry = {
  /** This cycle ran in the background under a hold on this board. */
  backgroundHeld?: true;
  /** The system ended that hold with the app still in the background, and this report is the stop. */
  holdExpired?: true;
  /** The engine ended it itself, because the next step waits for the app in front. Never with `holdExpired`. */
  deferredToForeground?: true;
};

/** A point in time to compare holds against. Take one when a cycle starts. */
export function captureHoldMark(): number {
  return holdClock;
}

/** Did this board run in the background under a hold at any time since the mark? */
export function wasHeldInBackground(mark: number, scopeKey: string): boolean {
  return (isAppBackgrounded && heldScopeKeys?.has(scopeKey) === true) || (coverageEndedAt.get(scopeKey) ?? 0) > mark;
}

/** How did this board last lose its hold in the background since the mark? Null if it didn't. Kept after the app returns. */
export function howHoldEnded(mark: number, scopeKey: string): HoldEnd | null {
  const end = holdEnded.get(scopeKey);
  return end && end.at > mark ? end.by : null;
}

/** That, as the report of the stop carries it. */
export function holdEndTelemetry(mark: number, scopeKey: string): BackgroundHoldTelemetry {
  const end = howHoldEnded(mark, scopeKey);
  if (end === null) {
    return {};
  }
  return end === 'expired' ? { holdExpired: true } : { deferredToForeground: true };
}

export function resetBackgroundGuardForTests(): void {
  isAppBackgrounded = false;
  heldScopeKeys = null;
  lostSinceLeaving.clear();
  foregroundOnly.clear();
  teardownListeners.clear();
  holdClock = 0;
  coverageEndedAt.clear();
  holdEnded.clear();
}
