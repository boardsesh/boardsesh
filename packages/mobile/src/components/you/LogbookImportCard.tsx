// Connected "Sent on {Brand} before Boardsesh?" card on Progress. When it shows,
// the ✕ and the tap live in `useLogbookImportCard`, which the one-scroll
// Profile shares; this file only names the board, draws the card and sends the
// Progress card's `Logbook Import Card Action` events.

import { mainBoardTypeOf, type RawLayoutPercentage } from '@boardsesh/profile-stats';
import { memo, useCallback } from 'react';
import {
  trackLogbookImportCardHidden,
  trackLogbookImportCardTapped,
} from '../../lib/logbook-import/logbook-import-analytics';
import { useLogbookImportCardShownTracking } from '../../lib/logbook-import/use-logbook-import-analytics';
import { useLogbookImportCard } from '../../lib/logbook-import/use-logbook-import-card';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { LogbookImportCardView } from './LogbookImportCardView';

type LogbookImportCardProps = {
  viewerIsOwner: boolean;
  /** Lifetime climbs per layout; the board with the most names the card. */
  layouts: readonly RawLayoutPercentage[];
};

function LogbookImportCardComponent({ viewerIsOwner, layouts }: LogbookImportCardProps) {
  const { boardType, board, open, dismiss } = useLogbookImportCard({
    viewerIsOwner,
    mainBoardType: mainBoardTypeOf(layouts),
    entry: 'progress_card',
  });
  useLogbookImportCardShownTracking('progress', boardType);

  const onOpen = useCallback(() => {
    if (boardType) {
      trackLogbookImportCardTapped('progress', boardType);
    }
    open();
  }, [boardType, open]);

  const onDismiss = useCallback(() => {
    if (boardType) {
      trackLogbookImportCardHidden('progress', boardType);
    }
    dismiss();
  }, [boardType, dismiss]);

  if (!boardType) {
    return null;
  }
  return (
    <LogbookImportCardView
      boardType={boardType}
      thumbnail={board ? <BoardThumbnail board={board} size="regular" /> : undefined}
      onOpen={onOpen}
      onDismiss={onDismiss}
    />
  );
}

export const LogbookImportCard = memo(LogbookImportCardComponent);
