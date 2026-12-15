import type { LogbookOpenSource } from '@boardsesh/analytics';
import type { ProfilePeriod } from '@boardsesh/profile-stats';
import type { ProfileScopeRequest } from '../profile-scope-store';

// Every profile logbook link (the Logbook card's See all, a Month by month row, the Profile's Logbook bar
// button) is built here. They all open the pushed Logbook screen, `/users/[userId]/logbook` (#8682),
// for your own logbook and for anyone else's: the screen gates someone else's on their privacy, and
// fires `Logbook Opened` once per visit from the `source` it is handed. The scope it opens on travels
// as the screen's route params (`parseLogbookRouteScope`), as removable When and Board filters.

export const PROFILE_LOGBOOK_PATHNAME = '/users/[userId]/logbook';

export type ProfileLogbookLink = {
  /** Whose logbook. */
  userId: string;
  /** What the logbook opens on. Leave out for the logbook's own defaults (a deep link to the old tab). */
  scope?: ProfileScopeRequest | null;
  source: LogbookOpenSource;
};

export type ProfileLogbookHref = {
  pathname: typeof PROFILE_LOGBOOK_PATHNAME;
  params: Record<string, string>;
};

/**
 * The Logbook screen for a profile and scope. A null month or year is the rolling "This month" or "This
 * year", so a link from the current month reads that way on the logbook rather than as a date range.
 */
export function profileLogbookHref({ userId, scope, source }: ProfileLogbookLink): ProfileLogbookHref {
  const params: Record<string, string> = { userId, source };
  if (scope) {
    params.period = scope.period;
    if (scope.period === 'month' && scope.month !== null) {
      params.month = scope.month;
    }
    if (scope.period === 'year' && scope.year !== null) {
      params.year = String(scope.year);
    }
    if (scope.boardType !== null) {
      params.boardType = scope.boardType;
      if (scope.layoutId !== null) {
        params.layoutId = String(scope.layoutId);
      }
    }
  }
  return { pathname: PROFILE_LOGBOOK_PATHNAME, params };
}

/** What the Profile shows: the scope the server resolved, or the one asked for while it loads. */
export type ProfileScopeOnScreen = {
  period: ProfilePeriod;
  /** `YYYY-MM` for a month. */
  month: string | null;
  year: number | null;
  boardType: string | null;
};

/**
 * The scope a Profile's logbook link opens on: the one on screen, not the one asked for, so a month that
 * fell back to all time opens all time. The current month or year stays rolling (null), and the layout
 * the climber picked comes along only while the board on screen is still the one it belongs to.
 */
export function logbookScopeOnScreen(
  shown: ProfileScopeOnScreen,
  requested: ProfileScopeRequest,
  currentMonth: string,
): ProfileScopeRequest {
  const currentYear = Number(currentMonth.slice(0, 4));
  const month = shown.period === 'month' && shown.month !== null && shown.month !== currentMonth ? shown.month : null;
  const year = shown.period === 'year' && shown.year !== null && shown.year !== currentYear ? shown.year : null;
  const layoutId = shown.boardType !== null && requested.boardType === shown.boardType ? requested.layoutId : null;
  return { period: shown.period, month, year, boardType: shown.boardType, layoutId };
}
