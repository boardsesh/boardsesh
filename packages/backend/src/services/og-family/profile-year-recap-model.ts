import type { OgFamilyCardContent } from '@boardsesh/board-render/og-family';
import {
  buildYearRecapPages,
  createLocalCalendar,
  yearOf,
  type ProfileGradeRef,
  type ProfileSummary,
} from '@boardsesh/profile-stats';
import type { ProfileFactsWindow } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import type { CardAvatar } from './load-avatar';
import { plural, recapCardColumn, RECAP_EARLIEST_MONTH, recapFactsWindowBetween } from './profile-recap-model';

// The yearly recap share card (`/og/profile-recap?year=`, epic #8682). The same
// card as the month's, for a year: who, the year, the sends and the days, and
// the twelve months as bars beside them. Nothing names a climb, and the grade is
// one small fact of three.

/** No board app this card could describe kept a logbook before this. */
export const RECAP_EARLIEST_YEAR = yearOf(RECAP_EARLIEST_MONTH);

/** One month's bar on the card. */
export type YearRecapCardMonth = { month: string; sends: number; upcoming: boolean };

/** What the year card draws: the closing page of the app's year recap, number for number. */
export type ProfileYearRecapCardData = {
  year: number;
  /** "2026 so far": the current year before December (`isYearRecapSoFar`). */
  soFar: boolean;
  sends: number;
  climbingDays: number;
  sessions: number;
  flashes: number;
  hardest: ProfileGradeRef | null;
  /** Twelve, January first. */
  months: YearRecapCardMonth[];
};

/** Whether a year can hold a recap: not before any logbook, not after the current year in `timeZone`. */
export function isRecapYearOpen(year: number, timeZone: string, now: number): boolean {
  const currentYear = yearOf(createLocalCalendar(timeZone).dateOf(now));
  return Number.isInteger(year) && year >= RECAP_EARLIEST_YEAR && year <= currentYear;
}

/** The `climbed_at` range that holds every tick which can land in `year` in any zone. */
export function recapYearFactsWindow(year: number): ProfileFactsWindow {
  const yearKey = String(year).padStart(4, '0');
  const nextKey = String(year + 1).padStart(4, '0');
  return recapFactsWindowBetween(`${yearKey}-01-01`, `${nextKey}-01-01`);
}

/**
 * The card's data, or null when the year has no recap on the chosen board
 * (under RECAP_MIN_SENDS sends, or none): the route answers its one 404. Read
 * off the closing page `buildYearRecapPages` builds for the app, so the card
 * and the story cannot disagree.
 */
export function yearRecapCardDataOf(summary: ProfileSummary, now: number): ProfileYearRecapCardData | null {
  const { scope, yearRecap } = summary;
  if (scope.period !== 'year' || yearRecap?.status !== 'ready') {
    return null;
  }
  const today = createLocalCalendar(scope.timeZone).dateOf(now);
  const closing = buildYearRecapPages(yearRecap, scope, today).at(-1);
  if (closing?.kind !== 'yearShare') {
    return null;
  }
  return {
    year: closing.year,
    soFar: closing.soFar,
    sends: closing.sends,
    climbingDays: closing.climbingDays,
    sessions: closing.sessions,
    flashes: closing.flashes,
    hardest: closing.hardest,
    months: closing.months.map(({ month, sends, upcoming }) => ({ month, sends, upcoming })),
  };
}

/** `2026`, or `2026 so far` while the year runs before December. English only, like every family card. */
export function recapYearLabel(data: Pick<ProfileYearRecapCardData, 'year' | 'soFar'>): string {
  return data.soFar ? `${data.year} so far` : String(data.year);
}

/** `312 sends` over `over 96 days`. A year recap has at least ten sends, so the plural never reads oddly. */
export function yearRecapHeroLines(data: Pick<ProfileYearRecapCardData, 'sends' | 'climbingDays'>): [string, string] {
  const days = data.climbingDays === 1 ? 'on 1 day' : `over ${plural(data.climbingDays, 'day', 'days')}`;
  return [plural(data.sends, 'send', 'sends'), days];
}

/** The text column; the month bars and the three numbers are the panel (`profile-year-recap-panel.ts`). */
export function buildProfileYearRecapCardContent(params: {
  displayName: string | null | undefined;
  avatar: CardAvatar | null;
  data: ProfileYearRecapCardData;
  fontFamily: string;
}): OgFamilyCardContent {
  const { data, ...rest } = params;
  return recapCardColumn({ ...rest, eyebrow: recapYearLabel(data), lines: yearRecapHeroLines(data) });
}
