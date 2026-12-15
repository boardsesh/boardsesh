import type { ProfileYearRecapResult } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import type { ProfileScopeRequest } from '../profile-scope-store';
import { useScopedRouter } from '../routing/scoped-navigation';
import { useProfileSummary } from './use-profile-summary';
import {
  dismissYearRecapCard,
  everyBoardYearScope,
  scopeShowsYear,
  useYearRecapCardDismissed,
  yearRecapCardYear,
} from './year-recap-promo';

export type YearRecapCardInput = {
  /** The signed-in climber; undefined while unknown, which keeps the card shut. */
  userId: string | undefined;
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string;
  /** False keeps the card shut and asks nothing: someone else's Profile, or Home's gates. */
  active: boolean;
  /** The scope the Profile shows: its hero already plays that year, so the card stands down for it. */
  shownScope?: ProfileScopeRequest;
  /**
   * Holds the read back while the card is open (Home before its first focus). A cached answer
   * still counts; without one the card reports `loading`, so nothing under it draws and then
   * makes way once the read lands.
   */
  holdRead?: boolean;
};

export type YearRecapCardModel = {
  /** The year's answer while the card is open; null when shut, closed, loading, failed or offline. */
  result: ProfileYearRecapResult | null;
  /** The card is open and its first read is in flight. */
  loading: boolean;
  /** Opens the year's story (`/profile-recap?year=`). */
  play: (year: number) => void;
  /** Closes the year's card for this account on this phone, on Home and the Profile alike. */
  dismiss: (year: number) => void;
};

/**
 * The year recap card, the one model behind its copy on the Profile and on Home (#8682): from
 * 1 December to 31 January the year that just ran (`yearRecapCardYear`), read on every board as
 * the scope menu's "This year" row asks it (`everyBoardYearScope`), so both copies and the player
 * share one cached `profileSummary` answer. Closing it on either surface writes the one record,
 * so it closes on both. Nothing is asked while shut, outside the window or once closed.
 */
export function useYearRecapCard({
  userId,
  today,
  active,
  shownScope,
  holdRead = false,
}: YearRecapCardInput): YearRecapCardModel {
  const router = useScopedRouter();
  const currentYear = Number(today.slice(0, 4));
  const cardYear = active ? yearRecapCardYear(today) : null;
  const dismissed = useYearRecapCardDismissed(userId, cardYear);
  const open = cardYear !== null && !dismissed && !(shownScope && scopeShowsYear(shownScope, cardYear, currentYear));
  const scope = useMemo(() => everyBoardYearScope(cardYear ?? currentYear, currentYear), [cardYear, currentYear]);
  const card = useProfileSummary({ userId, scope, mode: 'self', enabled: open && !holdRead });
  const result = open && card.isCurrent ? (card.summary?.yearRecap ?? null) : null;
  const loading = open && result === null && (holdRead || card.query.isLoading);

  const play = useCallback(
    (year: number) => router.push({ pathname: '/profile-recap', params: { year: String(year) } }),
    [router],
  );
  const dismiss = useCallback(
    (year: number) => {
      if (userId) {
        dismissYearRecapCard(userId, year);
      }
    },
    [userId],
  );
  return { result, loading, play, dismiss };
}
