// The "Sent on {Brand} before Boardsesh?" card's inputs, ✕ and tap, shared by
// Progress (`LogbookImportCard`) and the one-scroll Profile
// (`useProfileImportHint`). Every rule for when it shows is
// `logbookImportCardBoard`; the ✕ is one record on the phone
// (`dismissLogbookImportCard`), so closing the card on one surface closes it on
// the other.

import type { LogbookImportEntry } from '@boardsesh/analytics';
import { LOGBOOK_IMPORT_CARD_DISMISSED_KEY } from '@boardsesh/key-value-storage';
import { useCallback, useEffect, useState } from 'react';
import { reportError } from '../error-reporting';
import { useActiveBoard } from '../graphql/use-active-board';
import { hasNoLinkedBoardAccount } from '../integrations/board-link-eligibility';
import { logbookImportCardBoard, logbookImportCardMayShow } from '../integrations/logbook-import-card-eligibility';
import { useBoardAccountCredentials } from '../integrations/use-board-account-credentials';
import { useMoonBoardImportStatus } from '../moonboard-import/use-moonboard-import-status';
import { dismissLogbookImportCard, hasSeenTip } from '../onboarding/onboarding-storage';
import { scopedRouter as router } from '../routing/scoped-navigation';
import { useLogbookImportOnboardingEnabled } from './logbook-import-flag';

// A ✕ reaches every mounted card at once: a Progress page pushed over the
// Profile tab hides its card along with the Profile's. The count lets a stored
// read that was in flight during a ✕ lose to it.
const dismissListeners = new Set<() => void>();
let dismissals = 0;

export type LogbookImportCardOptions = {
  /** Only the profile's owner can bring their own logbook over. */
  viewerIsOwner: boolean;
  /** The board the climber has the most climbs on; `null` falls back to the active board. */
  mainBoardType: string | null | undefined;
  /** The account's "anything imported" answer where the surface has one; see `LogbookImportCardInput`. */
  hasImportedTicks?: boolean | null;
  /**
   * The surface closes on its own record, so the card's ✕ is neither read nor
   * honoured: the year recap's thin-year entry, which closes once a year.
   */
  ownDismissal?: boolean;
  /** The door the tap opens the import list through, for `Logbook Import Opened`. */
  entry: LogbookImportEntry;
};

type ActiveBoard = NonNullable<ReturnType<typeof useActiveBoard>['data']>;

export type LogbookImportCardState = {
  /** The board type the card offers, or `null` to show nothing. */
  boardType: string | null;
  /** The climber's active board when it is the one offered, for its art; else `null`. */
  board: ActiveBoard | null;
  /** Opens the import on the offered board. */
  open: () => void;
  /** Hides the card on every surface for good, on this phone and account. */
  dismiss: () => void;
};

/**
 * Flag off, someone else's profile or an imported tick: nothing is asked of the
 * server or the phone. Otherwise the stored ✕, the linked accounts and, once
 * none is linked, MoonBoard's status.
 */
export function useLogbookImportCard({
  viewerIsOwner,
  mainBoardType,
  hasImportedTicks,
  ownDismissal = false,
  entry,
}: LogbookImportCardOptions): LogbookImportCardState {
  const flagOn = useLogbookImportOnboardingEnabled();
  const eligible = logbookImportCardMayShow({ flagOn, viewerIsOwner, hasImportedTicks });
  const [storedDismissed, setDismissed] = useState<boolean | undefined>(undefined);
  const dismissed = ownDismissal ? false : storedDismissed;
  const { data: credentials } = useBoardAccountCredentials(eligible);
  // MoonBoard's /status is only worth asking once nothing else hides the card.
  const { data: moonBoard } = useMoonBoardImportStatus({
    enabled: eligible && dismissed === false && hasNoLinkedBoardAccount(credentials) === true,
  });
  const { data: activeBoard } = useActiveBoard();

  useEffect(() => {
    const hide = () => setDismissed(true);
    dismissListeners.add(hide);
    return () => {
      dismissListeners.delete(hide);
    };
  }, []);

  useEffect(() => {
    if (!eligible || ownDismissal) {
      return;
    }
    let cancelled = false;
    const before = dismissals;
    void hasSeenTip(LOGBOOK_IMPORT_CARD_DISMISSED_KEY).then((seen) => {
      if (!cancelled) {
        setDismissed(seen || dismissals !== before);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [eligible, ownDismissal]);

  const dismiss = useCallback(() => {
    dismissals += 1;
    for (const hide of dismissListeners) {
      hide();
    }
    dismissLogbookImportCard().catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn('[logbook-import-card] Failed to persist dismissal', error);
      reportError(error);
    });
  }, []);

  const boardType = logbookImportCardBoard({
    flagOn,
    viewerIsOwner,
    hasImportedTicks,
    dismissed,
    credentials,
    moonBoard,
    mainBoardType: mainBoardType ?? activeBoard?.boardType,
  });

  const open = useCallback(() => {
    if (boardType) {
      router.push({ pathname: '/import-logbook', params: { board: boardType, entry } });
    }
  }, [boardType, entry]);

  const board = boardType && activeBoard?.boardType === boardType ? activeBoard : null;
  return { boardType, board, open, dismiss };
}
