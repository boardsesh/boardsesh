// The Logbook screen's route params: where it was opened from (for `Logbook
// Opened`) and the scope it opens on. The Profile screen passes its period and
// board, so the Logbook starts on the same months and board, shown as ordinary
// removable When and Board filters. A deep link can carry anything, so every
// value is checked here: an unknown one is dropped, never thrown.
//
// Months and years become the Custom date window, as local `YYYY-MM-DD` days
// (`localIsoDate`), the same calendar `resolveLogbookDateRange` reads them on.

import { LOGBOOK_OPEN_SOURCES, type LogbookOpenSource } from '@boardsesh/analytics';
import { localIsoDate, type LogbookFilterState } from '@boardsesh/logbook';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';

/** What `useLocalSearchParams` hands over: any key may be missing or repeated. */
export type LogbookRouteParams = Partial<
  Record<'period' | 'month' | 'year' | 'boardType' | 'layoutId' | 'source', string | string[]>
>;

export type LogbookRouteScope = {
  /** The filter fields the scope sets over the defaults; null when no param names one. */
  preset: Partial<LogbookFilterState> | null;
  source: LogbookOpenSource;
};

type DatePreset = Pick<LogbookFilterState, 'dateWindow'> & Partial<Pick<LogbookFilterState, 'fromDate' | 'toDate'>>;

// Logbooks imported from Aurora reach back years; nothing is older than this.
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const YEAR_PATTERN = /^\d{4}$/;
const LAYOUT_ID_PATTERN = /^[1-9]\d{0,8}$/;

/** A repeated param (`?month=a&month=b`) is ambiguous, so it counts as absent. */
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function isYearInRange(year: number): boolean {
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

/** `2026-12` → the 1st to the 31st of December 2026, as a Custom window. */
function monthRange(value: string | undefined): DatePreset | null {
  const match = value ? MONTH_PATTERN.exec(value) : null;
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (!isYearInRange(year) || monthIndex < 0 || monthIndex > 11) {
    return null;
  }
  return {
    dateWindow: 'custom',
    fromDate: localIsoDate(new Date(year, monthIndex, 1)),
    // Day 0 of the next month is this month's last day, leap years included.
    toDate: localIsoDate(new Date(year, monthIndex + 1, 0)),
  };
}

/** `2026` → 1 January to 31 December 2026, as a Custom window. */
function yearRange(value: string | undefined): DatePreset | null {
  if (!value || !YEAR_PATTERN.test(value) || !isYearInRange(Number(value))) {
    return null;
  }
  return { dateWindow: 'custom', fromDate: `${value}-01-01`, toDate: `${value}-12-31` };
}

/**
 * The date part of the scope. `period` decides; a month or year it does not
 * name is ignored. Without a month, `period=month` is the rolling "This month"
 * (`period=year`, "This year"), the window that resolves to today. With no
 * valid period, a month or a year on its own still names a scope.
 */
function datePreset(period: string | undefined, month: string | undefined, year: string | undefined) {
  switch (period) {
    case 'allTime':
      return { dateWindow: 'any' } satisfies DatePreset;
    case 'month':
      return monthRange(month) ?? ({ dateWindow: 'month' } satisfies DatePreset);
    case 'year':
      return yearRange(year) ?? ({ dateWindow: 'year' } satisfies DatePreset);
    default:
      return monthRange(month) ?? yearRange(year);
  }
}

/** The board part: a known board, optionally narrowed to one layout of it. */
function boardPreset(boardType: string | undefined, layoutId: string | undefined) {
  if (!boardType || !SUPPORTED_BOARDS.some((board) => board === boardType)) {
    return null;
  }
  const layoutIds = layoutId && LAYOUT_ID_PATTERN.test(layoutId) ? [Number(layoutId)] : [];
  return { boardType, layoutIds } satisfies Pick<LogbookFilterState, 'boardType' | 'layoutIds'>;
}

function openSource(value: string | undefined): LogbookOpenSource {
  return LOGBOOK_OPEN_SOURCES.find((source) => source === value) ?? 'other';
}

/** Reads the route params once; see the file header for the rules. */
export function parseLogbookRouteScope(params: LogbookRouteParams): LogbookRouteScope {
  const date = datePreset(single(params.period), single(params.month), single(params.year));
  const board = boardPreset(single(params.boardType), single(params.layoutId));
  const preset = date || board ? { ...date, ...board } : null;
  return { preset, source: openSource(single(params.source)) };
}
