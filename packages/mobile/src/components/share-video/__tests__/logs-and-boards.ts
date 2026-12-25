import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';

export const FILMED = Date.UTC(2026, 11, 24, 17, 0, 0);
const HOUR = 60 * 60_000;
export const sent = (uuid: string, hoursAfter: number, changes: Partial<AscentFeedItem> = {}) =>
  ({
    uuid,
    climbUuid: `climb-${uuid}`,
    climbName: `The ${uuid}`,
    boardType: 'kilter',
    angle: 40,
    isMirror: false,
    status: 'send',
    climbedAt: new Date(FILMED + hoursAfter * HOUR).toISOString(),
    ...changes,
  }) as AscentFeedItem;
export const tried = (uuid: string, hoursAfter: number, changes: Partial<AscentFeedItem> = {}) =>
  sent(uuid, hoursAfter, { status: 'attempt', ...changes });

export const board = (name: string, changes: Partial<UserBoard> = {}) =>
  ({
    uuid: name,
    name,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 7,
    setIds: '1,20',
    angle: 40,
    ...changes,
  }) as UserBoard;
export const GARAGE = board('Garage');
export const CAVE = board('Cave', { boardType: 'tension', layoutId: 9, sizeId: 1, setIds: '8', angle: 25 });
