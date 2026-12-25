import { invalidateGymAndWallDirectories } from '../../../lib/directory-revalidation';
import { removeAccountPicture } from '../../../services/account-picture-removal';
import { publishBoardQueuePreviewTombstoneForBoard } from '../../../services/board-queue-preview-tombstone';
import { logger } from '../../../utils/logger';
import { purgeDeletedSprayWallPhotos } from '../board/spray-wall-moderation';

type DeletedAccount = {
  userId: string;
  previewBoardIds: number[];
  deletedWallIds: number[];
  /** False when the job that deletes the profile picture could not be queued with the deletion. */
  pictureRemovalQueued: boolean;
};

/**
 * What follows once the deletion of an account has committed. The account is
 * gone by then, so nothing here may throw: a failure is logged and the climber
 * is still told that the account was deleted.
 */
export async function finishAccountDeletion({
  userId,
  previewBoardIds,
  deletedWallIds,
  pictureRemovalQueued,
}: DeletedAccount): Promise<void> {
  invalidateGymAndWallDirectories();
  for (const boardId of previewBoardIds) {
    try {
      await publishBoardQueuePreviewTombstoneForBoard(boardId);
    } catch (error) {
      logger.error('[deleteAccount] board queue preview tombstone failed after account deletion', {
        boardId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // Only committed tombstones may erase bytes. Failed erasure remains durable
  // work in photos_purged_at and the scheduler retries it without retention.
  if (deletedWallIds.length > 0) {
    try {
      await purgeDeletedSprayWallPhotos({ wallIds: deletedWallIds });
    } catch (error) {
      logger.warn('Account deleted; spray photo purge remains pending', { wallIds: deletedWallIds, error });
    }
  }
  // Normally a queued job deletes the picture, with retries. Without one, this
  // single try is all there is, so a failure is an error for an operator.
  if (!pictureRemovalQueued) {
    try {
      await removeAccountPicture(userId);
    } catch (error) {
      logger.error('Account deleted; its profile picture was not removed and nothing will retry', { userId, error });
    }
  }
}
