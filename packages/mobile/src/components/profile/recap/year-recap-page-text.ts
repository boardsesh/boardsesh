import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import type { RecapPage, YearRecapMonthBar, YearRecapPage } from '@boardsesh/profile-stats';
import { getCachedDateTimeFormat } from '../../../lib/intl-formatter-cache';
import { monthStartUtc } from '../scope-label';
import {
  gradesPageText,
  recapNumber,
  recapPageSummary,
  sendsLead,
  topClimbPageText,
  weekdayDate,
  type RecapClimbText,
  type RecapFormat,
} from './recap-page-text';
import { yearTopBoardPageSummary } from './recap-top-board-page-text';

// Every word the year recap's pages show, built once per page so a page's VoiceOver summary
// reads the same text the page draws. "2026 so far" before December, plain "2026" from then;
// the rule is the shared builder's (`isYearRecapSoFar`), never worded here on its own.

/** A page of either story: the month's and the year's page kinds never overlap. */
export type StoryRecapPage = RecapPage | YearRecapPage;

type YearPageOf<Kind extends YearRecapPage['kind']> = Extract<YearRecapPage, { kind: Kind }>;
type MonthGradesPage = Extract<RecapPage, { kind: 'grades' }>;

/** "2026", or "2026 so far" while the year runs, before December. */
export function yearLabel(year: number, soFar: boolean, format: RecapFormat): string {
  const { t } = format;
  return soFar ? t('mobile.profileSummary.yearRecap.eyebrowSoFar', { year }) : String(year);
}

/** The player's name for VoiceOver: "Your 2026", "Your 2026 so far". */
export function yearRecapTitle(year: number, soFar: boolean, format: RecapFormat): string {
  const { t } = format;
  return soFar
    ? t('mobile.profileSummary.yearRecap.titleSoFar', { year })
    : t('mobile.profileSummary.yearRecap.title', { year });
}

/** "J", "F", "M": a month's narrow name, for a strip or a bar too small for more. */
function narrowMonth(month: string, language: string): string {
  return getCachedDateTimeFormat(language, { month: 'narrow', timeZone: 'UTC' }).format(monthStartUtc(month));
}

/**
 * Each month of the strip or the bars: its letter, and how VoiceOver would name it. One month is
 * `busiest`, the earliest on a tie: the month the months page names and the share card tints.
 */
export function yearMonthMarks(months: readonly YearRecapMonthBar[], format: RecapFormat) {
  const { t } = format;
  const most = months.reduce((max, entry) => (entry.upcoming ? max : Math.max(max, entry.sends)), 0);
  const busiestIndex = most > 0 ? months.findIndex((entry) => !entry.upcoming && entry.sends === most) : -1;
  return months.map((entry, index) => {
    const month = format.monthName(entry.month);
    return {
      key: entry.month,
      letter: narrowMonth(entry.month, format.language),
      sends: entry.sends,
      climbed: entry.climbingDays > 0,
      upcoming: entry.upcoming,
      busiest: index === busiestIndex,
      count: recapNumber(entry.sends, format),
      accessibilityLabel: entry.upcoming
        ? t('mobile.profileSummary.yearRecap.monthUpcomingA11y', { month })
        : t('mobile.profileSummary.months.barA11y', { month, sends: format.count('sends', entry.sends) }),
    };
  });
}

export function yearSendsPageText(page: YearPageOf<'yearSends'>, format: RecapFormat) {
  const { t } = format;
  const toCome = page.months.filter((entry) => entry.upcoming).length;
  return {
    eyebrow: yearLabel(page.year, page.soFar, format),
    ...sendsLead(page.sends, page.climbingDays, format),
    months: yearMonthMarks(page.months, format),
    toCome: toCome > 0 ? t('mobile.profileSummary.yearRecap.monthsToCome', { count: toCome }) : null,
  };
}

export function yearDaysPageText(page: YearPageOf<'yearDays'>, format: RecapFormat) {
  const { t } = format;
  return {
    headline: t('mobile.profileSummary.yearRecap.daysHeadline', {
      days: format.count('days', page.climbingDays),
      year: page.year,
    }),
    sessions: t('mobile.profileSummary.recap.sessions', { count: page.sessions }),
    weeks: t('mobile.profileSummary.yearRecap.weeks', {
      active: recapNumber(page.activeWeeks, format),
      total: recapNumber(page.totalWeeks, format),
    }),
  };
}

export function yearMonthsPageText(page: YearPageOf<'yearMonths'>, format: RecapFormat) {
  const { t } = format;
  const { busiestMonth, busiestDay } = page;
  return {
    eyebrow: t('mobile.profileSummary.months.title'),
    months: yearMonthMarks(page.months, format),
    notYet: t('mobile.profileSummary.recap.notYet'),
    busiestMonth: busiestMonth
      ? t('mobile.profileSummary.months.headline', {
          month: format.monthName(busiestMonth.month),
          sends: format.count('sends', busiestMonth.sends),
        })
      : null,
    busiestDay: busiestDay
      ? t('mobile.profileSummary.recap.busiestDay', {
          count: busiestDay.sends,
          date: weekdayDate(busiestDay.date, format.language),
        })
      : null,
  };
}

export function yearBoardsPageText(page: YearPageOf<'yearBoards'>, format: RecapFormat) {
  const { t } = format;
  return {
    eyebrow: t('mobile.profileSummary.yearRecap.boardsTitle'),
    boards: page.boards.map(({ boardType, sends }) => {
      const board = boardTypeLabel(boardType);
      return {
        key: boardType,
        board,
        sends,
        count: recapNumber(sends, format),
        accessibilityLabel: t('mobile.profileSummary.yearRecap.boardA11y', {
          board,
          sends: format.count('sends', sends),
        }),
      };
    }),
  };
}

/** The year's top climbs: each named as the month's top send is, without the month's eyebrow. */
export function yearTopClimbsPageText(
  page: YearPageOf<'yearTopClimbs'>,
  climbs: readonly RecapClimbText[],
  format: RecapFormat,
) {
  const { t } = format;
  return {
    eyebrow: t('mobile.profileSummary.yearRecap.topClimbsTitle', { year: page.year }),
    climbs: page.climbs.map((send, index) => {
      const { name, grade, meta } = topClimbPageText({ kind: 'topClimb', climb: send }, climbs[index] ?? send, format);
      return { key: `${send.climbUuid}-${send.angle}`, name, grade, meta };
    }),
  };
}

/** The year's grades read as the month's full recap does: where the sends sat, never progress. */
export function yearGradesAsMonthPage(page: YearPageOf<'yearGrades'>): MonthGradesPage {
  return { kind: 'grades', rows: page.rows, flashes: page.flashes, hardest: page.hardest };
}

export function yearSharePageText(page: YearPageOf<'yearShare'>, format: RecapFormat) {
  return {
    eyebrow: yearLabel(page.year, page.soFar, format),
    ...sendsLead(page.sends, page.climbingDays, format),
    sessions: recapNumber(page.sessions, format),
    flashes: recapNumber(page.flashes, format),
    hardest: format.grade(page.hardest),
  };
}

const sentences = (...parts: (string | null)[]) => parts.filter((part): part is string => !!part).join('. ');

/** One sentence per page for VoiceOver, for either story: the page's own words, in reading order. */
export function storyPageSummary(page: StoryRecapPage, climbs: readonly RecapClimbText[], format: RecapFormat): string {
  const { t } = format;
  switch (page.kind) {
    case 'yearSends': {
      const text = yearSendsPageText(page, format);
      return sentences(text.eyebrow, `${text.number} ${text.noun}, ${text.caption}`, text.toCome);
    }
    case 'yearDays': {
      const text = yearDaysPageText(page, format);
      return sentences(text.headline, text.sessions, text.weeks);
    }
    case 'yearMonths': {
      const text = yearMonthsPageText(page, format);
      return sentences(
        text.eyebrow,
        ...text.months.map((month) => month.accessibilityLabel),
        text.busiestMonth,
        text.busiestDay,
      );
    }
    case 'yearTopBoard':
      return yearTopBoardPageSummary(page, format);
    case 'yearBoards': {
      const text = yearBoardsPageText(page, format);
      return sentences(text.eyebrow, ...text.boards.map((board) => board.accessibilityLabel));
    }
    case 'yearTopClimbs': {
      const text = yearTopClimbsPageText(page, climbs, format);
      return sentences(text.eyebrow, ...text.climbs.map((climb) => sentences(climb.name, climb.grade, climb.meta)));
    }
    case 'yearGrades': {
      const text = gradesPageText(yearGradesAsMonthPage(page), format);
      return sentences(text.headline, text.flashes, text.hardest);
    }
    case 'yearShare': {
      const text = yearSharePageText(page, format);
      return sentences(
        text.eyebrow,
        `${text.number} ${text.noun}, ${text.caption}`,
        `${t('mobile.profileSummary.stats.sessions')} ${text.sessions}`,
        `${t('mobile.profileSummary.stats.flashes')} ${text.flashes}`,
        text.hardest ? `${t('mobile.profileSummary.stats.hardest')} ${text.hardest}` : null,
      );
    }
    default:
      return recapPageSummary(page, page.kind === 'topClimb' ? (climbs[0] ?? null) : null, format);
  }
}
