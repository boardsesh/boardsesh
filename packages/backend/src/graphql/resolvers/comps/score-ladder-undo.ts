import type { CategoryState } from '@boardsesh/comp-scoring';
import type { CompScoreRejection } from '@boardsesh/shared-schema/generated';
import type { CompRungRow } from '@boardsesh/db/schema';
import { foldIdOf, type CategoryRows, type LiveEvent } from './live-data';

/**
 * Undoing a swap or a skip by voiding it (docs/product/gym-comps.md, "Undoing
 * a swap or skip"). The fold reads the ladder from the rung rows, so a void
 * that brings a rung back must also put the rows back, in the same
 * transaction, or the fold and the rows disagree:
 *
 * - Undo a swap while that position is still the one being climbed: the rung
 *   the fold now climbs there goes `live`, rungs still swapped out stay `done`,
 *   spares not in use go back to `pending` (off the public view again).
 * - Undo a skip while nothing has been lit since: the skipped rung goes `live`.
 *
 * Only once, and only directly: voiding the void (a redo) is refused, as is
 * undoing after the host has moved on. Swap or skip again instead. Only hosts
 * may do it, as only hosts swap and skip.
 */

export type RungStateChange = { rungId: number; state: CompRungRow['state'] };

export type LadderUndoPlan =
  | { kind: 'none' }
  | { kind: 'refused'; reason: CompScoreRejection }
  | { kind: 'rows'; changes: RungStateChange[] };

const LADDER_KINDS: ReadonlySet<string> = new Set(['rung_swapped', 'rung_skipped']);

/** The event a chain of voids ends on. */
function chainBottom(rows: CategoryRows, target: LiveEvent): LiveEvent {
  const byId = new Map(rows.events.map((event) => [event.id, event]));
  let current = target;
  for (let depth = 0; current.kind === 'void' && current.targetEventId && depth < rows.events.length; depth += 1) {
    const next = byId.get(current.targetEventId);
    if (!next) {
      break;
    }
    current = next;
  }
  return current;
}

function undoSwap(rows: CategoryRows, swap: LiveEvent, before: CategoryState, after: CategoryState): LadderUndoPlan {
  const swappedOut = foldIdOf(swap.rungId);
  const slotBefore = before.ladder.find((slot) => slot.replacedRungIds.includes(swappedOut));
  const slotAfter = after.ladder.find((slot) => slot.primaryRungId === slotBefore?.primaryRungId);
  if (!slotBefore || !slotAfter || slotBefore.phase !== 'live') {
    return { kind: 'refused', reason: 'ladder_moved_on' };
  }
  const primary = rows.rungs.find((rung) => foldIdOf(rung.id) === slotAfter.primaryRungId);
  const slotRungs = rows.rungs.filter(
    (rung) => rung.id === primary?.id || (rung.spareOfRungId !== null && rung.position === primary?.position),
  );
  const changes = slotRungs.map((rung): RungStateChange => {
    const foldId = foldIdOf(rung.id);
    if (foldId === slotAfter.rungId) {
      return { rungId: rung.id, state: 'live' };
    }
    return { rungId: rung.id, state: slotAfter.replacedRungIds.includes(foldId) ? 'done' : 'pending' };
  });
  return { kind: 'rows', changes };
}

function undoSkip(rows: CategoryRows, skip: LiveEvent): LadderUndoPlan {
  const skipped = rows.rungs.find((rung) => rung.id === skip.rungId);
  const movedOn = rows.rungs.some(
    (rung) =>
      rung.state === 'live' || (skipped !== undefined && rung.position > skipped.position && rung.state !== 'pending'),
  );
  if (!skipped || skipped.state !== 'skipped' || movedOn) {
    return { kind: 'refused', reason: 'ladder_moved_on' };
  }
  return { kind: 'rows', changes: [{ rungId: skipped.id, state: 'live' }] };
}

/**
 * What voiding `target` does to the ladder. `before` is the fold without the
 * void, `after` with it.
 */
export function planLadderUndo(
  rows: CategoryRows,
  target: LiveEvent,
  before: CategoryState,
  after: CategoryState,
  isHost: boolean,
): LadderUndoPlan {
  const bottom = chainBottom(rows, target);
  if (!LADDER_KINDS.has(bottom.kind)) {
    return { kind: 'none' };
  }
  if (bottom.id !== target.id || before.voidedEventIds.includes(target.id)) {
    return { kind: 'refused', reason: 'ladder_redo' };
  }
  if (!isHost) {
    return { kind: 'refused', reason: 'host_only' };
  }
  return target.kind === 'rung_swapped' ? undoSwap(rows, target, before, after) : undoSkip(rows, target);
}
