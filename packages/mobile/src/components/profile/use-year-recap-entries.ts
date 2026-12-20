import { mainBoardTypeOf, type ProfileSummary } from '@boardsesh/profile-stats';
import { useMemo } from 'react';
import { useLogbookImportCard } from '../../lib/logbook-import/use-logbook-import-card';
import type { ProfileScopeMode, ProfileScopeRequest } from '../../lib/profile-scope-store';
import { useYearRecapCard } from '../../lib/profile-summary/use-year-recap-card';
import { yearRecapPromoOf, type YearRecapPromo } from '../../lib/profile-summary/year-recap-promo';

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
 * The year recap's ways in on your own Profile: the card for the year that just ran
 * (`useYearRecapCard`, the model Home's copy shares), and whether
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
  const isSelf = mode === 'self';
  // The card's model, shared with Home's copy. The hero already plays a year the scope shows, so
  // the card stands down for it.
  const card = useYearRecapCard({ userId, today, active: isSelf, shownScope: scope });
  const cardResult = card.result;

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
    entry: 'profile_card',
  });

  // The answer object is stable while its data is, so the card's rows only rebuild on a change.
  const promo = useMemo(() => yearRecapPromoOf(cardResult, importBoard), [cardResult, importBoard]);
  return {
    promo,
    importBoard: heroThin ? importBoard : null,
    // Only the first load holds the import card back: a year that fails or waits offline does not.
    importCardStandsDown: card.loading || cardThin,
    onPlayYear: card.play,
    onImport,
    onDismissPromo: card.dismiss,
  };
}
