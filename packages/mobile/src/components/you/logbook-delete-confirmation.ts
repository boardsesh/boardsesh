import { logbookSyncBoardName } from '@boardsesh/board-config';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { TFunction } from 'i18next';
import type { ConfirmOptions } from '../../providers/dialog-provider';

/**
 * The feed knows the board, but a climber may have logged the entry only in Boardsesh. `videoCount` is how many
 * videos go too, and only `askToDeleteLogs` knows that: use that one.
 */
export function logbookDeleteConfirmation(
  t: TFunction<'you'>,
  entries: readonly AscentFeedItem[],
  videoCount: number,
): ConfirmOptions {
  const count = entries.length;
  const boardName = logbookSyncBoardName(entries[0]?.boardType);
  const climb = entries[0]?.climbName ?? '';
  const withVideos = (message: string, aboutVideos: string) => (videoCount > 0 ? `${message} ${aboutVideos}` : message);
  if (count > 1) {
    return {
      title: t('mobile.logbook.deleteAllTitle', { count }),
      message: withVideos(
        boardName
          ? t('mobile.logbook.deleteAllConfirmBoardApp', { boardName, count })
          : t('mobile.logbook.deleteAllConfirm', { count }),
        t('mobile.logbook.deleteAllVideos', { count: videoCount, climb }),
      ),
      confirmLabel: t('mobile.logbook.deleteAll'),
      cancelLabel: t('mobile.cancel'),
      destructive: true,
    };
  }
  return {
    title: t('mobile.logbook.deleteTitle'),
    message: withVideos(
      boardName ? t('common:ascents.deleteConfirmBoardApp', { boardName }) : t('mobile.logbook.deleteConfirm'),
      t('mobile.logbook.deleteVideos', { count: videoCount, climb }),
    ),
    confirmLabel: t('mobile.logbook.delete'),
    cancelLabel: t('mobile.cancel'),
    destructive: true,
  };
}
