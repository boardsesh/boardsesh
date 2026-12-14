// Connected "Sent on {Brand} before Boardsesh?" card. Every rule for when it
// shows lives in `logbookImportCardBoard`; this file only gathers the inputs,
// persists the ✕ and opens the import.

import { mainBoardTypeOf, type RawLayoutPercentage } from '@boardsesh/profile-stats';
import { LOGBOOK_IMPORT_CARD_DISMISSED_KEY } from '@boardsesh/key-value-storage';
import { memo, useCallback, useEffect, useState } from 'react';
import { reportError } from '../../lib/error-reporting';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { hasNoLinkedBoardAccount } from '../../lib/integrations/board-link-eligibility';
import { logbookImportCardBoard } from '../../lib/integrations/logbook-import-card-eligibility';
import { useBoardAccountCredentials } from '../../lib/integrations/use-board-account-credentials';
import { useMoonBoardImportStatus } from '../../lib/moonboard-import/use-moonboard-import-status';
import { dismissLogbookImportCard, hasSeenTip } from '../../lib/onboarding/onboarding-storage';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { LogbookImportCardView } from './LogbookImportCardView';

type LogbookImportCardProps = {
  viewerIsOwner: boolean;
  /** Lifetime climbs per layout; the board with the most names the card. */
  layouts: readonly RawLayoutPercentage[];
};

function LogbookImportCardComponent({ viewerIsOwner, layouts }: LogbookImportCardProps) {
  const flagOn = useFeatureFlag('logbook-import-onboarding') === true;
  // Public profiles and flag-off phones ask the server nothing.
  const eligible = flagOn && viewerIsOwner;
  const [dismissed, setDismissed] = useState<boolean | undefined>(undefined);
  const { data: credentials } = useBoardAccountCredentials(eligible);
  // MoonBoard's /status is only worth asking once nothing else hides the card.
  const { data: moonBoard } = useMoonBoardImportStatus({
    enabled: eligible && dismissed === false && hasNoLinkedBoardAccount(credentials) === true,
  });
  const { data: activeBoard } = useActiveBoard();

  useEffect(() => {
    if (!eligible) {
      return;
    }
    let cancelled = false;
    void hasSeenTip(LOGBOOK_IMPORT_CARD_DISMISSED_KEY).then((seen) => {
      if (!cancelled) {
        setDismissed(seen);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [eligible]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    dismissLogbookImportCard().catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn('[logbook-import-card] Failed to persist dismissal', error);
      reportError(error);
    });
  }, []);

  const boardType = logbookImportCardBoard({
    flagOn,
    viewerIsOwner,
    dismissed,
    credentials,
    moonBoard,
    mainBoardType: mainBoardTypeOf(layouts) ?? activeBoard?.boardType,
  });

  const open = useCallback(() => {
    if (boardType) {
      router.push(`/import-logbook?board=${encodeURIComponent(boardType)}`);
    }
  }, [boardType]);

  if (!boardType) {
    return null;
  }
  return (
    <LogbookImportCardView
      boardType={boardType}
      thumbnail={
        activeBoard?.boardType === boardType ? <BoardThumbnail board={activeBoard} size="regular" /> : undefined
      }
      onOpen={open}
      onDismiss={dismiss}
    />
  );
}

export const LogbookImportCard = memo(LogbookImportCardComponent);
