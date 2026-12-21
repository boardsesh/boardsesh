import {
  foldCategory,
  type CategoryState,
  type EntrantState,
  type FoldDivision,
  type FoldEntrant,
  type FoldRung,
  type FoldScoreEvent,
} from '@boardsesh/comp-scoring';
import type {
  CompCategory,
  CompLiveCategory,
  CompLiveEntrant,
  CompLiveSnapshot,
} from '@boardsesh/graphql/operations/comp-live';
import type { CompTap, CompTapRecord } from './comp-score-outbox';

// The judge pad never waits on the network: each tap still waiting to send is
// folded onto the newest snapshot with `@boardsesh/comp-scoring`, the same
// fold the server runs. A snapshot carries the folded state, not the events,
// so this rebuilds a short event history that folds to exactly that state on
// the live climb (`seedEvents`), checks that it does, then appends the waiting
// taps. If the rebuilt history doesn't reproduce the snapshot, nothing is
// folded and the pad shows the snapshot as it is, with the taps marked as
// waiting.

const SEED = 'seed:';
const PRIOR_RUNG_ID = `${SEED}prior`;
const NEXT_RUNG_ID = `${SEED}next`;

export type OptimisticCategory = {
  /** The live category with the waiting taps folded in (or the snapshot's, unchanged). */
  category: CompLiveCategory;
  /** The waiting taps are in `category`. False when the snapshot couldn't be rebuilt. */
  folded: boolean;
  /** Waiting taps the fold refused: the server will refuse them too. */
  refusedTapIds: string[];
};

type LiveRung = NonNullable<CompLiveCategory['liveRung']>;

/** Seed events for one entrant, oldest first: kind and, for a tap this phone sent, its id. */
type SeedStep = { kind: 'top' | 'fall' | 'withdraw'; rungId: string; id?: string };

function seedStart(startRungPosition: number, livePosition: number, hasNextRung: boolean): number {
  if (startRungPosition < livePosition) {
    return livePosition - 1;
  }
  if (startRungPosition === livePosition || !hasNextRung) {
    return startRungPosition;
  }
  return livePosition + 1;
}

/**
 * The goes on the live climb that put an entrant where the snapshot says, as
 * kinds in order. Null when the state can't be rebuilt from the snapshot.
 */
function liveSteps(entrant: CompLiveEntrant, liveRung: LiveRung): SeedStep['kind'][] | null {
  const goes = entrant.goesOnLiveRung;
  const falls = (count: number): SeedStep['kind'][] => Array.from({ length: count }, () => 'fall');
  switch (entrant.status) {
    case 'in':
      return falls(goes);
    case 'through':
      return goes > 0 ? [...falls(goes - 1), 'top'] : null;
    case 'out': {
      if (entrant.outRungUuid !== liveRung.rungUuid) {
        return [];
      }
      if (entrant.outReason === 'lives') {
        return goes > 0 ? falls(goes) : null;
      }
      if (entrant.outReason === 'withdrawn') {
        const toppedLive = entrant.highestToppedPosition === liveRung.position;
        if (toppedLive) {
          return goes > 0 ? [...falls(goes - 1), 'top', 'withdraw'] : null;
        }
        return [...falls(goes), 'withdraw'];
      }
      return null;
    }
    default:
      return [];
  }
}

/** Gives the steps the ids of this phone's counted taps on that climb, where their kinds line up. */
function withKnownIds(steps: SeedStep[], known: readonly CompTapRecord[]): SeedStep[] {
  const remaining = [...known];
  const assigned = [...steps];
  // Latest steps first: this phone's taps are most likely the newest goes.
  for (let index = assigned.length - 1; index >= 0 && remaining.length > 0; index -= 1) {
    const matchIndex = remaining.findLastIndex((tap) => tap.kind === assigned[index].kind);
    if (matchIndex >= 0) {
      assigned[index] = { ...assigned[index], id: remaining[matchIndex].id };
      remaining.splice(matchIndex, 1);
    }
  }
  // A known tap left over means the server no longer counts it (someone undid
  // it): use no ids at all rather than pin one to the wrong go.
  return remaining.length > 0 ? steps : assigned;
}

function sameState(seed: CategoryState, live: CompLiveCategory): boolean {
  if (seed.rejected.length > 0 || !seed.liveRung || !live.liveRung) {
    return false;
  }
  if (
    seed.upNow !== (live.upNow ?? null) ||
    seed.upNext.join() !== live.upNext.join() ||
    seed.hostPrompt !== (live.hostPrompt ?? null) ||
    seed.liveRung.inCount !== live.liveRung.inCount ||
    seed.liveRung.throughCount !== live.liveRung.throughCount
  ) {
    return false;
  }
  const seedById = new Map(seed.entrants.map((entrant) => [entrant.entrantId, entrant]));
  return live.entrants.every((entrant) => {
    const folded = seedById.get(entrant.entrantUuid);
    return (
      folded !== undefined &&
      folded.status === entrant.status &&
      folded.livesLeft === entrant.livesLeft &&
      folded.goesOnLiveRung === entrant.goesOnLiveRung
    );
  });
}

function mapEntrant(base: CompLiveEntrant, folded: EntrantState | undefined, liveRung: LiveRung): CompLiveEntrant {
  if (!folded) {
    return base;
  }
  const out = folded.status === 'out';
  const outOnLive = out && folded.outRungId === liveRung.rungUuid;
  const toppedLive = folded.rungs.some((rung) => rung.rungId === liveRung.rungUuid && rung.topped);
  let outRungUuid: string | null = null;
  let outReason: CompLiveEntrant['outReason'] = null;
  if (outOnLive) {
    outRungUuid = liveRung.rungUuid;
    outReason = folded.outReason;
  } else if (out) {
    outRungUuid = base.outRungUuid ?? null;
    outReason = base.outReason ?? null;
  }
  return {
    ...base,
    status: folded.status,
    livesLeft: folded.livesLeft,
    goesOnLiveRung: folded.goesOnLiveRung,
    outRungUuid,
    outReason,
    // Standings fields stay the server's until it answers, except a top on this climb.
    highestToppedPosition: toppedLive ? liveRung.position : (base.highestToppedPosition ?? null),
  };
}

function tapEvent(tap: CompTap, categoryId: string, seq: number): FoldScoreEvent {
  return {
    id: tap.id,
    categoryId,
    seq,
    kind: tap.kind,
    entrantId: tap.entrantUuid,
    rungId: tap.rungUuid,
    targetEventId: tap.targetEventId,
  };
}

/**
 * The live category as the judge should see it now: the snapshot plus every
 * tap still waiting, in tap order. `counted` is this phone's answered history;
 * its counted taps keep their ids in the rebuilt history, so a waiting Undo of
 * one of them folds too.
 */
export function foldWaitingTaps(
  snapshot: CompLiveSnapshot,
  categoryUuid: string,
  waiting: readonly CompTap[],
  counted: readonly CompTapRecord[] = [],
): OptimisticCategory | null {
  const live = snapshot.categories.find((candidate) => candidate.categoryUuid === categoryUuid);
  const setup: CompCategory | undefined = snapshot.comp.categories.find((candidate) => candidate.uuid === categoryUuid);
  if (!live || !setup) {
    return null;
  }
  const unchanged: OptimisticCategory = { category: live, folded: waiting.length === 0, refusedTapIds: [] };
  const liveRung = live.liveRung;
  if (waiting.length === 0 || !liveRung) {
    return unchanged;
  }
  const position = liveRung.position;
  const category = { id: categoryUuid, lives: setup.lives, status: live.status };
  const rungs: FoldRung[] = [
    { id: PRIOR_RUNG_ID, categoryId: categoryUuid, position: position - 1, spareOfRungId: null, state: 'done' },
    { id: liveRung.rungUuid, categoryId: categoryUuid, position, spareOfRungId: null, state: 'live' },
  ];
  if (liveRung.hasNextRung) {
    rungs.push({
      id: NEXT_RUNG_ID,
      categoryId: categoryUuid,
      position: position + 1,
      spareOfRungId: null,
      state: 'pending',
    });
  }
  const divisions: FoldDivision[] = setup.divisions.map((division) => ({
    id: division.uuid,
    categoryId: categoryUuid,
    startRungPosition: seedStart(division.startRungPosition, position, liveRung.hasNextRung),
  }));
  const startByDivision = new Map(setup.divisions.map((division) => [division.uuid, division.startRungPosition]));
  const entrants: FoldEntrant[] = setup.entrants.map((entrant) => ({
    id: entrant.uuid,
    categoryId: categoryUuid,
    divisionId: entrant.divisionUuid,
    runningOrder: entrant.runningOrder,
    status: entrant.status,
  }));
  const voidedByThisPhone = new Set(
    counted
      .filter((record) => record.kind === 'void' && record.outcome === 'counted')
      .map((record) => record.targetEventId),
  );
  const liveById = new Map(live.entrants.map((entrant) => [entrant.entrantUuid, entrant]));

  const seed: FoldScoreEvent[] = [];
  const push = (step: SeedStep, entrantId: string) => {
    const seq = seed.length + 1;
    seed.push({
      id: step.id ?? `${SEED}${seq}`,
      categoryId: categoryUuid,
      seq,
      kind: step.kind,
      entrantId,
      rungId: step.rungId,
      targetEventId: null,
    });
  };
  for (const entrant of [...setup.entrants].sort((left, right) => left.runningOrder - right.runningOrder)) {
    const state = liveById.get(entrant.uuid);
    if (!state || state.status === 'waiting' || state.status === 'no_show') {
      continue;
    }
    const startsBelow = (startByDivision.get(entrant.divisionUuid) ?? position) < position;
    if (state.status === 'out' && state.outRungUuid !== liveRung.rungUuid) {
      // Out on an earlier climb: the lives they lost, then a withdrawal there
      // unless the last fall already put them out.
      const livesLost = setup.lives - state.livesLeft;
      if (livesLost < 0 || (livesLost > 0 && !startsBelow)) {
        return unchanged;
      }
      for (let fall = 0; fall < livesLost; fall += 1) {
        push({ kind: 'fall', rungId: PRIOR_RUNG_ID }, entrant.uuid);
      }
      if (state.livesLeft > 0 && entrant.status !== 'withdrawn') {
        push({ kind: 'withdraw', rungId: PRIOR_RUNG_ID }, entrant.uuid);
      }
      continue;
    }
    const kinds = liveSteps(state, liveRung);
    if (!kinds) {
      return unchanged;
    }
    const liveFalls = kinds.filter((kind) => kind === 'fall').length;
    const priorFalls = setup.lives - state.livesLeft - liveFalls;
    if (priorFalls < 0 || (!startsBelow && priorFalls > 0)) {
      return unchanged;
    }
    if (startsBelow) {
      for (let fall = 0; fall < priorFalls; fall += 1) {
        push({ kind: 'fall', rungId: PRIOR_RUNG_ID }, entrant.uuid);
      }
      push({ kind: 'top', rungId: PRIOR_RUNG_ID }, entrant.uuid);
    }
    const known = counted.filter(
      (record) =>
        record.outcome === 'counted' &&
        record.kind !== 'void' &&
        record.entrantUuid === entrant.uuid &&
        record.rungUuid === liveRung.rungUuid &&
        !voidedByThisPhone.has(record.id),
    );
    const steps = withKnownIds(
      kinds.map((kind) => ({ kind, rungId: liveRung.rungUuid })),
      known,
    );
    for (const step of steps) {
      push(step, entrant.uuid);
    }
  }

  if (!sameState(foldCategory(category, divisions, rungs, entrants, seed), live)) {
    return unchanged;
  }
  // Each waiting tap is checked the way the server checks it (score-batch.ts):
  // folded with everything before it and kept only if it counts. A refused tap
  // stays out, so an Undo later in the queue can't bring it back to life.
  let seq = Math.max(seed.length, snapshot.lastSeq ?? 0, live.lastSeq ?? 0);
  const kept: FoldScoreEvent[] = [...seed];
  const keptIds = new Set(seed.map((event) => event.id));
  const refusedTapIds: string[] = [];
  let folded = foldCategory(category, divisions, rungs, entrants, kept);
  for (const tap of waiting) {
    if (tap.kind === 'void' && (tap.targetEventId === null || !keptIds.has(tap.targetEventId))) {
      // An Undo of a go this history doesn't hold: only the server can judge it.
      continue;
    }
    const event = tapEvent(tap, categoryUuid, seq + 1);
    const candidate = foldCategory(category, divisions, rungs, entrants, [...kept, event]);
    const counts =
      !candidate.rejected.some((rejection) => rejection.eventId === tap.id) &&
      (tap.kind === 'void' || candidate.lastUndoableEventId === tap.id);
    if (!counts) {
      if (tap.kind !== 'void') {
        refusedTapIds.push(tap.id);
      }
      continue;
    }
    seq += 1;
    kept.push(event);
    keptIds.add(tap.id);
    folded = candidate;
  }
  const foldedById = new Map(folded.entrants.map((entrant) => [entrant.entrantId, entrant]));
  const undoable = folded.lastUndoableEventId;
  const serverUndoableVoided = waiting.some(
    (tap) => tap.kind === 'void' && tap.targetEventId === (live.lastUndoableEventId ?? null),
  );
  let lastUndoableEventId: string | null;
  if (undoable !== null && !undoable.startsWith(SEED)) {
    lastUndoableEventId = undoable;
  } else {
    lastUndoableEventId = serverUndoableVoided ? null : (live.lastUndoableEventId ?? null);
  }

  return {
    category: {
      ...live,
      entrants: live.entrants.map((entrant) => mapEntrant(entrant, foldedById.get(entrant.entrantUuid), liveRung)),
      liveRung: folded.liveRung
        ? {
            ...liveRung,
            inCount: folded.liveRung.inCount,
            throughCount: folded.liveRung.throughCount,
            complete: folded.liveRung.complete,
          }
        : liveRung,
      upNow: folded.upNow,
      upNext: folded.upNext,
      hostPrompt: folded.hostPrompt,
      lastUndoableEventId,
    },
    folded: true,
    refusedTapIds,
  };
}
