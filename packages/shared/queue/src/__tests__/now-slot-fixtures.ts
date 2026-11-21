import { queueReducer } from '../reducer';
import type { ClimbQueueItem, QueueAction, QueueState } from '../types';

export function item(uuid: string, climbUuid = `climb-${uuid}`, angle = 40): ClimbQueueItem {
  return {
    uuid,
    climb: {
      uuid: climbUuid,
      name: `Climb ${climbUuid}`,
      frames: 'p1r12',
      angle,
      setter_username: 'setter',
      difficulty: '6a',
      quality_average: '3',
      stars: 3,
      difficulty_error: '0',
      ascensionist_count: 1,
      mirrored: false,
      benchmark_difficulty: null,
    },
    addedBy: null,
    suggested: false,
  };
}

export const A = item('a');
export const B = item('b');
export const C = item('c');
export const D = item('d');
export const E = item('e');

export function uuids(state: { queue: readonly ClimbQueueItem[] }): string[] {
  return state.queue.map(({ uuid }) => uuid);
}

export function openLocally(
  state: QueueState,
  opened: ClimbQueueItem | null,
  extra: Partial<Extract<QueueAction, { type: 'DELTA_UPDATE_CURRENT_CLIMB' }>['payload']> = {},
): QueueState {
  return queueReducer(state, {
    type: 'DELTA_UPDATE_CURRENT_CLIMB',
    payload: { item: opened, shouldAddToQueue: true, ...extra },
  });
}
