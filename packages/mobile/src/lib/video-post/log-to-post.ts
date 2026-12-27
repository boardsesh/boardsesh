// Which log a video goes on when nobody says. Nothing here touches the phone, the network or the clock.

import type { LogbookEntry } from '@boardsesh/board-react';
import { tickTimeMs } from '@boardsesh/profile-stats';

/** What has to be known of a log. The whole entry fits. */
export type ClimbLog = Pick<LogbookEntry, 'uuid' | 'angle' | 'is_mirror' | 'is_ascent' | 'climbed_at'>;

/**
 * A log's time has no time zone. It is UTC, but some that came in from other apps are local time. So a video
 * and its log can be half a day apart on paper, and only a whole day apart says that they are not the same.
 */
export const SAME_DAY_MS = 24 * 60 * 60_000;

/** The row of a log that is still being saved has a name that only this phone knows. */
export const isBeingSaved = (uuid: string) => uuid.startsWith('temp-');

export type LogQuestion<Log extends ClimbLog> = {
  /** The climber's own logs of the climb, from any angle and either way round. */
  logs: readonly Log[];
  /** The log they came from, or the ones that the row they came from stands for. */
  cameFrom: readonly string[];
  /** When the video was filmed. Null when its file doesn't say. */
  filmedMs: number | null;
  /** A saved video that nobody knows the time of. Then the climber says which log, and nothing is picked for them. */
  isUndated?: boolean;
  nowMs: number;
  /** How the climb was up when they started. */
  angle: number;
  isMirror: boolean;
};

/** `log` is null while that log is not in the logbook on this phone. */
export type LogAnswer<Log extends ClimbLog> =
  | { kind: 'log'; uuid: string; log: Log | null }
  | { kind: 'new' }
  | { kind: 'ask' };

/** Two rows can be the same log: one from the phone and one from the server. The first counts. */
function onceEach<Log extends ClimbLog>(logs: readonly Log[]): Log[] {
  const seen = new Set<string>();
  return logs.filter(({ uuid }) => !seen.has(uuid) && seen.add(uuid));
}

/** The first of these in which something fits. */
function firstOf<Log extends ClimbLog>(logs: readonly Log[], ...fits: ((log: Log) => boolean)[]): Log[] {
  for (const fit of fits) {
    const found = logs.filter(fit);
    if (found.length > 0) {
      return found;
    }
  }
  return [];
}

const isSend = (log: ClimbLog) => log.is_ascent;
const isAny = () => true;

/** The newest first. A send goes before a try of the same moment, and the rest of the order never changes. */
export function newestLogsFirst<Log extends ClimbLog>(logs: readonly Log[]): Log[] {
  return onceEach(logs)
    .map((log) => ({ log, at: tickTimeMs(log.climbed_at) || 0 }))
    .sort(
      (left, right) =>
        right.at - left.at ||
        Number(right.log.is_ascent) - Number(left.log.is_ascent) ||
        (left.log.uuid < right.log.uuid ? -1 : 1),
    )
    .map(({ log }) => log);
}

/** The log closest to when the video was filmed, before or after it. A send of that day wins from any try. */
function closest<Log extends ClimbLog>(logs: readonly Log[], filmedMs: number): Log | null {
  const awayFrom = (log: Log) => Math.abs(tickTimeMs(log.climbed_at) - filmedMs);
  const [best = null] = firstOf(
    logs.filter((log) => awayFrom(log) <= SAME_DAY_MS),
    isSend,
    isAny,
  ).sort((left, right) => awayFrom(left) - awayFrom(right));
  return best;
}

/**
 * The log a video goes on until the climber picks another. The first of these that there is:
 *
 * 1. the log they came from;
 * 2. the one closest to when it was filmed, within a day;
 * 3. a new one, for a video of the last day that none is close to;
 * 4. the newest at this angle and this way round, then the newest of any. A send before a try, as the server does;
 * 5. a new one.
 *
 * Coming from a row that stands for several logs, it is always one of those. For an undated one that has logs to
 * choose from only the first of these counts.
 */
export function logToPost<Log extends ClimbLog>(question: LogQuestion<Log>): LogAnswer<Log> {
  const { filmedMs, nowMs, angle, isMirror } = question;
  // The name of one that is still being saved is gone a moment later. Its row has the next one.
  const cameFrom = question.cameFrom.filter((uuid) => !isBeingSaved(uuid));
  const known = newestLogsFirst(question.logs);
  const answer = (log: Log): LogAnswer<Log> => ({ kind: 'log', uuid: log.uuid, log });
  const isFromLogs = cameFrom.length > 0;
  const theirs = isFromLogs ? known.filter(({ uuid }) => cameFrom.includes(uuid)) : known;
  if (cameFrom.length === 1 || (isFromLogs && theirs.length === 0)) {
    const [log] = theirs;
    return log ? answer(log) : { kind: 'log', uuid: cameFrom[0], log: null };
  }
  if (question.isUndated && theirs.length > 0) {
    return { kind: 'ask' };
  }
  const near = filmedMs === null ? null : closest(theirs, filmedMs);
  if (near) {
    return answer(near);
  }
  if (!isFromLogs && filmedMs !== null && nowMs - filmedMs < SAME_DAY_MS) {
    return { kind: 'new' };
  }
  const isAsClimbed = (log: Log) => log.angle === angle && log.is_mirror === isMirror;
  const [newest] = firstOf(theirs, (log) => isAsClimbed(log) && isSend(log), isAsClimbed, isSend, isAny);
  return newest ? answer(newest) : { kind: 'new' };
}
