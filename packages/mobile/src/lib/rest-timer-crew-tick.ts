// A crew tick belongs to one visit to a queue item. Its opaque acceptance ID
// survives clock edits, including a shortened stage's new claim window.
import type { CrewRestCadence } from './crew-rest-cadence';
import type { RestTimerState } from './rest-timer-store';

export type SpentCrewTick = { sessionId: string; serverMs: number; id?: string | null };

export function rememberSpentTick(state: RestTimerState, next: RestTimerState): RestTimerState {
  if (
    next.qualifyingTickAcceptedAtMs != null ||
    state.qualifyingTickAcceptedAtMs == null ||
    state.crew?.qualifyingTickAcceptedAtServerMs == null
  ) {
    return next;
  }
  return {
    ...next,
    invalidatedCrewAcceptance: {
      sessionId: state.crew.sessionId,
      serverMs: state.crew.qualifyingTickAcceptedAtServerMs,
      id: state.crew.tickAcceptanceId,
    },
  };
}

export function rejectsCrewTick(spent: SpentCrewTick | undefined, crew: CrewRestCadence): boolean {
  if (crew.rejectedOwnAcceptance) {
    return true;
  }
  if (spent?.sessionId !== crew.sessionId || crew.qualifyingTickAcceptedAtServerMs == null) {
    return false;
  }
  // A late shortening can move the effective timestamp forward. Conversely,
  // two genuine TICKs can land in the same server millisecond.
  if (spent.id != null && crew.tickAcceptanceId != null) {
    return spent.id === crew.tickAcceptanceId || crew.qualifyingTickAcceptedAtServerMs < spent.serverMs;
  }
  return crew.qualifyingTickAcceptedAtServerMs <= spent.serverMs;
}

export function nextSpentTick(
  spent: SpentCrewTick | undefined,
  crew: CrewRestCadence,
  rejected: boolean,
): SpentCrewTick | undefined {
  if (!rejected || crew.qualifyingTickAcceptedAtServerMs == null) {
    return spent;
  }
  if (spent?.sessionId === crew.sessionId && spent.serverMs > crew.qualifyingTickAcceptedAtServerMs) {
    return spent;
  }
  return { sessionId: crew.sessionId, id: crew.tickAcceptanceId, serverMs: crew.qualifyingTickAcceptedAtServerMs };
}

export function hasIncomingCrewTick(state: RestTimerState, queueItemUuid: string | undefined): boolean {
  return (
    queueItemUuid !== undefined &&
    state.crew?.config?.source === 'stage' &&
    state.crew.config.mode === 'afterTick' &&
    state.crew.config.advanceOn !== 'deadline' &&
    state.crew.tickAcceptanceId != null &&
    state.crew.lastTick?.queueItemUuid === queueItemUuid &&
    state.lastTick?.queueItemUuid === queueItemUuid &&
    state.qualifyingTickAcceptedAtMs != null &&
    state.anchorMs !== null &&
    state.isRunning
  );
}

/** Only a new, live TICK can let the same climb earn a second advance.
 * Snapshot restores and clock edits can replay a receipt after a FIRE. */
export function freshTickAfterAdvance(state: RestTimerState, crew: CrewRestCadence): boolean {
  return (
    state.advancedFromQueueItemUuid != null &&
    state.advancedFromQueueItemUuid === crew.lastTick?.queueItemUuid &&
    crew.qualifyingTickAcceptedAtMs != null &&
    crew.tickAcceptanceId != null &&
    crew.tickAcceptanceId !== state.advancedFromTickId &&
    crew.tickAcceptanceId !== state.crew?.tickAcceptanceId
  );
}
