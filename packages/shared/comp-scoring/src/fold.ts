import { prepareEvents, type ValidScoreEvent } from './events';
import { replayEntrant, type EntrantReplay } from './entrant-replay';
import { buildLadder, type Ladder } from './ladder';
import { rankEntrants } from './standings';
import type { CategoryState, EntrantState, HostPrompt, LiveRungState } from './state-types';
import {
  DEFAULT_LIVES,
  type FoldCategory,
  type FoldDivision,
  type FoldEntrant,
  type FoldRung,
  type FoldScoreEvent,
} from './types';

function startingLives(lives: number): number {
  return Number.isFinite(lives) && lives >= 1 ? Math.floor(lives) : DEFAULT_LIVES;
}

function compareIds(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareEntrants(left: FoldEntrant, right: FoldEntrant): number {
  return left.runningOrder - right.runningOrder || compareIds(left.id, right.id);
}

/**
 * Rotation on the live rung: fewest goes on it first, then running order. A
 * climber who falls with lives left goes again once everyone still in has had
 * as many goes, which is one rotation.
 */
function rotation(entrants: readonly EntrantState[]): EntrantState[] {
  return entrants
    .filter((entrant) => entrant.status === 'in')
    .sort(
      (left, right) =>
        left.goesOnLiveRung - right.goesOnLiveRung ||
        left.runningOrder - right.runningOrder ||
        compareIds(left.entrantId, right.entrantId),
    );
}

function liveRungState(ladder: Ladder, replays: readonly EntrantReplay[]): LiveRungState | null {
  if (ladder.liveIndex < 0) {
    return null;
  }
  const slot = ladder.slots[ladder.liveIndex];
  const climbers = replays.map((replay) => replay.state);
  const inCount = climbers.filter((entrant) => entrant.status === 'in').length;
  const throughCount = climbers.filter(
    (entrant) =>
      entrant.status !== 'no_show' && entrant.rungs.some((rung) => rung.rungId === slot.rungId && rung.topped),
  ).length;
  return {
    rungId: slot.rungId,
    position: slot.position,
    inCount,
    throughCount,
    complete: inCount === 0,
    hasNextRung: ladder.slots.some((candidate) => candidate.index > ladder.liveIndex && !candidate.skipped),
  };
}

function hostPrompt(category: FoldCategory, replays: readonly EntrantReplay[]): HostPrompt | null {
  if (category.status !== 'live') {
    return null;
  }
  if (replays.some((replay) => replay.state.status === 'in')) {
    return null;
  }
  const canClimbOn = replays.some(
    (replay) =>
      (replay.state.status === 'through' || replay.state.status === 'waiting') && replay.currentSlotIndex !== null,
  );
  return canClimbOn ? 'next_rung' : 'end_category';
}

/**
 * Folds a category's append-only score events into who is in, who is out, who
 * is up and the standings of every division. Pure and deterministic: events,
 * rungs and entrants may arrive in any order (events are ordered by `seq`).
 * Bad events are reported in `rejected`, never thrown.
 */
export function foldCategory(
  category: FoldCategory,
  divisions: readonly FoldDivision[],
  rungs: readonly FoldRung[],
  entrants: readonly FoldEntrant[],
  events: readonly FoldScoreEvent[],
): CategoryState {
  const lives = startingLives(category.lives);
  const categoryDivisions = divisions.filter((division) => division.categoryId === category.id);
  const divisionsById = new Map(categoryDivisions.map((division) => [division.id, division]));
  const categoryRungs = rungs.filter((rung) => rung.categoryId === category.id);

  const ignoredEntrantIds: string[] = [];
  const foldedEntrants: FoldEntrant[] = [];
  for (const entrant of [...entrants].sort(compareEntrants)) {
    if (entrant.categoryId === category.id && divisionsById.has(entrant.divisionId)) {
      foldedEntrants.push(entrant);
    } else {
      ignoredEntrantIds.push(entrant.id);
    }
  }

  const prepared = prepareEvents(
    category.id,
    events,
    new Set(foldedEntrants.map((entrant) => entrant.id)),
    new Set(categoryRungs.map((rung) => rung.id)),
  );
  const ladderEvents = prepared.active.filter(
    (event) => event.kind === 'rung_swapped' || event.kind === 'rung_skipped',
  );
  const ladder = buildLadder(categoryRungs, ladderEvents, category.status);

  const eventsByEntrant = new Map<string, ValidScoreEvent[]>();
  for (const event of prepared.active) {
    if (event.kind !== 'top' && event.kind !== 'fall' && event.kind !== 'withdraw') {
      continue;
    }
    const entrantEvents = eventsByEntrant.get(event.entrantId ?? '') ?? [];
    entrantEvents.push(event);
    eventsByEntrant.set(event.entrantId ?? '', entrantEvents);
  }

  const replays = foldedEntrants.map((entrant) =>
    replayEntrant(entrant, eventsByEntrant.get(entrant.id) ?? [], {
      ladder,
      lives,
      startRungPosition: divisionsById.get(entrant.divisionId)?.startRungPosition ?? 0,
    }),
  );
  const entrantStates = replays.map((replay) => replay.state);
  const inRotation = rotation(entrantStates);

  const countedEventIds = new Set([...ladder.appliedEventIds, ...replays.flatMap((replay) => replay.countedEventIds)]);
  const lastUndoable = [...prepared.active].reverse().find((event) => countedEventIds.has(event.id));
  const rejected = [...prepared.rejected, ...ladder.rejected, ...replays.flatMap((replay) => replay.rejected)].sort(
    (left, right) => left.seq - right.seq || compareIds(left.eventId, right.eventId),
  );

  return {
    categoryId: category.id,
    lives,
    ladder: ladder.slots.map((slot) => ({
      position: slot.position,
      rungId: slot.rungId,
      primaryRungId: slot.primaryRungId,
      replacedRungIds: [...slot.replacedRungIds],
      phase: slot.phase,
    })),
    liveRung: liveRungState(ladder, replays),
    upNow: inRotation[0]?.entrantId ?? null,
    upNext: inRotation.slice(1, 3).map((entrant) => entrant.entrantId),
    entrants: entrantStates,
    standings: categoryDivisions.map((division) => ({
      divisionId: division.id,
      rows: rankEntrants(entrantStates.filter((entrant) => entrant.divisionId === division.id)),
    })),
    hostPrompt: hostPrompt(category, replays),
    lastSeq: prepared.lastSeq,
    voidedEventIds: prepared.voidedEventIds,
    lastUndoableEventId: lastUndoable?.id ?? null,
    rejected,
    ignoredEntrantIds,
  };
}
