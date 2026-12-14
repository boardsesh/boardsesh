import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import { yearOf, type ProfileYearRecapResult } from '@boardsesh/profile-stats';
import { getSetting, setSetting, useSetting } from '../../settings';
import { isLogbookImportUnderWay } from '../logbook-import/logbook-import-state';
import type { ProfileScopeRequest } from '../profile-scope-store';

// The year recap card on your own Profile (#8682): from 1 December to 31 January, in the
// viewer's own calendar, the year that just ran gets a card of its own, whatever scope the
// Profile shows. December looks back on the current year, January on the one before. A year
// too thin for a story offers the logbook import instead. Closing either hides that year's card
// on this phone; next December brings the next one.

/** How many closed cards the record remembers: one a year per account. */
export const YEAR_RECAP_CARD_DISMISSED_LIMIT = 20;

/** The year the card looks back on at `today` (`YYYY-MM-DD`, local), or null outside December and January. */
export function yearRecapCardYear(today: string): number | null {
  const month = today.slice(5, 7);
  const year = yearOf(today);
  if (month === '12') {
    return year;
  }
  return month === '01' ? year - 1 : null;
}

/**
 * A year on every board, written the way the scope menu writes it: the current year as
 * `year: null`, the "This year" row, so the card, the menu and the player share one cached answer.
 */
export function everyBoardYearScope(year: number, currentYear: number): ProfileScopeRequest {
  return { period: 'year', month: null, year: year === currentYear ? null : year, boardType: null, layoutId: null };
}

/** Whether `scope` already shows `year`, on any board: the hero then plays it, and the card stands down. */
export function scopeShowsYear(scope: ProfileScopeRequest, year: number, currentYear: number): boolean {
  return scope.period === 'year' && (scope.year ?? currentYear) === year;
}

/**
 * The card for the year: its story from RECAP_MIN_SENDS sends, else the logbook import on the
 * climber's board when there is one to offer, else nothing.
 */
export type YearRecapPromo =
  | { kind: 'play'; year: number; sends: number; climbingDays: number }
  | { kind: 'import'; year: number; sends: number; boardType: string };

export function yearRecapPromoOf(
  result: ProfileYearRecapResult | null,
  importBoard: string | null,
): YearRecapPromo | null {
  if (!result) {
    return null;
  }
  if (result.status === 'ready') {
    return { kind: 'play', year: result.year, sends: result.sends, climbingDays: result.recap.totals.climbingDays };
  }
  return importBoard ? { kind: 'import', year: result.year, sends: result.sends, boardType: importBoard } : null;
}

/**
 * The board a thin year's import opens on: the logbook import card's board, unless an import is
 * already queued or copying, or the import list has not answered yet (nothing flashes).
 */
export function thinYearImportBoard(
  eligibleBoard: string | null,
  imports: readonly Pick<LogbookImportStatus, 'state'>[] | undefined,
): string | null {
  if (!eligibleBoard || imports === undefined || imports.some(isLogbookImportUnderWay)) {
    return null;
  }
  return eligibleBoard;
}

function dismissalKey(userId: string, year: number): string {
  return `${userId}:${year}`;
}

function storedDismissals(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** `dismissed` with this account's year added last, without duplicates, keeping the newest. */
export function withYearRecapCardDismissed(dismissed: readonly string[], userId: string, year: number): string[] {
  const key = dismissalKey(userId, year);
  return [...dismissed.filter((entry) => entry !== key), key].slice(-YEAR_RECAP_CARD_DISMISSED_LIMIT);
}

/** Record that this account closed this year's card. Kept through sign-out, like the import hint's record. */
export function dismissYearRecapCard(userId: string, year: number): void {
  const stored = storedDismissals(getSetting('profileYearRecapCardDismissed'));
  setSetting('profileYearRecapCardDismissed', withYearRecapCardDismissed(stored, userId, year));
}

/** Whether this account closed `year`'s card on this phone. True while either is unknown, so nothing flashes. */
export function useYearRecapCardDismissed(userId: string | undefined, year: number | null): boolean {
  const [dismissed] = useSetting('profileYearRecapCardDismissed');
  if (userId === undefined || year === null) {
    return true;
  }
  return storedDismissals(dismissed).includes(dismissalKey(userId, year));
}
