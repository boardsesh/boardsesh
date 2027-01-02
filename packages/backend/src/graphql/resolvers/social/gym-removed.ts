import type { DbTransaction } from '../../../db/after-commit';
import { recordBoardModerationEvent, recordOwnerGymLinkChange } from './board-moderation-events';
import { onGymDeleted } from './directory-reports/lifecycle';
import { deleteGuestWifi } from './gym-guest-wifi/delete';

/**
 * What a gym's removal takes with it, in `deleteGym`'s transaction and under its lock, once the
 * gym is soft-deleted and its boards are off it.
 *
 * Each live board's removal is recorded like any other: the creator's own
 * board as theirs, anyone else's as the global admin's (only a global
 * admin reaches here with one), which tells its creator. Either closes
 * the board's reports filed at this gym.
 *
 * The gym's row stays, so its guest Wi-Fi password has to be deleted here.
 */
export async function onGymRemoved(
  tx: DbTransaction,
  {
    gymId,
    actorUserId,
    asGlobalAdmin,
    linkedBoards,
  }: {
    gymId: number;
    actorUserId: string;
    asGlobalAdmin: boolean;
    linkedBoards: readonly { id: number; ownerId: string }[];
  },
): Promise<void> {
  for (const board of linkedBoards) {
    if (board.ownerId === actorUserId) {
      await recordOwnerGymLinkChange(tx, {
        boardId: board.id,
        actorUserId,
        fromGymId: gymId,
        toGymId: null,
        mutation: 'deleteGym',
      });
    } else {
      await recordBoardModerationEvent(tx, {
        boardId: board.id,
        gymId,
        actorUserId,
        actorRole: 'global_admin',
        action: 'removed_from_gym',
        details: { mutation: 'deleteGym' },
      });
    }
  }
  await deleteGuestWifi(tx, gymId);
  await onGymDeleted(tx, { gymId, actorUserId, role: asGlobalAdmin ? 'admin' : 'creator' });
}
