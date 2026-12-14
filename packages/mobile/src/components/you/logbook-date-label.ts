// The Logbook's When label, shared by its capsule and its token. A rolling
// window reads as its name ("This month"); a Custom window reads as the period
// it covers: one whole calendar month is "December 2026", one whole calendar
// year is "2026", anything else is the range ("Jun 3 – Jun 30"). Pure, and
// every date is formatted by Intl in the climber's locale, never hand-built.

import type { TFunction } from 'i18next';
import {
  isLogbookDateFilterActive,
  parseLocalIsoDate,
  type LogbookDateWindow,
  type LogbookFilterState,
} from '@boardsesh/logbook';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

type YouT = TFunction<'you'>;

const SHORT_DATE: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
const MONTH_AND_YEAR: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' };
const YEAR_ONLY: Intl.DateTimeFormatOptions = { year: 'numeric' };

export function logbookDateWindowLabel(window: LogbookDateWindow, t: YouT): string {
  switch (window) {
    case 'any':
      return t('mobile.logbook.dateWindow.any');
    case 'last7':
      return t('mobile.logbook.dateWindow.last7');
    case 'month':
      return t('mobile.logbook.dateWindow.month');
    case 'last3months':
      return t('mobile.logbook.dateWindow.last3months');
    case 'year':
      return t('mobile.logbook.dateWindow.year');
    case 'custom':
      return t('mobile.logbook.dateWindow.custom');
  }
}

function formatShortDate(iso: string, locale: string | undefined): string | null {
  const date = parseLocalIsoDate(iso);
  return date ? getCachedDateTimeFormat(locale, SHORT_DATE).format(date) : null;
}

/**
 * "December 2026" when the range is exactly one calendar month, "2026" when it
 * is exactly one calendar year, else null. Compared as local calendar days, so
 * the answer is the same in every time zone.
 */
function wholePeriodLabel(fromIso: string, toIso: string, locale: string | undefined): string | null {
  const from = parseLocalIsoDate(fromIso);
  const to = parseLocalIsoDate(toIso);
  // The day after the last one: the 1st of the next month (or year) when the
  // range ends on a month's (or year's) last day.
  const dayAfter = parseLocalIsoDate(toIso, 1);
  if (!from || !to || !dayAfter || from.getDate() !== 1 || dayAfter.getDate() !== 1) {
    return null;
  }
  const sameYear = from.getFullYear() === to.getFullYear();
  if (sameYear && from.getMonth() === to.getMonth()) {
    return getCachedDateTimeFormat(locale, MONTH_AND_YEAR).format(from);
  }
  if (sameYear && from.getMonth() === 0 && to.getMonth() === 11) {
    return getCachedDateTimeFormat(locale, YEAR_ONLY).format(from);
  }
  return null;
}

/**
 * The When label: the window's name, or for Custom the period ("December 2026",
 * "2026") or the range itself ("Jun 3 – Jun 30", "Since Jun 3", "Until Jun 30").
 * Null while the filter is off.
 */
export function logbookDateLabel(filters: LogbookFilterState, t: YouT, locale: string | undefined): string | null {
  if (!isLogbookDateFilterActive(filters)) {
    return null;
  }
  if (filters.dateWindow !== 'custom') {
    return logbookDateWindowLabel(filters.dateWindow, t);
  }
  const wholePeriod = wholePeriodLabel(filters.fromDate, filters.toDate, locale);
  if (wholePeriod != null) {
    return wholePeriod;
  }
  const fromLabel = formatShortDate(filters.fromDate, locale);
  const toLabel = formatShortDate(filters.toDate, locale);
  if (fromLabel != null && toLabel != null) {
    return `${fromLabel} – ${toLabel}`;
  }
  if (fromLabel != null) {
    return t('mobile.logbook.dateSince', { date: fromLabel });
  }
  if (toLabel != null) {
    return t('mobile.logbook.dateUntil', { date: toLabel });
  }
  return null;
}
