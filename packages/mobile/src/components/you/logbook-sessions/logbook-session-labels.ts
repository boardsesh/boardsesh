// The words a Logbook session header and summary say, from the shared
// builder's header object. Pure (the translation function and locale are
// passed in), so the views stay thin and tests can read every label.

import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import type { LogbookSessionSummary } from '@boardsesh/graphql/operations';
import { describeLogbookDay, type LogbookParentHeader } from '@boardsesh/logbook';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type LogbookParent = LogbookParentHeader<LogbookSessionSummary>;

/** "Today", "Yesterday", "Sat 14 Dec"; the year once the date is in another year. */
export function sessionDateLabel(startMs: number, now: number, locale: string, t: Translate): string {
  const { kind } = describeLogbookDay(startMs, now);
  if (kind === 'today') {
    return t('mobile.logbook.day.today');
  }
  if (kind === 'yesterday') {
    return t('mobile.logbook.day.yesterday');
  }
  return new Date(startMs).toLocaleDateString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(kind === 'older' ? { year: 'numeric' } : {}),
  });
}

/** "6:10–7:45 PM" in the device locale; one time when the session spans under a minute. */
export function sessionTimeRange(startMs: number, endMs: number, locale: string): string {
  const format = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (endMs - startMs < 60_000) {
    return format(startMs);
  }
  return `${format(startMs)}–${format(endMs)}`;
}

/** "42 min", "1 h 35 m", "2 h"; null under a minute. */
export function sessionDuration(minutes: number | null, t: Translate): string | null {
  if (minutes == null || minutes < 1) {
    return null;
  }
  if (minutes < 60) {
    return t('mobile.logbook.session.durationMinutes', { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? t('mobile.logbook.session.durationHours', { hours })
    : t('mobile.logbook.session.durationHoursMinutes', { hours, minutes: rest });
}

/** Minutes the session has run (live) or lasted, from the server or the header's own times. */
export function sessionMinutes(parent: LogbookParent): number | null {
  if (parent.summary?.durationMinutes != null) {
    return parent.summary.durationMinutes;
  }
  if (parent.endMs == null) {
    return null;
  }
  return Math.round((parent.endMs - parent.startMs) / 60_000);
}

/**
 * The board a day group's loose ticks were imported from, when every loaded
 * tick is on one board brand. Only on your own logbook: there a tick with no
 * session is an import (Boardsesh groups the ticks it logs), while on another
 * climber's a day group can also be a session you may not open.
 */
export function importedBrand(boardTypes: ReadonlySet<string>, viewerIsOwner: boolean): string | null {
  if (!viewerIsOwner || boardTypes.size !== 1) {
    return null;
  }
  const [boardType] = boardTypes;
  return boardTypeLabel(boardType);
}

/** The header's leading text: "Now" for your live session, the name, or the date. */
export function sessionLeadingLabel(parent: LogbookParent, isLive: boolean, dateLabel: string, t: Translate): string {
  if (isLive) {
    return t('mobile.logbook.session.now');
  }
  return parent.summary?.name?.trim() || dateLabel;
}

/** Where and how long: "Alex's board · 1 h 35 m"; several walls read "A + B" or "3 boards". */
export function sessionWhereLine(parent: LogbookParent, t: Translate): string | null {
  const wallLabels = parent.summary?.wallLabels ?? [];
  const resolveWall = () => {
    if (parent.wallLabel) {
      return parent.wallLabel;
    }
    if (wallLabels.length === 1 || wallLabels.length === 2) {
      return wallLabels.join(' + ');
    }
    if (wallLabels.length > 2) {
      return t('mobile.logbook.session.boards', { count: wallLabels.length });
    }
    return null;
  };
  const duration = parent.kind === 'session' ? sessionDuration(sessionMinutes(parent), t) : null;
  const parts = [resolveWall(), duration].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** What happened: "12 climbs · 8 sends · 3 flashes"; null until the numbers are honest. */
export function sessionWhatLine(parent: LogbookParent, t: Translate): string | null {
  const { stats } = parent;
  if (!stats) {
    return null;
  }
  return [
    t('mobile.logbook.day.climbs', { count: stats.climbCount }),
    stats.sendCount > 0 ? t('mobile.logbook.day.sends', { count: stats.sendCount }) : null,
    stats.flashCount > 0 ? t('mobile.logbook.session.flashes', { count: stats.flashCount }) : null,
  ]
    .filter((part): part is string => !!part)
    .join(' · ');
}

/** "with 2 others" when other climbers logged in the session. */
export function sessionCrewLabel(parent: LogbookParent, t: Translate): string | null {
  const others = (parent.summary?.participantCount ?? 1) - 1;
  return others > 0 ? t('mobile.logbook.session.crew', { count: others }) : null;
}

/** "3 of 12" under a filter, once the session's matching rows have all loaded. */
export function sessionFilterCaption(parent: LogbookParent, t: Translate): string | null {
  const count = parent.filterCount;
  if (!count || count.matched == null) {
    return null;
  }
  return t('mobile.logbook.session.matchedOf', { matched: count.matched, total: count.total });
}
