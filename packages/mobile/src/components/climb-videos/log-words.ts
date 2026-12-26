import type { TFunction } from 'i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { parseTickTime } from '@boardsesh/profile-stats';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { formatLedgerDate, ledgerDayKeys } from '../play-drawer/logbook/day-label';
import { formatLogResult } from '../play-drawer/logbook/log-lines';

const TIME_OF_DAY: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

export type LogWords = {
  /** "Sent in 4 · 40°" */
  title: string;
  /** "Today, 6:42 PM" */
  when: string;
};

/** "Today, 6:42 PM" */
export function logTime(climbedAt: string, nowMs: number, t: TFunction<'video'>, sessionT: TFunction<'session'>) {
  const at = parseTickTime(climbedAt);
  const dayKey = at.format('YYYY-MM-DD');
  const { todayKey, yesterdayKey } = ledgerDayKeys(nowMs);
  const named: Record<string, string> = {
    [todayKey]: sessionT('mobile.logbook.dayToday'),
    [yesterdayKey]: sessionT('mobile.logbook.dayYesterday'),
  };
  return t('log.when', {
    day: named[dayKey] ?? formatLedgerDate(dayKey, todayKey),
    time: getCachedDateTimeFormat(undefined, TIME_OF_DAY).format(at.toDate()),
  });
}

/** What to call a log where a video goes on it. The same words in its row, its list and the video's menu. */
export function logWords(
  log: Pick<LogbookEntry, 'status' | 'is_ascent' | 'tries' | 'angle' | 'climbed_at'>,
  nowMs: number,
  t: TFunction<'video'>,
  sessionT: TFunction<'session'>,
): LogWords {
  return {
    title: t('log.resultAt', { result: formatLogResult(log, sessionT), angle: log.angle }),
    when: logTime(log.climbed_at, nowMs, t, sessionT),
  };
}
