import type { CompCategory, CompLiveCategory, CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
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
  /** Undo is offered: counted or waiting, and not undone yet. */
  canUndo: boolean;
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
  /** Entrants not out yet, in running order: who Withdraw can name. */
  withdrawable: PadEntrant[];
  taps: PadTapRow[];
};

const WITHDRAWABLE: ReadonlySet<string> = new Set(['waiting', 'in', 'through']);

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

function tapRows(
  setup: CompCategory,
  waiting: readonly CompTap[],
  history: readonly CompTapRecord[],
  refusedTapIds: ReadonlySet<string>,
): PadTapRow[] {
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
  const rows: PadTapRow[] = [];
  const add = (tap: CompTap, base: PadTapState, reason: string | null) => {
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
      canUndo: state === 'counted' || state === 'waiting',
    });
  };
  for (const record of history) {
    add(record, record.outcome, record.reason);
  }
  for (const tap of waiting) {
    // A tap the fold already refuses will be refused: no Undo for it.
    add(tap, refusedTapIds.has(tap.id) ? 'refused' : 'waiting', null);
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
  const withdrawable = category.entrants
    .filter((entrant) => WITHDRAWABLE.has(entrant.status))
    .map((entrant) => entrantOf(setup, category, entrant.entrantUuid))
    .filter((entrant): entrant is PadEntrant => entrant !== null)
    .sort((left, right) => left.runningOrder - right.runningOrder);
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
    withdrawable,
    taps: tapRows(setup, waiting, history, new Set(refusedTapIds)),
  };
}
