import { useCallback, useEffect, useRef } from 'react';
import { hasNoLinkedBoardAccount } from '../../lib/integrations/board-link-eligibility';
import { useBoardAccountCredentials } from '../../lib/integrations/use-board-account-credentials';
import { useMoonBoardImportStatus } from '../../lib/moonboard-import/use-moonboard-import-status';
import {
  dismissProfileImportHint,
  shouldShowImportHint,
  useProfileImportHintDismissed,
} from '../../lib/profile-summary/import-hint';
import { trackImportHint } from '../../lib/profile-summary/profile-summary-analytics';
import type { ProfileScopeMode } from '../../lib/profile-scope-store';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';

export type ProfileImportHintInput = {
  mode: ProfileScopeMode;
  userId: string | undefined;
  /** The account's answer from the summary; null while nothing has loaded. */
  hasImportedTicks: boolean | null;
  /** The board the card names, when one stands out. */
  boardType: string | null;
};

/**
 * The import hint's inputs, wiring and events. Linked accounts are only asked
 * for once the summary says nothing was imported, so a climber who imported
 * costs no extra request. `shown` goes out once per mount.
 */
export function useProfileImportHint({ mode, userId, hasImportedTicks, boardType }: ProfileImportHintInput) {
  const router = useScopedRouter();
  const dismissed = useProfileImportHintDismissed(userId);
  const askForLinks = mode === 'self' && hasImportedTicks === false && !dismissed;
  const credentials = useBoardAccountCredentials(askForLinks);
  const moonBoardImportEnabled = useMoonBoardLogbookImportEnabled();
  const moonBoard = useMoonBoardImportStatus({ enabled: askForLinks && moonBoardImportEnabled });

  const noAuroraAccount = askForLinks ? hasNoLinkedBoardAccount(credentials.data) : undefined;
  // With MoonBoard import off there is no MoonBoard account to ask about.
  const moonBoardLinked = moonBoardImportEnabled ? moonBoard.data?.linked : false;
  const hasLinkedBoardAccount =
    noAuroraAccount === undefined || moonBoardLinked === undefined ? undefined : !noAuroraAccount || moonBoardLinked;
  const show = shouldShowImportHint({ mode, hasImportedTicks, hasLinkedBoardAccount, dismissed });

  const shownOnce = useRef(false);
  useEffect(() => {
    if (show && !shownOnce.current) {
      shownOnce.current = true;
      trackImportHint('shown');
    }
  }, [show]);

  const onImport = useCallback(() => {
    trackImportHint('opened');
    router.push('/settings/integrations');
  }, [router]);
  const onDismiss = useCallback(() => {
    if (userId) {
      dismissProfileImportHint(userId);
    }
    trackImportHint('dismissed');
  }, [userId]);

  return { importHint: show ? { boardType } : null, onImport, onDismiss };
}
