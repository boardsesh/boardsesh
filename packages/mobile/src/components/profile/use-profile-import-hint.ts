import { mainBoardTypeOf, type ProfileBoardCount } from '@boardsesh/profile-stats';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLogbookImportCard } from '../../lib/logbook-import/use-logbook-import-card';
import type { ProfileScopeMode } from '../../lib/profile-scope-store';
import { trackImportHint } from '../../lib/profile-summary/profile-summary-analytics';
import type { ProfileImportHint } from './ProfileSummaryContent';

export type ProfileImportHintInput = {
  mode: ProfileScopeMode;
  /** The account's answer from the summary; null while nothing has loaded. */
  hasImportedTicks: boolean | null;
  /** The scope's boards; the one with the most ticks names the card. */
  boards: readonly ProfileBoardCount[];
  /** Another card offers the import (the thin year's): this one is not shown, and reports nothing. */
  standsDown?: boolean;
};

/**
 * Progress's "Sent on {Brand} before Boardsesh?" card on the Profile: the same
 * rule, ✕ and import route (`useLogbookImportCard`), plus the summary's
 * account-wide imported-tick answer, so a climber who imported costs no
 * linked-account read. `Import Hint` `shown` goes out once per mount, and only
 * for a card that is on screen: while the thin year's card offers the import
 * this one stands down and sends nothing.
 */
export function useProfileImportHint({ mode, hasImportedTicks, boards, standsDown = false }: ProfileImportHintInput) {
  const mainBoardType = useMemo(
    () => mainBoardTypeOf(boards.map(({ boardType, ticks }) => ({ boardType, count: ticks }))),
    [boards],
  );
  const {
    boardType: offeredBoardType,
    board,
    open,
    dismiss,
  } = useLogbookImportCard({
    viewerIsOwner: mode === 'self',
    mainBoardType,
    hasImportedTicks,
    entry: 'profile_card',
  });

  const boardType = standsDown ? null : offeredBoardType;

  const shownOnce = useRef(false);
  useEffect(() => {
    if (boardType && !shownOnce.current) {
      shownOnce.current = true;
      trackImportHint('shown');
    }
  }, [boardType]);

  const onImport = useCallback(() => {
    trackImportHint('opened');
    open();
  }, [open]);
  const onDismiss = useCallback(() => {
    dismiss();
    trackImportHint('dismissed');
  }, [dismiss]);

  const importHint = useMemo<ProfileImportHint | null>(
    () => (boardType ? { boardType, board } : null),
    [boardType, board],
  );
  return { importHint, onImport, onDismiss };
}
