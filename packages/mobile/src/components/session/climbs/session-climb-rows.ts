import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { assignWorkoutTicks, isFourByFourStage } from '@boardsesh/workout-summary';
import type { SessionWorkoutView, WorkoutClimbView, WorkoutStageView } from '../workout/types';
import { climbEntryOf, logsByClimb, sessionClimbEntries, type SessionClimbEntry } from './session-climb-entries';

/** One climb of a 4x4, which is one set: its reps are what the row says. */
export type ClimbSet = { number: number; repsPerSet: number; climb: WorkoutClimbView };

export type SessionClimbsHeading =
  | { kind: 'block'; stage: WorkoutStageView }
  /** What the workout's climber did beside it. */
  | { kind: 'offPlan' }
  /** What everyone else did. */
  | { kind: 'crew' };

export type SessionClimbsRow =
  | { type: 'heading'; key: string; heading: SessionClimbsHeading; isFirst: boolean }
  | {
      type: 'climb';
      key: string;
      entry: SessionClimbEntry;
      set: ClimbSet | null;
      /** The session has this climb at another angle too, or the other way around. */
      isVariant: boolean;
    }
  /** A climb of the workout without a log to show: skipped, or logged where this viewer can't see it. */
  | { type: 'planned'; key: string; climb: WorkoutClimbView; set: ClimbSet | null };

export type SessionClimbsRows = {
  rows: SessionClimbsRow[];
  /** One log per climb in the order listed: what a tap plays through. */
  orderedTicks: SessionDetailTick[];
};

/** The climbs that are on the page in more than one way. */
function climbsWithVariants(ticks: readonly SessionDetailTick[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const again = new Set<string>();
  for (const [{ climbUuid }] of logsByClimb(ticks).values()) {
    (seen.has(climbUuid) ? again : seen).add(climbUuid);
  }
  return again;
}

/**
 * The climbs of a session, each once. With a workout they stand under its blocks, in the order planned, then what its
 * climber did beside it, then the crew's. `assignWorkoutTicks` says which log belongs where, as it does on the web.
 */
export function sessionClimbRows(
  ticks: readonly SessionDetailTick[],
  workout: SessionWorkoutView | null,
  boardseshActive: boolean,
): SessionClimbsRows {
  const rows: SessionClimbsRow[] = [];
  const variants = climbsWithVariants(ticks);
  const addClimb = (entry: SessionClimbEntry, place: string, set: ClimbSet | null = null) =>
    rows.push({
      type: 'climb',
      key: `${place}:${entry.key}`,
      entry,
      set,
      isVariant: variants.has(entry.lead.tick.climbUuid),
    });
  const addHeading = (key: string, heading: SessionClimbsHeading) =>
    rows.push({ type: 'heading', key, heading, isFirst: rows.length === 0 });
  const addAll = (logs: readonly SessionDetailTick[], place: string) =>
    sessionClimbEntries(logs, boardseshActive).forEach((entry) => addClimb(entry, place));

  if (workout) {
    const { byClimb, offPlan, crew } = assignWorkoutTicks(ticks, workout);
    workout.stages.forEach((stage, stageIndex) => {
      addHeading(`block:${stage.id}`, { kind: 'block', stage });
      stage.climbs.forEach((climb, climbIndex) => {
        const place = `${stage.id}:${climb.queueItemUuid}`;
        const set = isFourByFourStage(stage) ? { number: climbIndex + 1, repsPerSet: stage.repsPerSet, climb } : null;
        const entry = climbEntryOf(byClimb[stageIndex]?.[climbIndex] ?? [], boardseshActive);
        if (entry) {
          addClimb(entry, place, set);
        } else {
          rows.push({ type: 'planned', key: place, climb, set });
        }
      });
    });
    if (offPlan.length > 0) {
      addHeading('offPlan', { kind: 'offPlan' });
      addAll(offPlan, 'offPlan');
    }
    if (crew.length > 0) {
      addHeading('crew', { kind: 'crew' });
      addAll(crew, 'crew');
    }
  } else {
    addAll(ticks, 'climb');
  }
  return { rows, orderedTicks: rows.flatMap((row) => (row.type === 'climb' ? row.entry.lead.tick : [])) };
}

/** FlashList reuses rows by type. */
export const sessionClimbsRowType = ({ type }: SessionClimbsRow) => type;
export const sessionClimbsRowKey = ({ key }: SessionClimbsRow) => key;
