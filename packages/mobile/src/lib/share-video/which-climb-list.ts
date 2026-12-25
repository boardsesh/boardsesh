import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { tickTimeMs } from '@boardsesh/profile-stats';
import type { Climb } from '@boardsesh/shared-schema';
import type { SearchedBoard } from './searched-boards';

/** A log can come a good while after the climb, but one from another day says nothing about this video. */
export const NEAR_MS = 12 * 60 * 60_000;

type Logs = readonly AscentFeedItem[];

const climbOf = (log: AscentFeedItem) => `${log.boardType}:${log.climbUuid}:${log.angle}:${log.isMirror}`;
const isTry = ({ status }: AscentFeedItem) => status === 'attempt';

function nearest(logs: Logs, moment: number): AscentFeedItem | null {
  let closest: AscentFeedItem | null = null;
  let distance = NEAR_MS;
  for (const log of logs) {
    const away = Math.abs(tickTimeMs(log.climbedAt) - moment);
    if (away <= distance) {
      closest = log;
      distance = away;
    }
  }
  return closest;
}

/**
 * What was logged closest to a moment, before or after it. Null when nothing is anywhere near.
 * For a climb that they tried and sent around then it is the send, whichever of the two was closer.
 */
export function closestLog(logs: Logs, filmedMs: number): AscentFeedItem | null {
  const closest = nearest(logs, filmedMs);
  if (!closest || !isTry(closest)) {
    return closest;
  }
  const sends = logs.filter((log) => !isTry(log) && climbOf(log) === climbOf(closest));
  return nearest(sends, filmedMs) ?? closest;
}

export type WhichClimbTitle =
  /** The one logged closest to when it was filmed. */
  | { of: 'closest' }
  /** What they logged: all of it, what a search found in it, or what is left under the closest one. */
  | { of: 'logbook'; hasClosest: boolean }
  /** What a search found on one of their boards. */
  | { of: 'board'; board: SearchedBoard };

export type WhichClimbItem =
  | { kind: 'title'; key: string; title: WhichClimbTitle }
  | { kind: 'log'; key: string; log: AscentFeedItem }
  | { kind: 'climb'; key: string; climb: Climb; board: SearchedBoard }
  /** The next page of one board. Null for their own logs. */
  | { kind: 'more'; key: string; board: SearchedBoard | null; isLoading: boolean };

/** Their last log of a climb is a try, and an earlier one is a send from around then. */
const triedAfterSending = (last: AscentFeedItem, earlier: AscentFeedItem) =>
  isTry(last) && !isTry(earlier) && tickTimeMs(last.climbedAt) - tickTimeMs(earlier.climbedAt) <= NEAR_MS;

/**
 * One row for each climb at an angle, with their last log of it. A video goes on the climb, not on the log.
 * When they sent it and tried it again right after, the row has the send, or it would read as a project.
 */
function withoutRepeats(logs: Logs, seen: Set<string>): AscentFeedItem[] {
  const shown = new Map<string, AscentFeedItem>();
  for (const log of logs) {
    const climb = climbOf(log);
    const last = shown.get(climb);
    if (!seen.has(climb) && (!last || triedAfterSending(last, log))) {
      // It stays where the last one was in the list, so no row moves when the send comes with the next page.
      shown.set(climb, log);
    }
  }
  shown.forEach((_log, climb) => seen.add(climb));
  return [...shown.values()];
}

/** How many rows these logs come to. */
export const countClimbs = (logs: Logs) => new Set(logs.map(climbOf)).size;

const rows = (logs: Logs): WhichClimbItem[] => logs.map((log) => ({ kind: 'log', key: `log:${log.uuid}`, log }));

/** Before they search: the closest one if there is one, then the rest of their logbook, newest first. */
export function suggestedClimbs(closest: AscentFeedItem | null, logs: Logs): WhichClimbItem[] {
  const seen = new Set(closest ? [climbOf(closest)] : []);
  const others = withoutRepeats(logs, seen);
  return [
    ...(closest ? [{ kind: 'title', key: 'closest', title: { of: 'closest' } } as const, ...rows([closest])] : []),
    ...(others.length > 0
      ? [{ kind: 'title', key: 'logbook', title: { of: 'logbook', hasClosest: closest !== null } } as const]
      : []),
    ...rows(others),
  ];
}

type Paged = { hasMore: boolean; isLoadingMore: boolean };
export type LogResults = Paged & { logs: Logs };
export type BoardResults = Paged & { board: SearchedBoard; climbs: readonly Climb[] };

/**
 * While they search: what they logged first, then every climb of that name on their boards. Both say when there
 * is more of them. A log can be of a climb on a board that they left since, and only their logs have that one.
 */
export function foundClimbs(own: LogResults, boards: readonly BoardResults[]): WhichClimbItem[] {
  const seen = new Set<string>();
  const logged = withoutRepeats(own.logs, seen);
  return [
    ...(logged.length > 0 || own.hasMore
      ? [{ kind: 'title', key: 'logbook', title: { of: 'logbook', hasClosest: false } } as const]
      : []),
    ...rows(logged),
    ...(own.hasMore ? [{ kind: 'more', key: 'more:logbook', board: null, isLoading: own.isLoadingMore } as const] : []),
    ...boards.flatMap(({ board, climbs, hasMore, isLoadingMore }): WhichClimbItem[] => {
      const { key, config } = board;
      const fresh = climbs.filter(({ uuid }) => {
        const climb = `${config.boardName}:${uuid}:${config.angle}:false`;
        const isNew = !seen.has(climb);
        // The next page can bring one back that was on the last, and no list takes the same key twice.
        seen.add(climb);
        return isNew;
      });
      return fresh.length === 0 && !hasMore
        ? []
        : [
            { kind: 'title', key: `board:${key}`, title: { of: 'board', board } },
            ...fresh.map((climb) => ({ kind: 'climb', key: `climb:${key}:${climb.uuid}`, climb, board }) as const),
            ...(hasMore ? [{ kind: 'more', key: `more:${key}`, board, isLoading: isLoadingMore } as const] : []),
          ];
    }),
  ];
}

export const whichClimbKey = ({ key }: WhichClimbItem) => key;
export const whichClimbType = ({ kind }: WhichClimbItem) => kind;
