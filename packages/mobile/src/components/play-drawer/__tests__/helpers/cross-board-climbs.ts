import type { Climb } from '@boardsesh/shared-schema';
import type { ClimbQueueItem } from '@boardsesh/queue';

// The Original 12x12 the climber switched TO.
export const TWELVE_BY_TWELVE = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

export function climbOn(boardType: string, layoutId: number, angle: number, uuid: string): Climb {
  return {
    uuid,
    name: `Climb ${uuid}`,
    frames: 'p1145r15',
    difficulty: '7A',
    boardType,
    layoutId,
    angle,
  } as unknown as Climb;
}

export function queueItem(climb: Climb, uuid: string): ClimbQueueItem {
  return { uuid, climb } as unknown as ClimbQueueItem;
}

// A smaller wall on the SAME Kilter layout, so a climb set on the 12x12 needs
// an upsize rather than another board.
export const SMALL_TWELVE_LAYOUT = { boardName: 'kilter', layoutId: 1, sizeId: 14, setIds: '1,20', angle: 40 };

// A Kilter Homewall climb (layout 8) — the board the climber was browsing.
export const HOMEWALL_CLIMB = climbOn('kilter', 8, 30, 'HOMEWALL00000000000000000000AAAA');
// A climb that genuinely belongs to the selected 12x12.
export const TWELVE_CLIMB = climbOn('kilter', 1, 40, 'TWELVE0000000000000000000000BBBB');
