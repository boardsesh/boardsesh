import type { ProfileSummary } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { hasNoLinkedBoardAccount } from '../../lib/integrations/board-link-eligibility';
import { logbookImportCardBoard } from '../../lib/integrations/logbook-import-card-eligibility';
import { useBoardAccountCredentials } from '../../lib/integrations/use-board-account-credentials';
import { boardLinkPromptHref } from '../../lib/logbook-import/logbook-import-entry';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { useLogbookImports } from '../../lib/logbook-import/use-logbook-imports';
import { useMoonBoardImportStatus } from '../../lib/moonboard-import/use-moonboard-import-status';
import type { ProfileScopeMode, ProfileScopeRequest } from '../../lib/profile-scope-store';
import { useProfileSummary } from '../../lib/profile-summary/use-profile-summary';
import {
  dismissYearRecapCard,
  everyBoardYearScope,
  scopeShowsYear,
  thinYearImportBoard,
  useYearRecapCardDismissed,
  yearRecapCardYear,
  yearRecapPromoOf,
  type YearRecapPromo,
} from '../../lib/profile-summary/year-recap-promo';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';

export type YearRecapEntriesInput = {
  mode: ProfileScopeMode;
  userId: string | undefined;
  /** The scope the Profile asked for. */
  scope: ProfileScopeRequest;
  /** The summary on screen, for its year recap and its main board. */
  summary: ProfileSummary | null;
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string;
};

export type YearRecapEntries = {
  /** December and January's card for the year that just ran; null outside them or once closed. */
  promo: YearRecapPromo | null;
  /** The board a thin year's logbook import opens on; null when there is nothing to offer. */
  importBoard: string | null;
  onPlayYear: (year: number) => void;
  onImport: (boardType: string) => void;
  onDismissPromo: (year: number) => void;
};

/**
 * The year recap's ways in on your own Profile: the card for the year that just ran (read on
 * every board, the scope menu's "This year" answer, so it shares that cache entry), and whether
 * a thin year can offer the logbook import. The import's inputs are only asked for while some
 * thin year would show it, so a climber with a full year costs no extra request.
 */
export function useYearRecapEntries({ mode, userId, scope, summary, today }: YearRecapEntriesInput): YearRecapEntries {
  const router = useScopedRouter();
  const isSelf = mode === 'self';
  const currentYear = Number(today.slice(0, 4));
  const cardYear = isSelf ? yearRecapCardYear(today) : null;
  const dismissed = useYearRecapCardDismissed(userId, cardYear);
  // The hero already plays a year the scope shows, so the card stands down for it.
  const cardOpen = cardYear !== null && !dismissed && !scopeShowsYear(scope, cardYear, currentYear);
  const cardScope = useMemo(() => everyBoardYearScope(cardYear ?? currentYear, currentYear), [cardYear, currentYear]);
  const card = useProfileSummary({ userId, scope: cardScope, mode: 'self', enabled: cardOpen });
  const cardResult = cardOpen && card.isCurrent ? (card.summary?.yearRecap ?? null) : null;

  const flagOn = useLogbookImportOnboardingEnabled();
  const heroThin = isSelf && summary?.yearRecap?.status === 'belowThreshold';
  const askImport = flagOn && isSelf && (heroThin || cardResult?.status === 'belowThreshold');
  const { data: credentials } = useBoardAccountCredentials(askImport);
  const unlinked = askImport && hasNoLinkedBoardAccount(credentials) === true;
  const { data: moonBoard } = useMoonBoardImportStatus({ enabled: unlinked });
  const { data: imports } = useLogbookImports({ enabled: unlinked });
  const { data: activeBoard } = useActiveBoard();
  const eligibleBoard = askImport
    ? logbookImportCardBoard({
        flagOn,
        viewerIsOwner: isSelf,
        // The year card keeps its own closed record, per year.
        dismissed: false,
        credentials,
        moonBoard,
        mainBoardType: summary?.boards[0]?.boardType ?? activeBoard?.boardType,
      })
    : null;
  const importBoard = thinYearImportBoard(eligibleBoard, imports);

  const onPlayYear = useCallback(
    (year: number) => router.push({ pathname: '/profile-recap', params: { year: String(year) } }),
    [router],
  );
  const onImport = useCallback((boardType: string) => router.push(boardLinkPromptHref(true, boardType)), [router]);
  const onDismissPromo = useCallback(
    (year: number) => {
      if (userId) {
        dismissYearRecapCard(userId, year);
      }
    },
    [userId],
  );

  // The answer object is stable while its data is, so the card's rows only rebuild on a change.
  const promo = useMemo(() => yearRecapPromoOf(cardResult, importBoard), [cardResult, importBoard]);
  return {
    promo,
    importBoard: heroThin ? importBoard : null,
    onPlayYear,
    onImport,
    onDismissPromo,
  };
}
