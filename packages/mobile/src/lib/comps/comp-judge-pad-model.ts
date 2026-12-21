import type { CompCategory, CompLiveCategory, CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import { padRefusals, refusedUndos, type PadRefusal } from './comp-pad-refusals';
import type { CompTap, CompTapRecord } from './comp-score-outbox';

// What the judge pad shows, as pure data (epic #8916, slice 6): who is up now
// and next, their lives, the climb, and this phone's taps on the category,
// newest first. The category passed in is already the optimistic one (the
// waiting taps folded in, `comp-optimistic-fold.ts`).

export type PadEntrant = {
  entrantUuid: string;
  /** The screen name, or null for the caller to say "Climber {n}". */
  name: string | null;
  runningOrder: number;
  livesLeft: number;
  lives: number;
  /** Goes on the climb being climbed. */
  goes: number;
};

export type PadTapState =
  /** Waiting to send. */
  | 'waiting'
  | 'counted'
  /** The server turned it down (`reason` says why). */
  | 'refused'
  /** The judge threw it away while it waited. */
  | 'discarded'
  /** Undone: the Undo is waiting to send or the server took it. */
  | 'undone';

export type PadTapRow = {
  id: string;
  kind: 'top' | 'fall' | 'withdraw';
  entrantUuid: string | null;
  name: string | null;
  runningOrder: number | null;
  /** The climb's place on the ladder, or null for a climb no longer shown. */
  climbPosition: number | null;
  state: PadTapState;
  reason: string | null;
  /**
   * Undo is offered: counted or waiting, not undone yet, the fold expects it
   * to count, and the category still takes an Undo (live, on a break, or
   * finished and not yet published).
   */
  canUndo: boolean;
  /** The server refused this phone's latest Undo of the go, which still stands. */
  undoRefusal: { reason: string | null } | null;
};

export type PadClimb = {
  rungUuid: string;
  position: number;
  name: string | null;
  gradeLabel: string | null;
};

export type JudgePadModel = {
  categoryUuid: string;
  categoryName: string;
  status: CompLiveCategory['status'];
  climb: PadClimb | null;
  upNow: PadEntrant | null;
  upNext: PadEntrant[];
  /** Fell and Sent can be pressed: the category is live, a climb is up and someone is on it. */
  canScore: boolean;
  hostPrompt: CompLiveCategory['hostPrompt'];
  /** What the Undo after a tap voids. */
  lastUndoableEventId: string | null;
  taps: PadTapRow[];
  /** Taps the server turned down that the judge hasn't dismissed, newest first. */
  refusals: PadRefusal[];
};

function entrantOf(
  setup: CompCategory,
  live: CompLiveCategory,
  entrantUuid: string | null | undefined,
): PadEntrant | null {
  if (!entrantUuid) {
    return null;
  }
  const registration = setup.entrants.find((entrant) => entrant.uuid === entrantUuid);
  const state = live.entrants.find((entrant) => entrant.entrantUuid === entrantUuid);
  if (!registration || !state) {
    return null;
  }
  return {
    entrantUuid,
    name: registration.screenName ?? null,
    runningOrder: registration.runningOrder,
    livesLeft: state.livesLeft,
    lives: setup.lives,
    goes: state.goesOnLiveRung,
  };
}

/** Category statuses the server takes a void in. */
const UNDO_STATUSES: ReadonlySet<string> = new Set(['live', 'paused', 'finished']);

function tapRows(
  setup: CompCategory,
  status: CompLiveCategory['status'],
  waiting: readonly CompTap[],
  history: readonly CompTapRecord[],
  refusedTapIds: ReadonlySet<string>,
): PadTapRow[] {
  const undoOpen = UNDO_STATUSES.has(status);
  const positionByRung = new Map(setup.revealedRungs.map((rung) => [rung.uuid, rung.position]));
  const registrationByUuid = new Map(setup.entrants.map((entrant) => [entrant.uuid, entrant]));
  // Undos still standing: counted by the server or waiting to send.
  const undone = new Set<string>();
  for (const record of history) {
    if (record.kind === 'void' && record.outcome === 'counted' && record.targetEventId) {
      undone.add(record.targetEventId);
    }
  }
  for (const tap of waiting) {
    if (tap.kind === 'void' && tap.targetEventId) {
      undone.add(tap.targetEventId);
    }
  }
  const undoRefused = refusedUndos(history);
  const rows: PadTapRow[] = [];
  const add = (tap: CompTap, base: PadTapState, reason: string | null, expectedToCount = true) => {
    if (tap.kind === 'void') {
      return;
    }
    const state: PadTapState = (base === 'counted' || base === 'waiting') && undone.has(tap.id) ? 'undone' : base;
    const registration = tap.entrantUuid ? registrationByUuid.get(tap.entrantUuid) : undefined;
    rows.push({
      id: tap.id,
      kind: tap.kind,
      entrantUuid: tap.entrantUuid,
      name: registration?.screenName ?? null,
      runningOrder: registration?.runningOrder ?? null,
      climbPosition: tap.rungUuid ? (positionByRung.get(tap.rungUuid) ?? null) : null,
      state,
      reason,
      canUndo: undoOpen && expectedToCount && (state === 'counted' || state === 'waiting'),
      undoRefusal: state === 'counted' || state === 'waiting' ? (undoRefused.get(tap.id) ?? null) : null,
    });
  };
  for (const record of history) {
    add(record, record.outcome, record.reason);
  }
  for (const tap of waiting) {
    // Still waiting, whatever the fold expects; only the server says it didn't
    // count. A tap the fold expects to be refused gets no Undo.
    add(tap, 'waiting', null, !refusedTapIds.has(tap.id));
  }
  return rows.reverse();
}

/**
 * The category a pad opened without one shows: the one running, else the next
 * to start, else the last one. So a judge can open the pad before the start
 * and it moves on with the comp.
 */
export function padCategoryUuid(snapshot: Pick<CompLiveSnapshot, 'liveCategoryUuid' | 'categories'>): string | null {
  if (snapshot.liveCategoryUuid) {
    return snapshot.liveCategoryUuid;
  }
  const next = snapshot.categories.find((category) => category.status === 'ready');
  return next?.categoryUuid ?? snapshot.categories.at(-1)?.categoryUuid ?? null;
}

/**
 * The snapshot the pad folds its waiting taps onto. While a sent tap has no
 * answer that is the pinned one, read before it left, because a newer one may
 * already hold it and would count it twice. Once the newest snapshot has moved
 * the category on (another climb, a break, the end), the pin no longer shows
 * what is on the wall, so the newest one wins. Taps for the climb before then
 * fold as not counting until their answer lands: the pad may show too little
 * for a moment, never a go twice.
 */
export function padBase(
  pinned: CompLiveSnapshot | null,
  newest: CompLiveSnapshot | null,
  categoryUuid: string | null,
): CompLiveSnapshot | null {
  if (!pinned || !newest || !categoryUuid) {
    return newest ?? pinned;
  }
  const before = pinned.categories.find((category) => category.categoryUuid === categoryUuid);
  const now = newest.categories.find((category) => category.categoryUuid === categoryUuid);
  if (!before || !now) {
    return newest;
  }
  const movedOn =
    before.status !== now.status || (before.liveRung?.rungUuid ?? null) !== (now.liveRung?.rungUuid ?? null);
  return movedOn ? newest : pinned;
}

export type JudgePadInput = {
  snapshot: CompLiveSnapshot;
  /** The live category with this phone's waiting taps folded in. */
  category: CompLiveCategory;
  waiting: readonly CompTap[];
  history: readonly CompTapRecord[];
  refusedTapIds?: readonly string[];
};

export function judgePadModel({
  snapshot,
  category,
  waiting,
  history,
  refusedTapIds = [],
}: JudgePadInput): JudgePadModel | null {
  const setup = snapshot.comp.categories.find((candidate) => candidate.uuid === category.categoryUuid);
  if (!setup) {
    return null;
  }
  const liveRung = category.liveRung ?? null;
  const rung = liveRung ? setup.revealedRungs.find((candidate) => candidate.uuid === liveRung.rungUuid) : undefined;
  const climb: PadClimb | null = liveRung
    ? {
        rungUuid: liveRung.rungUuid,
        position: liveRung.position,
        name: rung?.climbName ?? null,
        gradeLabel: rung?.gradeLabel ?? null,
      }
    : null;
  const upNow = entrantOf(setup, category, category.upNow);
  const upNext = category.upNext
    .map((entrantUuid) => entrantOf(setup, category, entrantUuid))
    .filter((entrant): entrant is PadEntrant => entrant !== null);
  return {
    categoryUuid: category.categoryUuid,
    categoryName: setup.name,
    status: category.status,
    climb,
    upNow,
    upNext,
    canScore: category.status === 'live' && climb !== null && upNow !== null,
    hostPrompt: category.hostPrompt ?? null,
    lastUndoableEventId: category.lastUndoableEventId ?? null,
    taps: tapRows(setup, category.status, waiting, history, new Set(refusedTapIds)),
    refusals: padRefusals(setup, waiting, history),
  };
}
