import type { TFunction } from 'i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbTimeline } from '@boardsesh/profile-stats';
import { formatLogResult } from './log-lines';
import { logStatus, logTries } from './logbook-note';

// The sentences the full logbook prints about a climb as a project.

type SessionT = TFunction<'session'>;
type Story = Pick<ClimbTimeline<unknown>, 'firstSend' | 'totalTries' | 'sendCount' | 'span'> & {
  days: readonly unknown[];
};

/** "Sent on day 14", "Flashed", or "14 days on it, not sent yet". */
export function formatProjectHeadline({ firstSend, days }: Story, t: SessionT): string {
  if (!firstSend) {
    return t('mobile.logbook.project.notSent', { count: days.length });
  }
  return firstSend.flash
    ? t('mobile.logbook.angleFlashed')
    : t('mobile.logbook.angleSentInSession', { session: firstSend.dayNumber });
}

function formatTriesOverTime({ totalTries, span }: Story, t: SessionT): string {
  const tries = t('mobile.logbook.tries', { count: totalTries });
  switch (span?.unit) {
    case 'week':
      return t('mobile.logbook.project.triesOverWeeks', { count: span.count, tries });
    case 'month':
      return t('mobile.logbook.project.triesOverMonths', { count: span.count, tries });
    case 'year':
      return t('mobile.logbook.project.triesOverYears', { count: span.count, tries });
    default:
      return tries;
  }
}

/** "41 tries over 7 weeks", with the sends when it went more than once. Null for a single try. */
export function formatProjectSummary(story: Story, t: SessionT): string | null {
  if (story.totalTries <= 1) {
    return null;
  }
  const tries = formatTriesOverTime(story, t);
  return story.sendCount > 1 ? `${tries} · ${t('mobile.logbook.sendCount', { count: story.sendCount })}` : tries;
}

/** "Sent in 2 at 40°". A try is only counted: the headline already says whether the climb went. */
export function formatResultAtAngle(
  entry: Pick<LogbookEntry, 'status' | 'is_ascent' | 'tries' | 'angle'>,
  t: SessionT,
): string {
  const result =
    logStatus(entry) === 'attempt' ? t('mobile.logbook.tries', { count: logTries(entry) }) : formatLogResult(entry, t);
  return t('mobile.logbook.project.resultAtAngle', { result, angle: entry.angle });
}
