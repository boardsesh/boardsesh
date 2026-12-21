import type { ValidScoreEvent } from './events';
import type { LadderPhase, RejectedEvent, RejectionReason } from './state-types';
import type { CategoryStatus, FoldRung } from './types';

/** One climbing position: a primary rung plus the spares that can replace it. */
export interface LadderSlot {
  index: number;
  position: number;
  primaryRungId: string;
  /** The rung climbed here after every swap that still stands. */
  rungId: string;
  replacedRungIds: string[];
  /** Spares not used yet, in the order they take over. */
  unusedSpareIds: string[];
  skipped: boolean;
  phase: LadderPhase;
}

export interface Ladder {
  slots: LadderSlot[];
  /** Every rung that belongs to a slot (primaries and their spares) → slot index. */
  slotIndexByRungId: ReadonlyMap<string, number>;
  /** The slot being climbed, or -1. Never a skipped slot. */
  liveIndex: number;
  /** The furthest slot the host has reached (live, done or skipped there), or -1. */
  currentIndex: number;
  /** Swap and skip events that were applied. */
  appliedEventIds: ReadonlySet<string>;
  rejected: RejectedEvent[];
}

const CLOSED_CATEGORY_STATUSES: ReadonlySet<CategoryStatus> = new Set(['finished', 'published']);
// Spare chains longer than this are treated as broken data, not followed forever.
const MAX_SPARE_DEPTH = 64;

function compareRungs(left: FoldRung, right: FoldRung): number {
  if (left.position !== right.position) {
    return left.position - right.position;
  }
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

/**
 * The spares that can take over from `rungId`, in takeover order: each spare
 * is followed by its own spares before its next sibling, so a broken spare
 * hands over to the spare declared for it. Siblings keep position-then-id
 * order. Chains that never reach a primary rung are left out.
 */
function collectSpares(rungId: string, sparesByParent: ReadonlyMap<string, readonly FoldRung[]>, depth = 0): string[] {
  if (depth >= MAX_SPARE_DEPTH) {
    return [];
  }
  return (sparesByParent.get(rungId) ?? []).flatMap((spare) => [
    spare.id,
    ...collectSpares(spare.id, sparesByParent, depth + 1),
  ]);
}

function applyLadderEvent(slot: LadderSlot, event: ValidScoreEvent): RejectionReason | null {
  if (slot.skipped) {
    return 'already_skipped';
  }
  if (event.rungId !== slot.rungId) {
    return 'rung_not_active';
  }
  if (event.kind === 'rung_skipped') {
    slot.skipped = true;
    return null;
  }
  const spareId = slot.unusedSpareIds.shift();
  if (!spareId) {
    return 'no_spare';
  }
  slot.replacedRungIds.push(slot.rungId);
  slot.rungId = spareId;
  return null;
}

/**
 * Builds the ladder the category is climbed on: spares folded into their
 * position, swaps and skips applied in seq order, and each position's phase
 * read from the rung states the host's moves wrote. The fold never advances
 * a rung itself.
 */
export function buildLadder(
  rungs: readonly FoldRung[],
  ladderEvents: readonly ValidScoreEvent[],
  categoryStatus: CategoryStatus,
): Ladder {
  const rungsById = new Map(rungs.map((rung) => [rung.id, rung]));
  const sortedRungs = [...rungs].sort(compareRungs);
  const slots: LadderSlot[] = sortedRungs
    .filter((rung) => !rung.spareOfRungId)
    .map((rung, index) => ({
      index,
      position: rung.position,
      primaryRungId: rung.id,
      rungId: rung.id,
      replacedRungIds: [],
      unusedSpareIds: [],
      skipped: false,
      phase: 'pending',
    }));

  const sparesByParent = new Map<string, FoldRung[]>();
  for (const rung of sortedRungs) {
    if (rung.spareOfRungId) {
      sparesByParent.set(rung.spareOfRungId, [...(sparesByParent.get(rung.spareOfRungId) ?? []), rung]);
    }
  }
  const slotIndexByRungId = new Map(slots.map((slot) => [slot.primaryRungId, slot.index]));
  for (const slot of slots) {
    slot.unusedSpareIds = collectSpares(slot.primaryRungId, sparesByParent);
    for (const spareId of slot.unusedSpareIds) {
      slotIndexByRungId.set(spareId, slot.index);
    }
  }

  const appliedEventIds = new Set<string>();
  const rejected: RejectedEvent[] = [];
  for (const event of ladderEvents) {
    const slotIndex = slotIndexByRungId.get(event.rungId ?? '');
    const problem = slotIndex === undefined ? 'rung_not_active' : applyLadderEvent(slots[slotIndex], event);
    if (problem) {
      rejected.push({ eventId: event.id, seq: event.seq, reason: problem });
    } else {
      appliedEventIds.add(event.id);
    }
  }

  const slotRungs = (slot: LadderSlot) =>
    [slot.primaryRungId, ...slot.replacedRungIds, slot.rungId, ...slot.unusedSpareIds].map((id) => rungsById.get(id));
  let liveIndex = -1;
  let reachedIndex = -1;
  for (const slot of slots) {
    if (rungsById.get(slot.rungId)?.state === 'skipped') {
      slot.skipped = true;
    }
    const states = new Set(slotRungs(slot).map((rung) => rung?.state));
    if (states.has('live') && !slot.skipped) {
      liveIndex = slot.index;
    }
    if (states.has('live') || states.has('done')) {
      reachedIndex = slot.index;
    }
  }
  if (CLOSED_CATEGORY_STATUSES.has(categoryStatus)) {
    liveIndex = -1;
  }
  const currentIndex = liveIndex >= 0 ? liveIndex : reachedIndex;

  for (const slot of slots) {
    if (slot.skipped) {
      slot.phase = 'skipped';
    } else if (slot.index === liveIndex) {
      slot.phase = 'live';
    } else if (slot.index <= currentIndex) {
      slot.phase = 'closed';
    } else {
      slot.phase = 'pending';
    }
  }

  return { slots, slotIndexByRungId, liveIndex, currentIndex, appliedEventIds, rejected };
}
