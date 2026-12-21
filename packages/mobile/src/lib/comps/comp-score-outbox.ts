// The judge's score outbox, as pure state (epic #8916, slice 6). A tap on the
// judge pad becomes a `CompTap` with an id made on the phone; the id is the
// score event's id, so sending it twice records it once (the server answers a
// repeat with the seq it already stamped). Taps leave in the order they were
// made within each category, one batch in flight at a time, and stay here until
// the server answers for each one. Order matters only inside a category (an
// Undo always shares its go's category), so a category that is waiting out a
// failure, or that the server turned down, never holds up another. Nothing in this file touches storage, the network or a clock:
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
  /** Refused only: the judge dismissed the line on the pad that said it didn't count. */
  dismissed?: boolean;
};

/**
 * `refused`: the server turned a category's whole batch down in a way sending
 * it again cannot fix (no longer staff on this comp, the comp cancelled, bad
 * input). Its taps wait until the judge discards them or tries again.
 */
export type CompOutboxBlock = 'refused';

export type CompOutboxState<Base> = {
  /** Taps the server hasn't answered for, in tap order. */
  waiting: CompTap[];
  /** Answered taps on this phone, oldest first, at most `HISTORY_LIMIT`. */
  history: CompTapRecord[];
  /** Ids of the batch in flight, or null. Never persisted. */
  inFlight: string[] | null;
  /** Per category: failed sends in a row, for the backoff. */
  failures: Record<string, number>;
  /** Per category: `Date.now()` before which no send of it starts. */
  retryAt: Record<string, number>;
  /** Categories held until the judge acts. */
  blocked: Record<string, CompOutboxBlock>;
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
  return { waiting: [], history: [], inFlight: null, failures: {}, retryAt: {}, blocked: {}, pinned: {} };
}

/** 1 s, 2 s, 4 s ... up to 30 s after the nth failure in a row. */
export function retryDelayMs(failures: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(RETRY_FIRST_MS * 2 ** exponent, RETRY_MAX_MS);
}

/** A copy of `record` without `key`, or `record` itself when it has none. */
function without<Value>(record: Record<string, Value>, key: string): Record<string, Value> {
  if (!(key in record)) {
    return record;
  }
  const { [key]: _dropped, ...rest } = record;
  return rest;
}

/** The category may send now: not held by the judge, not waiting out a failure. */
function mayCategorySend<Base>(state: CompOutboxState<Base>, categoryUuid: string, now: number): boolean {
  if (categoryUuid in state.blocked) {
    return false;
  }
  const retryAt = state.retryAt[categoryUuid];
  return retryAt === undefined || now >= retryAt;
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
 * The next batch to send: the oldest waiting tap's category among those that
 * may send now, and that category's waiting taps in tap order, up to the
 * server's limit. Null while a batch is in flight or nothing may send.
 */
export function takeBatch<Base>(
  state: CompOutboxState<Base>,
  now: number,
  limit = COMP_TAP_BATCH_LIMIT,
): CompTapBatch | null {
  if (state.inFlight) {
    return null;
  }
  const first = state.waiting.find((tap) => mayCategorySend(state, tap.categoryUuid, now));
  if (!first) {
    return null;
  }
  const taps = state.waiting.filter((tap) => tap.categoryUuid === first.categoryUuid).slice(0, limit);
  return { compUuid: first.compUuid, categoryUuid: first.categoryUuid, taps };
}

/** When the next wait ends for a category with taps that only a wait holds back, or null. */
export function nextRetryAt<Base>(state: CompOutboxState<Base>): number | null {
  let next: number | null = null;
  for (const tap of state.waiting) {
    const retryAt = state.retryAt[tap.categoryUuid];
    if (retryAt !== undefined && !(tap.categoryUuid in state.blocked) && (next === null || retryAt < next)) {
      next = retryAt;
    }
  }
  return next;
}

/**
 * The batch is leaving. Stamps each tap's first send and, on the first send of
 * every tap in it, pins `base` if the category has no pin yet: read before
 * anything in the batch could have reached the server. A resend never pins,
 * because a snapshot read now may already hold the taps it carries.
 */
export function markSending<Base>(
  state: CompOutboxState<Base>,
  batch: CompTapBatch,
  now: number,
  base: Base | null,
): CompOutboxState<Base> {
  const ids = new Set(batch.taps.map((tap) => tap.id));
  const firstSend = batch.taps.every((tap) => tap.firstSentAt === null);
  const pinned =
    base !== null && firstSend && !(batch.categoryUuid in state.pinned)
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
  categoryUuid: string,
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
      failures: without(state.failures, categoryUuid),
      retryAt: without(state.retryAt, categoryUuid),
      pinned: releasePins(state.pinned, waiting),
    },
    refused: answered.filter((record) => record.outcome === 'refused'),
  };
}

/**
 * A category's send failed. `retry`: the network, a timeout or a server that
 * will answer later; that category waits longer each time. `refused`: the
 * server turned the batch down for good; the category stops until the judge
 * acts. The taps stay waiting either way, and so does the pin: the server may
 * have recorded them before the answer was lost.
 */
export function applyFailure<Base>(
  state: CompOutboxState<Base>,
  categoryUuid: string,
  now: number,
  kind: 'retry' | 'refused',
): CompOutboxState<Base> {
  if (kind === 'refused') {
    return {
      ...state,
      inFlight: null,
      blocked: { ...state.blocked, [categoryUuid]: 'refused' },
      retryAt: without(state.retryAt, categoryUuid),
    };
  }
  const failures = (state.failures[categoryUuid] ?? 0) + 1;
  return {
    ...state,
    inFlight: null,
    failures: { ...state.failures, [categoryUuid]: failures },
    retryAt: { ...state.retryAt, [categoryUuid]: now + retryDelayMs(failures) },
  };
}

/** Ends every wait (the phone came back online, the app came back). Blocks stay. */
export function clearWaits<Base>(state: CompOutboxState<Base>): CompOutboxState<Base> {
  return Object.keys(state.retryAt).length === 0 ? state : { ...state, retryAt: {} };
}

/** Ends one category's wait, after a new tap in it: the judge is at the wall. */
export function clearCategoryWait<Base>(state: CompOutboxState<Base>, categoryUuid: string): CompOutboxState<Base> {
  const retryAt = without(state.retryAt, categoryUuid);
  return retryAt === state.retryAt ? state : { ...state, retryAt };
}

/** Try again: ends every wait and the category's block. */
export function retryCategory<Base>(state: CompOutboxState<Base>, categoryUuid: string): CompOutboxState<Base> {
  const waited = clearWaits(state);
  const blocked = without(waited.blocked, categoryUuid);
  return blocked === waited.blocked ? waited : { ...waited, blocked };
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
    blocked: waiting.some((tap) => tap.categoryUuid === categoryUuid)
      ? state.blocked
      : without(state.blocked, categoryUuid),
    pinned: releasePins(state.pinned, waiting),
  };
}

/** The judge read the line saying a refused tap didn't count and dismissed it. Kept across relaunches. */
export function dismissRefusal<Base>(state: CompOutboxState<Base>, tapId: string): CompOutboxState<Base> {
  const index = state.history.findIndex(
    (record) => record.id === tapId && record.outcome === 'refused' && record.dismissed !== true,
  );
  if (index === -1) {
    return state;
  }
  const history = state.history.slice();
  history[index] = { ...history[index], dismissed: true };
  return { ...state, history };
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

export function isCategoryBlocked<Base>(state: CompOutboxState<Base>, categoryUuid: string): boolean {
  return categoryUuid in state.blocked;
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

function numberRecord(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => typeof entry === 'number'));
}

function blockRecord(value: unknown): Record<string, CompOutboxBlock> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry === 'refused')
      .map(([categoryUuid]) => [categoryUuid, 'refused' as const]),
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
    failures: numberRecord(stored.failures),
    // A wait from before a relaunch is over: send at once.
    retryAt: {},
    blocked: blockRecord(stored.blocked),
    pinned: typeof stored.pinned === 'object' && stored.pinned !== null ? stored.pinned : {},
  };
}
