import { mainBoardTypeOf, type ProfileSummary } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import { useLogbookImportCard } from '../../lib/logbook-import/use-logbook-import-card';
import type { ProfileScopeMode, ProfileScopeRequest } from '../../lib/profile-scope-store';
import { useProfileSummary } from '../../lib/profile-summary/use-profile-summary';
import {
  dismissYearRecapCard,
  everyBoardYearScope,
  scopeShowsYear,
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
  /** The account's "anything imported" answer from the summary; null while nothing has loaded. */
  hasImportedTicks: boolean | null;
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string;
};

export type YearRecapEntries = {
  /** December and January's card for the year that just ran; null outside them or once closed. */
  promo: YearRecapPromo | null;
  /** The board a thin year on screen offers the logbook import on, for the hero's link; null for none. */
  importBoard: string | null;
  /**
   * The year card offers the logbook import, or may be about to (its year is still loading, or
   * is thin): the Profile's own import card stands down, so only one invitation shows and its
   * `Import Hint` `shown` is not sent for a card nobody saw.
   */
  importCardStandsDown: boolean;
  onPlayYear: (year: number) => void;
  /** Opens the logbook import on the board the thin year offers. */
  onImport: () => void;
  onDismissPromo: (year: number) => void;
};

/**
 * The year recap's ways in on your own Profile: the card for the year that just ran (read on
 * every board, the scope menu's "This year" answer, so it shares that cache entry), and whether
 * a thin year can offer the logbook import. The import follows the Profile's import card
 * (`useLogbookImportCard`: flag, linked accounts, MoonBoard, imported ticks, route), but closes on
 * the year's own record, not the card's ✕. A full year asks for none of it.
 */
export function useYearRecapEntries({
  mode,
  userId,
  scope,
  summary,
  hasImportedTicks,
  today,
}: YearRecapEntriesInput): YearRecapEntries {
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
  // Only the first load holds the import card back: a year that fails or waits offline does not.
  const cardLoading = cardOpen && cardResult === null && card.query.isLoading;

  const heroThin = isSelf && summary?.yearRecap?.status === 'belowThreshold';
  const cardThin = cardResult?.status === 'belowThreshold';
  const boards = summary?.boards;
  const mainBoardType = useMemo(
    () => (boards ? mainBoardTypeOf(boards.map(({ boardType, ticks }) => ({ boardType, count: ticks }))) : null),
    [boards],
  );
  const { boardType: importBoard, open: onImport } = useLogbookImportCard({
    // Only a thin year offers the import, so a full one reads no accounts.
    viewerIsOwner: isSelf && (heroThin || cardThin),
    mainBoardType,
    hasImportedTicks,
    ownDismissal: true,
  });

  const onPlayYear = useCallback(
    (year: number) => router.push({ pathname: '/profile-recap', params: { year: String(year) } }),
    [router],
  );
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
    importCardStandsDown: cardLoading || cardThin,
    onPlayYear,
    onImport,
    onDismissPromo,
  };
}
