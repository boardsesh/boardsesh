import { defaultStatusOf, isSent, triesOf, type ClimbLedger, type LedgerDay, type LedgerStatus } from './climb-ledger';
import { tickTimeMs } from './format-tick-time';
import type { LogbookEntry } from './types';

/**
 * One climb as a project: every day the climber was on it, numbered from the
 * first, over all angles together. Built from the ledger, so a try, a flash and
 * a calendar day mean the same here as in the per-angle sections.
 */
export type TimelineDay<T> = LedgerDay<T> & {
  /** 1 is the first day on the climb, whatever the angle. */
  dayNumber: number;
  /** The angle that day counts for: the one that was sent, else the one with the most tries. */
  angle: number;
  /** Something was sent that day. */
  sent: boolean;
  /** At least one of the day's logs has a note. */
  hasNote: boolean;
};

/** How long the climb took, in the largest unit that reads well. */
export type TimelineSpan = { unit: 'week' | 'month' | 'year'; count: number };

export type ClimbTimeline<T> = {
  /** Newest first. */
  days: TimelineDay<T>[];
  totalTries: number;
  sendCount: number;
  /**
   * `flash` only when that send was the first log of all: a flash at one angle
   * after days at another is a send on day N. There is no try ordinal, for the
   * reason `LedgerAngleSection.firstSend` gives.
   */
  firstSend: { dayNumber: number; dayKey: string; flash: boolean } | null;
  /** From the first day to the last. Null under a week: the day count says it. */
  span: TimelineSpan | null;
};

export type DeriveClimbTimelineOptions<T> = {
  /** Pass the one the ledger was built with. */
  statusOf?: (entry: T) => LedgerStatus;
  hasNote: (entry: T) => boolean;
};

type Log<T> = { entry: T; status: LedgerStatus; tries: number; timeMs: number };

/** What decides which of two logs is the newer one. */
export type LogRecency = { timeMs: number; sent: boolean; angle: number };

/**
 * Newest first, for every place that says which log is the newest, so they can
 * never pick two. Logs saved in the same minute share a time: the send ended
 * them, then the steeper angle goes first, whatever the board is set to. A full
 * tie is 0: keep the ledger's own order.
 */
export function compareNewestFirst(left: LogRecency, right: LogRecency): number {
  return right.timeMs - left.timeMs || Number(right.sent) - Number(left.sent) || right.angle - left.angle;
}

function byRecency<T extends LogbookEntry>(left: Log<T>, right: Log<T>): number {
  return compareNewestFirst(
    { timeMs: left.timeMs, sent: isSent(left.status), angle: left.entry.angle },
    { timeMs: right.timeMs, sent: isSent(right.status), angle: right.entry.angle },
  );
}

type AngleTally = { angle: number; sent: boolean; tries: number; newestMs: number };

function angleOfDay<T extends LogbookEntry>(logs: readonly Log<T>[]): number {
  const tallies = new Map<number, AngleTally>();
  for (const { entry, status, tries, timeMs } of logs) {
    const tally = tallies.get(entry.angle) ?? { angle: entry.angle, sent: false, tries: 0, newestMs: timeMs };
    tally.sent ||= isSent(status);
    tally.tries += tries;
    tally.newestMs = Math.max(tally.newestMs, timeMs);
    tallies.set(entry.angle, tally);
  }
  const [main] = Array.from(tallies.values()).sort(
    (left, right) =>
      Number(right.sent) - Number(left.sent) ||
      right.tries - left.tries ||
      right.newestMs - left.newestMs ||
      right.angle - left.angle,
  );
  return main.angle;
}

// Day keys name local calendar days. Read as UTC midnights they are whole days
// apart, whatever the clocks did in between.
function calendarDaysBetween(firstDayKey: string, lastDayKey: string): number {
  return Math.round((Date.parse(lastDayKey) - Date.parse(firstDayKey)) / 86_400_000);
}

function spanBetween(firstDayKey: string, lastDayKey: string): TimelineSpan | null {
  const days = calendarDaysBetween(firstDayKey, lastDayKey);
  if (days < 7) {
    return null;
  }
  if (days < 84) {
    return { unit: 'week', count: Math.round(days / 7) };
  }
  if (days < 730) {
    return { unit: 'month', count: Math.round(days / 30.44) };
  }
  return { unit: 'year', count: Math.round(days / 365.25) };
}

export function deriveClimbTimeline<T extends LogbookEntry>(
  { angles }: Pick<ClimbLedger<T>, 'angles'>,
  options: DeriveClimbTimelineOptions<T>,
): ClimbTimeline<T> {
  const { statusOf = defaultStatusOf, hasNote } = options;

  const logsByDay = new Map<string, Log<T>[]>();
  for (const section of angles) {
    for (const { dayKey, entries } of section.days) {
      const logs = logsByDay.get(dayKey) ?? [];
      for (const entry of entries) {
        const status = statusOf(entry);
        logs.push({ entry, status, tries: triesOf(status, entry.tries), timeMs: tickTimeMs(entry.climbed_at) });
      }
      logsByDay.set(dayKey, logs);
    }
  }

  const timeline: ClimbTimeline<T> = { days: [], totalTries: 0, sendCount: 0, firstSend: null, span: null };
  const dayKeys = Array.from(logsByDay.keys()).sort();
  dayKeys.forEach((dayKey, index) => {
    const logs = (logsByDay.get(dayKey) ?? []).sort(byRecency);
    const dayNumber = index + 1;
    const sends = logs.filter((log) => isSent(log.status));
    const totalTries = logs.reduce((sum, log) => sum + log.tries, 0);
    if (timeline.firstSend === null && sends.length > 0) {
      const flash = dayNumber === 1 && logs.at(-1)?.status === 'flash';
      timeline.firstSend = { dayNumber, dayKey, flash };
    }
    timeline.totalTries += totalTries;
    timeline.sendCount += sends.length;
    timeline.days.push({
      dayKey,
      dayNumber,
      entries: logs.map((log) => log.entry),
      totalTries,
      angle: angleOfDay(logs),
      sent: sends.length > 0,
      hasNote: logs.some((log) => hasNote(log.entry)),
    });
  });
  timeline.days.reverse();
  if (dayKeys.length > 1) {
    timeline.span = spanBetween(dayKeys[0], dayKeys[dayKeys.length - 1]);
  }
  return timeline;
}

/** Up to this many days, every day is open: there is nothing to skip past. */
const FOLD_ABOVE_DAYS = 5;

/** A day with its logs, or a stretch of days in a row folded into one line. */
export type TimelineRow<T> =
  | { kind: 'day'; day: TimelineDay<T> }
  | { kind: 'run'; fromDay: number; toDay: number; totalTries: number; dayKeys: string[] };

/**
 * The days as rows, newest first. The newest day, the day of the first send,
 * every day with a note and every day in `openedDays` stand open; the days
 * between them fold into runs.
 */
export function foldTimeline<T>(
  { days, firstSend }: Pick<ClimbTimeline<T>, 'days' | 'firstSend'>,
  openedDays: ReadonlySet<string>,
): TimelineRow<T>[] {
  const rows: TimelineRow<T>[] = [];
  days.forEach((day, index) => {
    const open =
      days.length <= FOLD_ABOVE_DAYS ||
      index === 0 ||
      day.hasNote ||
      day.dayKey === firstSend?.dayKey ||
      openedDays.has(day.dayKey);
    if (open) {
      rows.push({ kind: 'day', day });
      return;
    }
    const previous = rows.at(-1);
    if (previous?.kind === 'run') {
      previous.fromDay = day.dayNumber;
      previous.totalTries += day.totalTries;
      previous.dayKeys.push(day.dayKey);
      return;
    }
    rows.push({
      kind: 'run',
      fromDay: day.dayNumber,
      toDay: day.dayNumber,
      totalTries: day.totalTries,
      dayKeys: [day.dayKey],
    });
  });
  return rows;
}
