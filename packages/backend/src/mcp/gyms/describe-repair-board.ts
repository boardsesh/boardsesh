import type * as tables from '@boardsesh/db/schema';
import { SYSTEM_USER_ID } from '@boardsesh/db/queries';
import { boardRepairStateHash } from '../../services/board-repair-state';

type Policy = typeof tables.resourcePrivacy.$inferSelect;

export function describeRepairBoard(
  board: typeof tables.userBoards.$inferSelect,
  policy: Policy | undefined,
  ownerDisplayName: string | null,
  history: { climbEvents: number; ticks: number; followers: number },
  unlinkedTargetUuid?: string,
) {
  const resolveAudience = () => {
    if (board.isUnlisted) {
      return 'unlisted' as const;
    }
    return board.isPublic ? ('public' as const) : ('only_me' as const);
  };
  return {
    boardUuid: board.uuid,
    name: board.name,
    slug: board.slug,
    boardType: board.boardType,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: board.setIds,
    angle: board.angle,
    isAngleAdjustable: board.isAngleAdjustable,
    ownership: board.ownerId === SYSTEM_USER_ID ? 'system' : 'user',
    ownerId: board.ownerId,
    ownerDisplayName,
    isPublic: board.isPublic,
    isUnlisted: board.isUnlisted,
    hideLocation: board.hideLocation,
    audience: policy?.audience ?? resolveAudience(),
    locationAudience: policy?.locationAudience ?? (board.hideLocation ? 'only_me' : 'public'),
    hasSerialNumber: Boolean(board.serialNumber),
    deletedAt: board.deletedAt?.toISOString() ?? null,
    mergedIntoBoardUuid: board.mergedIntoBoardUuid,
    stateHash: boardRepairStateHash(board, policy, unlinkedTargetUuid),
    ...history,
  };
}
