// The judge's score outbox, as pure state (epic #8916, slice 6). A tap on the
// judge pad becomes a `CompTap` with an id made on the phone; the id is the
// score event's id, so sending it twice records it once (the server answers a
// repeat with the seq it already stamped). Taps leave in the order they were
// made, one batch in flight at a time, and stay here until the server answers
// for each one. Nothing in this file touches storage, the network or a clock:
// `comp-score-outbox-runner.ts` drives it with those injected.

export type CompTapKind = 'top' | 'fall' | 'withdraw' | 'void';

export type CompTap = {
  /** A uuid made on this phone: the score event's id and the dedupe key. */
  id: string;
  compUuid: string;
  categoryUuid: string;
  kind: CompTapKind;
  /** top, fall and withdraw. */
  entrantUuid: string | null;
  /** top, fall and withdraw. */
  rungUuid: string | null;
  /** void only. */
  targetEventId: string | null;
  /** `Date.now()` when the judge tapped. */
  tappedAt: number;
  /**
   * `Date.now()` of the first send. Once set, the server may have recorded the
   * tap even if no answer came back, so a snapshot read since then can't be
   * trusted to leave it out (see `pinned`).
   */
  firstSentAt: number | null;
};

/** What the server said about a tap, kept for the pad's history. */
export type CompTapOutcome = 'counted' | 'refused' | 'discarded';

export type CompTapRecord = CompTap & {
  outcome: CompTapOutcome;
  /** The server's seq when counted. */
  seq: number | null;
  /** The server's reason when refused (`already_topped`, `entrant_out`, ...). */
  reason: string | null;
};

/**
 * - `refused`: the server turned the whole batch down in a way sending it again
 *   cannot fix (no longer staff on this comp, bad input). The taps wait until
 *   the judge discards them or tries again.
 */
export type CompOutboxBlock = 'refused' | null;

export type CompOutboxState<Base> = {
  /** Taps the server hasn't answered for, in tap order. */
  waiting: CompTap[];
  /** Answered taps on this phone, oldest first, at most `HISTORY_LIMIT`. */
  history: CompTapRecord[];
  /** Ids of the batch in flight, or null. Never persisted. */
  inFlight: string[] | null;
  /** Failed sends in a row, for the backoff. */
  failures: number;
  /** `Date.now()` before which no send starts, or null. */
  retryAt: number | null;
  blocked: CompOutboxBlock;
  /**
   * Per category: the snapshot read just before the first send of a tap that is
   * still waiting. Until the server answers for every sent tap, the pad folds
   * the waiting taps onto this one, because a newer snapshot may already hold
   * them and folding them again would count a go twice.
   */
  pinned: Record<string, Base>;
};

export type CompTapResult = { id: string; accepted: boolean; seq: number | null; reason: string | null };

export type CompTapBatch = { compUuid: string; categoryUuid: string; taps: CompTap[] };

/** The server takes at most 50 events per batch. */
export const COMP_TAP_BATCH_LIMIT = 50;
export const HISTORY_LIMIT = 200;
export const RETRY_FIRST_MS = 1_000;
export const RETRY_MAX_MS = 30_000;

export function emptyOutbox<Base>(): CompOutboxState<Base> {
  return { waiting: [], history: [], inFlight: null, failures: 0, retryAt: null, blocked: null, pinned: {} };
}

/** 1 s, 2 s, 4 s ... up to 30 s after the nth failure in a row. */
export function retryDelayMs(failures: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(RETRY_FIRST_MS * 2 ** exponent, RETRY_MAX_MS);
}

function knowsTap<Base>(state: CompOutboxState<Base>, id: string): boolean {
  return state.waiting.some((tap) => tap.id === id) || state.history.some((record) => record.id === id);
}

function trimHistory(history: CompTapRecord[]): CompTapRecord[] {
  return history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
}

/** Adds a tap at the end. A tap whose id is already here (waiting or answered) changes nothing. */
export function addTap<Base>(state: CompOutboxState<Base>, tap: CompTap): CompOutboxState<Base> {
  if (knowsTap(state, tap.id)) {
    return state;
  }
  return { ...state, waiting: [...state.waiting, tap] };
}

/**
 * The next batch to send: the leading run of waiting taps in one category, up
 * to the server's limit. Null while a batch is in flight, the outbox is
 * blocked, a retry is not due yet, or nothing waits.
 */
export function takeBatch<Base>(
  state: CompOutboxState<Base>,
  now: number,
  limit = COMP_TAP_BATCH_LIMIT,
): CompTapBatch | null {
  if (state.inFlight || state.blocked || state.waiting.length === 0) {
    return null;
  }
  if (state.retryAt !== null && now < state.retryAt) {
    return null;
  }
  const first = state.waiting[0];
  const taps: CompTap[] = [];
  for (const tap of state.waiting) {
    if (tap.categoryUuid !== first.categoryUuid || taps.length >= limit) {
      break;
    }
    taps.push(tap);
  }
  return { compUuid: first.compUuid, categoryUuid: first.categoryUuid, taps };
}

/**
 * The batch is leaving. Stamps each tap's first send and, if this category
 * has no pinned snapshot yet, pins `base` (read before anything in the batch
 * could have reached the server).
 */
export function markSending<Base>(
  state: CompOutboxState<Base>,
  batch: CompTapBatch,
  now: number,
  base: Base | null,
): CompOutboxState<Base> {
  const ids = new Set(batch.taps.map((tap) => tap.id));
  const pinned =
    base !== null && !(batch.categoryUuid in state.pinned)
      ? { ...state.pinned, [batch.categoryUuid]: base }
      : state.pinned;
  return {
    ...state,
    inFlight: [...ids],
    waiting: state.waiting.map((tap) =>
      ids.has(tap.id) && tap.firstSentAt === null ? { ...tap, firstSentAt: now } : tap,
    ),
    pinned,
  };
}

/** Drops a category's pin once none of its waiting taps has been sent. */
function releasePins<Base>(pinned: Record<string, Base>, waiting: readonly CompTap[]): Record<string, Base> {
  const stillSent = new Set(waiting.filter((tap) => tap.firstSentAt !== null).map((tap) => tap.categoryUuid));
  const kept = Object.entries(pinned).filter(([categoryUuid]) => stillSent.has(categoryUuid));
  return kept.length === Object.keys(pinned).length ? pinned : Object.fromEntries(kept);
}

/**
 * The server answered for a batch. Each tap it answered for leaves the
 * waiting list for the history, counted or refused. A tap it didn't answer
 * for stays waiting and goes again. Returns the refused taps too, so the pad
 * can say which ones didn't count.
 */
export function applyResults<Base>(
  state: CompOutboxState<Base>,
  results: readonly CompTapResult[],
): { state: CompOutboxState<Base>; refused: CompTapRecord[] } {
  const resultsById = new Map(results.map((result) => [result.id, result]));
  const answered: CompTapRecord[] = [];
  const waiting: CompTap[] = [];
  for (const tap of state.waiting) {
    const result = resultsById.get(tap.id);
    if (!result) {
      waiting.push(tap);
      continue;
    }
    answered.push({
      ...tap,
      outcome: result.accepted ? 'counted' : 'refused',
      seq: result.accepted ? result.seq : null,
      reason: result.accepted ? null : result.reason,
    });
  }
  return {
    state: {
      ...state,
      waiting,
      history: trimHistory([...state.history, ...answered]),
      inFlight: null,
      failures: 0,
      retryAt: null,
      pinned: releasePins(state.pinned, waiting),
    },
    refused: answered.filter((record) => record.outcome === 'refused'),
  };
}

/**
 * The send failed. `retry`: the network, a timeout or a server that will
 * answer later; wait longer each time. `refused`: the server turned the whole
 * batch down for good; stop until the judge acts. The taps stay waiting either
 * way, and so does the pin: the server may have recorded them before the
 * answer was lost.
 */
export function applyFailure<Base>(
  state: CompOutboxState<Base>,
  now: number,
  kind: 'retry' | 'refused',
): CompOutboxState<Base> {
  if (kind === 'refused') {
    return { ...state, inFlight: null, blocked: 'refused', retryAt: null };
  }
  const failures = state.failures + 1;
  return { ...state, inFlight: null, failures, retryAt: now + retryDelayMs(failures) };
}

/** Send now: clears the wait and a block (the judge pressed Try again, or the phone came back online). */
export function clearWait<Base>(state: CompOutboxState<Base>): CompOutboxState<Base> {
  if (state.retryAt === null && state.blocked === null) {
    return state;
  }
  return { ...state, retryAt: null, blocked: null };
}

/**
 * The judge chose to throw the waiting taps of one category away. They go into
 * the history as discarded, so the pad still shows what was tapped. A tap in
 * flight stays: its answer is on the way.
 */
export function discardWaiting<Base>(state: CompOutboxState<Base>, categoryUuid: string): CompOutboxState<Base> {
  const inFlight = new Set(state.inFlight ?? []);
  const discarded = state.waiting.filter((tap) => tap.categoryUuid === categoryUuid && !inFlight.has(tap.id));
  if (discarded.length === 0) {
    return state;
  }
  const dropped = new Set(discarded.map((tap) => tap.id));
  const waiting = state.waiting.filter((tap) => !dropped.has(tap.id));
  return {
    ...state,
    waiting,
    history: trimHistory([
      ...state.history,
      ...discarded.map((tap) => ({ ...tap, outcome: 'discarded' as const, seq: null, reason: null })),
    ]),
    blocked: waiting.length === 0 ? null : state.blocked,
    pinned: releasePins(state.pinned, waiting),
  };
}

export function waitingFor<Base>(state: CompOutboxState<Base>, categoryUuid: string): CompTap[] {
  return state.waiting.filter((tap) => tap.categoryUuid === categoryUuid);
}

export function historyFor<Base>(state: CompOutboxState<Base>, categoryUuid: string): CompTapRecord[] {
  return state.history.filter((record) => record.categoryUuid === categoryUuid);
}

export function pinnedFor<Base>(state: CompOutboxState<Base>, categoryUuid: string): Base | null {
  return state.pinned[categoryUuid] ?? null;
}

// ---- Persistence -----------------------------------------------------------

type StoredOutbox<Base> = Omit<CompOutboxState<Base>, 'inFlight'> & { version: 1 };

const TAP_KINDS: ReadonlySet<string> = new Set(['top', 'fall', 'withdraw', 'void']);

function isTap(value: unknown): value is CompTap {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const tap = value as Record<string, unknown>;
  return (
    typeof tap.id === 'string' &&
    typeof tap.compUuid === 'string' &&
    typeof tap.categoryUuid === 'string' &&
    typeof tap.kind === 'string' &&
    TAP_KINDS.has(tap.kind) &&
    typeof tap.tappedAt === 'number'
  );
}

/** What goes to storage. A batch in flight isn't saved: after a relaunch it is sent again. */
export function serializeOutbox<Base>(state: CompOutboxState<Base>): string {
  const { inFlight: _inFlight, ...rest } = state;
  const stored: StoredOutbox<Base> = { ...rest, version: 1 };
  return JSON.stringify(stored);
}

/**
 * Reads what `serializeOutbox` wrote. Anything unreadable is left out tap by
 * tap, never the whole list: one bad row must not cost the judge the rest.
 * Returns null when the text isn't an outbox at all, so the caller can keep
 * the raw text instead of overwriting it.
 */
export function parseOutbox<Base>(text: string | null | undefined): CompOutboxState<Base> | null {
  if (!text) {
    return emptyOutbox();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== 1) {
    return null;
  }
  const stored = parsed as Partial<StoredOutbox<Base>>;
  const waiting = Array.isArray(stored.waiting) ? stored.waiting.filter(isTap) : [];
  const history = Array.isArray(stored.history)
    ? stored.history.filter((record): record is CompTapRecord => isTap(record))
    : [];
  return {
    waiting: waiting.map((tap) => ({
      ...tap,
      entrantUuid: tap.entrantUuid ?? null,
      rungUuid: tap.rungUuid ?? null,
      targetEventId: tap.targetEventId ?? null,
      firstSentAt: tap.firstSentAt ?? null,
    })),
    history: trimHistory(history),
    inFlight: null,
    failures: typeof stored.failures === 'number' ? stored.failures : 0,
    // A wait from before a relaunch is over: send at once.
    retryAt: null,
    blocked: stored.blocked === 'refused' ? 'refused' : null,
    pinned: typeof stored.pinned === 'object' && stored.pinned !== null ? stored.pinned : {},
  };
}
