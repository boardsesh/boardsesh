import { logbookSyncBoardName } from '@boardsesh/board-config';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { TFunction } from 'i18next';
import type { ConfirmOptions } from '../../providers/dialog-provider';

/** The feed knows the board, but a climber may have logged the entry only in Boardsesh. */
export function logbookDeleteConfirmation(t: TFunction<'you'>, entries: readonly AscentFeedItem[]): ConfirmOptions {
  const count = entries.length;
  const boardName = logbookSyncBoardName(entries[0]?.boardType);
  if (count > 1) {
    return {
      title: t('mobile.logbook.deleteAllTitle', { count }),
      message: boardName
        ? t('mobile.logbook.deleteAllConfirmBoardApp', { boardName, count })
        : t('mobile.logbook.deleteAllConfirm', { count }),
      confirmLabel: t('mobile.logbook.deleteAll'),
      cancelLabel: t('mobile.cancel'),
      destructive: true,
    };
  }
  return {
    title: t('mobile.logbook.deleteTitle'),
    message: boardName ? t('common:ascents.deleteConfirmBoardApp', { boardName }) : t('mobile.logbook.deleteConfirm'),
    confirmLabel: t('mobile.logbook.delete'),
    cancelLabel: t('mobile.cancel'),
    destructive: true,
  };
}
