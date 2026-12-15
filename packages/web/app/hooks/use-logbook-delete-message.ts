'use client';

import { logbookSyncBoardName } from '@boardsesh/board-config';
import { useTranslation } from 'react-i18next';

export function useLogbookDeleteMessage(boardType: string | null | undefined, fallback: string) {
  const { t } = useTranslation('common');
  const boardName = logbookSyncBoardName(boardType);
  return boardName ? t('ascents.deleteConfirmBoardApp', { boardName }) : fallback;
}
