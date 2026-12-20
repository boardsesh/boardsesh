import {
  OG_FAMILY_MUTED,
  OG_FAMILY_WHITE,
  type OgFamilyCardContent,
  type OgFamilyRow,
} from '@boardsesh/board-render/og-family';
import { boardLayoutName } from '@boardsesh/board-config';
import {
  buildYearBoardRing,
  buildYearRecapPages,
  createLocalCalendar,
  yearOf,
  type ProfileGradeRef,
  type ProfileSummary,
  type YearRecapPage,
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

/** The top-board line under the days: smaller than their 36 pt, so it reads as a footnote to them. */
const TOP_BOARD_PT = 26;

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
  /**
   * The year's most climbed board and its share of the sends, read off the app's top-board page:
   * only for a year read on every board. Null otherwise, when the card names no board.
   */
  topBoard: YearRecapCardTopBoard | null;
};

/**
 * "Kilter Original" and 75: the board in its brand's own spelling, the share in whole percent.
 * Every Spraywall is "Spraywall", never the wall's own name; `spray` puts "a" before it.
 */
export type YearRecapCardTopBoard = { name: string; percent: number; spray: boolean };

function topBoardOf(pages: readonly YearRecapPage[]): YearRecapCardTopBoard | null {
  const page = pages.find((entry) => entry.kind === 'yearTopBoard');
  if (page?.kind !== 'yearTopBoard') {
    return null;
  }
  const [top] = buildYearBoardRing(page.board);
  const spray = page.board.boardType === 'spray';
  const name = spray ? 'Spraywall' : boardLayoutName(page.board.boardType, page.board.layoutId);
  return { name, percent: top.percent, spray };
}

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
  const pages = buildYearRecapPages(yearRecap, scope, today);
  const closing = pages.at(-1);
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
    topBoard: topBoardOf(pages),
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

/**
 * `75% on Kilter Original`, or `All on Kilter Original` for a year on one board (`on a Spraywall`
 * for a wall): where the sends were, as a plain fact about the climber. Null when the card names
 * no board.
 */
export function yearRecapTopBoardLine(topBoard: YearRecapCardTopBoard | null): { lead: string; name: string } | null {
  if (!topBoard) {
    return null;
  }
  const share = topBoard.percent >= 100 ? 'All' : `${topBoard.percent}%`;
  return { lead: `${share} on ${topBoard.spray ? 'a ' : ''}`, name: topBoard.name };
}

/** The text column; the month bars and the three numbers are the panel (`profile-year-recap-panel.ts`). */
export function buildProfileYearRecapCardContent(params: {
  displayName: string | null | undefined;
  avatar: CardAvatar | null;
  data: ProfileYearRecapCardData;
  fontFamily: string;
}): OgFamilyCardContent {
  const { data, ...rest } = params;
  const column = recapCardColumn({ ...rest, eyebrow: recapYearLabel(data), lines: yearRecapHeroLines(data) });
  const board = yearRecapTopBoardLine(data.topBoard);
  if (!board) {
    return column;
  }
  // Under the days, quieter than them: the share muted, the board's name in white. Two lines at
  // most, so a long name wraps whole rather than losing its end.
  const boardRow: OgFamilyRow = {
    runs: [
      { text: board.lead, color: OG_FAMILY_MUTED },
      { text: board.name, color: OG_FAMILY_WHITE },
    ],
    sizePt: TOP_BOARD_PT,
    weight: 600,
    maxLines: 2,
  };
  return { ...column, rows: [...column.rows, boardRow] };
}
