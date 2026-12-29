import type { TaskActions, TaskRecord, TaskState } from './types';

/**
 * How often a task on the system card says that it is still at work, also when nothing about it changed. Android ends
 * work on the phone itself after ten minutes without a word, so a minute leaves room for nine lost ones. It is also the
 * time after which a silent task counts as stalled (`CARD_STALL_MS`), so the card leaves it out of the mean soon after.
 */
export const CARD_HEARTBEAT_MS = 60_000;

/** Why the app is no longer kept running. iOS never says, so there everything is `system`. */
export type HaltReason = 'system' | 'heat' | 'network' | 'user';

/** What a task is once it stands still because the app is no longer kept running. */
export function haltedState(reason: HaltReason): TaskState {
  return reason === 'network' ? { is: 'waiting', reason: 'signal' } : { is: 'paused', by: reason };
}

/** Whether a task comes further without the climber: the only kind worth keeping the app running for. */
export function movesByItself(state: TaskState): boolean {
  switch (state.is) {
    case 'queued':
    case 'running':
      return true;
    case 'waiting':
      return state.reason === 'signal' || state.reason === 'server' || state.reason === 'ahead-in-line';
    default:
      return false;
  }
}

/**
 * The button on the system card. Pause where the task can go on from there. Otherwise Stop, but only where that loses
 * nothing: the card can't ask first. Null for a task that offers neither.
 */
export function cardActionOf(
  { canPause, canStop, confirmStop }: Pick<TaskRecord, 'canPause' | 'canStop' | 'confirmStop'>,
  actions: TaskActions,
): 'pause' | 'stop' | null {
  if (canPause && actions.pause) {
    return 'pause';
  }
  return canStop && !confirmStop && actions.stop ? 'stop' : null;
}
