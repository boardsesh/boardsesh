import type { CategoryState } from '@boardsesh/comp-scoring';
import type { CompCallKind, CompLastCall } from '@boardsesh/shared-schema/generated';
import { foldCategoryRows, foldIdOf, type CategoryRows, type LiveEvent } from './live-data';
import type { UuidMaps } from './live-snapshot';

/**
 * The call every screen shows for 6 seconds (contracts.md, "lastCall"): the
 * most recent go that still counts, and what it did. A go is a top or a fall.
 * It still counts when no void cancels it, the fold did not reject it, and it
 * was on the rung climbed at its position (not one swapped out or skipped).
 *
 * What the go did is read from the fold of the events up to it, so a later
 * withdraw or check-in does not rewrite an earlier call:
 *
 * - fall: `out` when it cost the last life, else `life_lost`;
 * - top: `winner` when everyone else ranked in the division is out and the
 *   climber holds first place alone; `through_all` when it was on the last rung
 *   of the ladder; else `sent`.
 */

function newestCountedGo(rows: CategoryRows, state: CategoryState): LiveEvent | null {
  const voided = new Set(state.voidedEventIds);
  const rejected = new Set(state.rejected.map((rejection) => rejection.eventId));
  const climbedRungIds = new Set(state.ladder.filter((slot) => slot.phase !== 'skipped').map((slot) => slot.rungId));
  for (let index = rows.events.length - 1; index >= 0; index -= 1) {
    const event = rows.events[index];
    if (
      (event.kind === 'top' || event.kind === 'fall') &&
      !voided.has(event.id) &&
      !rejected.has(event.id) &&
      climbedRungIds.has(foldIdOf(event.rungId))
    ) {
      return event;
    }
  }
  return null;
}

function callKind(go: LiveEvent, stateAtGo: CategoryState): CompCallKind | null {
  const entrantFoldId = go.entrantId === null ? null : foldIdOf(go.entrantId);
  const entrant = stateAtGo.entrants.find((candidate) => candidate.entrantId === entrantFoldId);
  if (!entrant) {
    return null;
  }
  if (go.kind === 'fall') {
    return entrant.status === 'out' && entrant.outReason === 'lives' ? 'out' : 'life_lost';
  }
  const division = stateAtGo.standings.find((standings) => standings.divisionId === entrant.divisionId);
  const ranked = division?.rows.filter((row) => row.status !== 'no_show') ?? [];
  const others = ranked.filter((row) => row.entrantId !== entrant.entrantId);
  const ownRow = ranked.find((row) => row.entrantId === entrant.entrantId);
  if (others.length > 0 && others.every((row) => row.status === 'out') && ownRow?.place === 1 && !ownRow.sharedPlace) {
    return 'winner';
  }
  const lastClimbable = stateAtGo.ladder.filter((slot) => slot.phase !== 'skipped').at(-1);
  if (lastClimbable && lastClimbable.rungId === foldIdOf(go.rungId)) {
    return 'through_all';
  }
  return 'sent';
}

export function lastCallOf(rows: CategoryRows, state: CategoryState, maps: UuidMaps): CompLastCall | null {
  const go = newestCountedGo(rows, state);
  if (!go) {
    return null;
  }
  const stateAtGo = foldCategoryRows({ ...rows, events: rows.events.filter((event) => event.seq <= go.seq) });
  const kind = callKind(go, stateAtGo);
  const entrantUuid = maps.entrant(go.entrantId === null ? null : foldIdOf(go.entrantId));
  const rungUuid = maps.revealedRung(foldIdOf(go.rungId));
  if (!kind || !entrantUuid || !rungUuid) {
    return null;
  }
  return { kind, entrantUuid, rungUuid, at: go.recordedAt.toISOString() };
}
