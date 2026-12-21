import { compareEventOrder, type ValidScoreEvent } from './events';
import type { Ladder } from './ladder';
import type { EntrantRungRecord, EntrantState, OutReason, RejectedEvent, RejectionReason } from './state-types';
import type { FoldEntrant } from './types';

interface SlotRecord {
  goes: number;
  toppedOnGo: number | null;
}

interface OutMark {
  slotIndex: number | null;
  reason: OutReason;
}

export interface EntrantReplay {
  state: EntrantState;
  /** First slot they still have to top, or null when none is left to climb. */
  currentSlotIndex: number | null;
  /** Events that changed this entrant's state. */
  countedEventIds: string[];
  rejected: RejectedEvent[];
}

interface ReplayContext {
  ladder: Ladder;
  lives: number;
  startRungPosition: number;
}

type Placed = { event: ValidScoreEvent; slotIndex: number };

/**
 * Finds where each event lands on the ladder. Goes on a swapped-out rung or a
 * skipped position are cancelled: they neither count nor appear as rejected.
 */
function placeEvents(
  events: readonly ValidScoreEvent[],
  ladder: Ladder,
  reject: (event: ValidScoreEvent, reason: RejectionReason) => void,
): Placed[] {
  const placed: Placed[] = [];
  for (const event of events) {
    const slotIndex = ladder.slotIndexByRungId.get(event.rungId ?? '');
    if (slotIndex === undefined) {
      reject(event, 'rung_not_active');
      continue;
    }
    const slot = ladder.slots[slotIndex];
    if (event.kind !== 'withdraw') {
      if (slot.skipped || slot.replacedRungIds.includes(event.rungId ?? '')) {
        continue;
      }
      if (event.rungId !== slot.rungId) {
        reject(event, 'rung_not_active');
        continue;
      }
      if (slotIndex > ladder.currentIndex) {
        reject(event, 'rung_not_reached');
        continue;
      }
    }
    placed.push({ event, slotIndex });
  }
  // Ladder order first, then seq: a top stamped late on an earlier rung still
  // counts before the goes it unlocked on the next one.
  return placed.sort((left, right) => left.slotIndex - right.slotIndex || compareEventOrder(left.event, right.event));
}

/**
 * Replays one entrant's top, fall and withdraw events on the ladder and works
 * out where they stand. Lives carry across rungs; a rung the host closed before
 * they topped it puts them out there.
 */
export function replayEntrant(
  entrant: FoldEntrant,
  events: readonly ValidScoreEvent[],
  context: ReplayContext,
): EntrantReplay {
  const { ladder, lives, startRungPosition } = context;
  const rejected: RejectedEvent[] = [];
  const reject = (event: ValidScoreEvent, reason: RejectionReason) => {
    rejected.push({ eventId: event.id, seq: event.seq, reason });
  };
  const records = new Map<number, SlotRecord>();
  const countedEventIds: string[] = [];
  let livesLeft = lives;
  let out: OutMark | null = null;

  const isEligible = (slotIndex: number) =>
    !ladder.slots[slotIndex].skipped && ladder.slots[slotIndex].position >= startRungPosition;
  const isTopped = (slotIndex: number) => (records.get(slotIndex)?.toppedOnGo ?? null) !== null;
  const findCurrentSlot = (): number | null => {
    const slot = ladder.slots.find((candidate) => isEligible(candidate.index) && !isTopped(candidate.index));
    return slot ? slot.index : null;
  };

  if (entrant.status === 'no_show') {
    events.forEach((event) => reject(event, 'entrant_no_show'));
  } else {
    for (const { event, slotIndex } of placeEvents(events, ladder, reject)) {
      if (out) {
        reject(event, 'entrant_out');
        continue;
      }
      if (event.kind === 'withdraw') {
        out = { slotIndex, reason: 'withdrawn' };
        countedEventIds.push(event.id);
        continue;
      }
      if (ladder.slots[slotIndex].position < startRungPosition) {
        reject(event, 'below_start_rung');
        continue;
      }
      const currentSlot = findCurrentSlot();
      if (currentSlot === null || slotIndex < currentSlot) {
        reject(event, 'already_topped');
        continue;
      }
      if (slotIndex > currentSlot) {
        reject(event, 'not_through');
        continue;
      }
      const record = records.get(slotIndex) ?? { goes: 0, toppedOnGo: null };
      record.goes += 1;
      if (event.kind === 'top') {
        record.toppedOnGo = record.goes;
      } else {
        livesLeft -= 1;
        if (livesLeft <= 0) {
          out = { slotIndex, reason: 'lives' };
        }
      }
      records.set(slotIndex, record);
      countedEventIds.push(event.id);
    }
  }

  const currentSlotIndex = findCurrentSlot();
  const eligibleSlots = ladder.slots.filter((slot) => isEligible(slot.index));
  const reachedEligible = eligibleSlots.filter((slot) => slot.index <= ladder.currentIndex);
  if (!out && entrant.status === 'withdrawn') {
    const lastReached = reachedEligible.at(-1)?.index ?? null;
    const stoppedAt =
      currentSlotIndex !== null && currentSlotIndex <= ladder.currentIndex ? currentSlotIndex : lastReached;
    out = { slotIndex: stoppedAt, reason: 'withdrawn' };
  }
  if (
    !out &&
    entrant.status !== 'no_show' &&
    currentSlotIndex !== null &&
    currentSlotIndex <= ladder.currentIndex &&
    currentSlotIndex !== ladder.liveIndex
  ) {
    out = { slotIndex: currentSlotIndex, reason: 'rung_closed' };
  }

  let status: EntrantState['status'];
  if (entrant.status === 'no_show') {
    status = 'no_show';
  } else if (out) {
    status = 'out';
  } else if (currentSlotIndex !== null && currentSlotIndex === ladder.liveIndex) {
    status = 'in';
  } else if (reachedEligible.length === 0) {
    status = 'waiting';
  } else {
    status = 'through';
  }

  const rungs: EntrantRungRecord[] = [...records.entries()]
    .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
    .map(([slotIndex, record]) => ({
      rungId: ladder.slots[slotIndex].rungId,
      position: ladder.slots[slotIndex].position,
      goes: record.goes,
      topped: record.toppedOnGo !== null,
      toppedOnGo: record.toppedOnGo,
    }));
  const toppedRungs = rungs.filter((rung) => rung.topped);
  const highestTopped = toppedRungs.at(-1) ?? null;
  const outSlotIndex = out?.slotIndex ?? null;

  return {
    state: {
      entrantId: entrant.id,
      divisionId: entrant.divisionId,
      runningOrder: entrant.runningOrder,
      status,
      livesLeft,
      outRungId: outSlotIndex === null ? null : ladder.slots[outSlotIndex].rungId,
      outReason: out?.reason ?? null,
      highestToppedRungId: highestTopped?.rungId ?? null,
      highestToppedPosition: highestTopped?.position ?? null,
      goesOnToppedRungs: toppedRungs.reduce((total, rung) => total + rung.goes, 0),
      goesOnLiveRung: ladder.liveIndex >= 0 ? (records.get(ladder.liveIndex)?.goes ?? 0) : 0,
      rungs,
    },
    currentSlotIndex,
    countedEventIds,
    rejected,
  };
}
