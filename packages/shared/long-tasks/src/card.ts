import { advanceCardProgress, EMPTY_CARD_PROGRESS, rebaseCardProgress, type CardProgressState } from './card-progress';
import { progressFraction } from './progress';
import { hasEnded } from './transitions';
import type { TaskRecord } from './types';

/** With no tick for this long a task leaves the mean, so one stuck upload doesn't hold the card still. */
export const CARD_STALL_MS = 60_000;

/** The most the card shows while something on it isn't done. */
const UNFINISHED_CEILING = 0.99;

export type CardAggregate = {
  /** The task the card names: the one started last of those not ended, or of all once every one has. Null with nothing on the card. */
  readonly lead: TaskRecord | null;
  /** "and 2 more" */
  readonly othersCount: number;
  /** What the card shows, from 0 to 1. Never less than in the aggregate before. */
  readonly fraction: number;
  /** The ids that make up the mean. Stalled tasks are on the card and not in here. */
  readonly countedIds: readonly string[];
  /** Carried to the next call. */
  readonly progress: CardProgressState;
};

export type CardOptions = {
  readonly now: number;
  readonly stallMs?: number;
  /**
   * When a task last ticked. The registry's `tickedAt` knows about ticks too small to change a record; without it the
   * record's `updatedAt` counts.
   */
  readonly tickedAt?: (record: TaskRecord) => number;
};

/** Whether a task leads over another: the later start. One that has not started leads only when none has. */
function isLaterStart(candidate: TaskRecord, best: TaskRecord): boolean {
  const isSameStart = (candidate.startedAt ?? -Infinity) === (best.startedAt ?? -Infinity);
  if (!isSameStart) {
    return (candidate.startedAt ?? -Infinity) > (best.startedAt ?? -Infinity);
  }
  return candidate.createdAt === best.createdAt ? candidate.id > best.id : candidate.createdAt > best.createdAt;
}

function leadOf(records: readonly TaskRecord[]): TaskRecord {
  const unfinished = records.filter(({ state }) => !hasEnded(state));
  const candidates = unfinished.length > 0 ? unfinished : records;
  return candidates.reduce((best, record) => (isLaterStart(record, best) ? record : best));
}

const cardFraction = ({ state, progress }: TaskRecord) => (state.is === 'done' ? 1 : (progressFraction(progress) ?? 0));

function tasksInMean(
  records: readonly TaskRecord[],
  { now, stallMs = CARD_STALL_MS, tickedAt = ({ updatedAt }) => updatedAt }: CardOptions,
): readonly TaskRecord[] {
  // A done task has nothing left to tick: it isn't stalled.
  const moving = records.filter((record) => record.state.is === 'done' || now - tickedAt(record) < stallMs);
  if (moving.some(({ state }) => state.is !== 'done') || records.every(({ state }) => state.is === 'done')) {
    return moving;
  }
  // Everything still at work has stalled. The one that ticked last stays, so there is always something to follow.
  const stalled = records.filter((record) => !moving.includes(record));
  const last = stalled.reduce((best, record) => (tickedAt(record) > tickedAt(best) ? record : best));
  return [...moving, last];
}

/**
 * What the one system card says about every task on it. Pass the aggregate before, or null for a new card. Automatic
 * work is left out: it never joins the card.
 */
export function aggregateCard(
  onCard: readonly TaskRecord[],
  previous: CardAggregate | null,
  options: CardOptions,
): CardAggregate {
  const records = onCard.filter(({ origin }) => origin === 'user');
  const before = previous?.progress ?? EMPTY_CARD_PROGRESS;
  if (records.length === 0) {
    return { lead: null, othersCount: 0, fraction: before.shown, countedIds: [], progress: before };
  }
  const counted = tasksInMean(records, options);
  const fractions = new Map(counted.map((record) => [record.id, cardFraction(record)]));
  const countedBefore = previous?.countedIds;
  const isSameGroup =
    !countedBefore || (countedBefore.length === fractions.size && countedBefore.every((id) => fractions.has(id)));
  const ceiling = records.every(({ state }) => state.is === 'done') ? 1 : UNFINISHED_CEILING;
  const progress = advanceCardProgress(
    isSameGroup ? before : rebaseCardProgress(before, fractions),
    fractions,
    ceiling,
  );
  return {
    lead: leadOf(records),
    othersCount: records.length - 1,
    fraction: progress.shown,
    countedIds: [...fractions.keys()],
    progress,
  };
}
