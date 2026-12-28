import { getBoardCapabilities } from '@boardsesh/board-config';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { tickTimeMs } from '@boardsesh/profile-stats';
import type { Climb } from '@boardsesh/shared-schema';
import type { AttemptProject } from '../attempts/types';
import { choiceKey, type ClimbChoice } from './climb-choices';
import type { SearchedBoard } from './searched-boards';

/** A log can come a good while after the climb, but one from another day is another go at it. */
const SAME_DAY_MS = 12 * 60 * 60_000;

type Logs = readonly AscentFeedItem[];

const climbKey = (boardName: string, climbUuid: string, angle: number, isMirror: boolean) =>
  `${boardName}:${climbUuid}:${angle}:${isMirror}`;
const climbOf = (log: AscentFeedItem) => climbKey(log.boardType, log.climbUuid, log.angle, log.isMirror);
const climbOfProject = ({ boardName, climbUuid, angle, isMirror }: AttemptProject) =>
  climbKey(boardName, climbUuid, angle, isMirror);
const isTry = ({ status }: AscentFeedItem) => status === 'attempt';

export type WhichClimbTitle =
  /** Logged or lit closest to when it was filmed. */
  | { of: 'closest' }
  /** The next climb that was logged after it was filmed. */
  | { of: 'next'; at: number }
  /** The climb of the video before this one. */
  | { of: 'previous' }
  | { of: 'session' }
  | { of: 'recent' }
  /** What they logged: all of it, what a search found in it, or what is left under the offers. */
  | { of: 'logbook'; isRest: boolean }
  /** What a search found on one of their boards. */
  | { of: 'board'; board: SearchedBoard };

export type WhichClimbItem =
  | { kind: 'title'; key: string; title: WhichClimbTitle }
  /** A climb that the clock, the wall or the video before this one points at. `log` is the one it is of, if known. */
  | { kind: 'offer'; key: string; choice: ClimbChoice; log?: AscentFeedItem }
  | { kind: 'log'; key: string; log: AscentFeedItem }
  | { kind: 'climb'; key: string; climb: Climb; board: SearchedBoard; isMirror?: boolean }
  /** The next page of one board. Null for their own logs. */
  | { kind: 'more'; key: string; board: SearchedBoard | null; isLoading: boolean };
/** A row that is a climb. */
export type ClimbItem = Extract<WhichClimbItem, { kind: 'offer' | 'log' | 'climb' }>;

/** The climb of a row, at the angle and the way round that it was climbed or is up at now. */
export function projectOf(item: ClimbItem): AttemptProject {
  switch (item.kind) {
    case 'offer':
      return item.choice.project;
    case 'log': {
      const { boardType: boardName, layoutId, climbUuid, climbName, angle, isMirror, uuid } = item.log;
      return { boardName, layoutId, climbUuid, climbName, angle, isMirror, tickUuid: uuid, sessionId: null };
    }
    case 'climb': {
      const { climb, board } = item;
      const { boardName, layoutId, angle: boardAngle } = board.config;
      // On such a board every climb has one angle, and a search for a name finds them all.
      const angle = getBoardCapabilities(boardName).angleBoundClimbs ? (climb.statsAngle ?? boardAngle) : boardAngle;
      const { uuid: climbUuid, name: climbName } = climb;
      return {
        boardName,
        layoutId,
        climbUuid,
        climbName,
        angle,
        isMirror: item.isMirror ?? false,
        tickUuid: null,
        sessionId: null,
      };
    }
  }
}

/** Their last log of a climb is a try, and an earlier one is a send from around then. */
const triedAfterSending = (last: AscentFeedItem, earlier: AscentFeedItem) =>
  isTry(last) && !isTry(earlier) && tickTimeMs(last.climbedAt) - tickTimeMs(earlier.climbedAt) <= SAME_DAY_MS;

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

function titleOf({ kind, tickAt }: ClimbChoice): WhichClimbTitle | null {
  switch (kind) {
    case 'nearby':
      return { of: 'closest' };
    case 'next':
      return { of: 'next', at: tickAt ?? 0 };
    case 'previous':
    case 'session':
    case 'recent':
      return { of: kind };
    // What it is on now and what is suggested stand out by themselves.
    default:
      return null;
  }
}

/** The likeliest climbs, each kind under its own title. */
function offers(choices: readonly ClimbChoice[], logs: Logs, seen: Set<string>): WhichClimbItem[] {
  const logOf = new Map(logs.map((log) => [log.uuid, log]));
  let shown: string | undefined;
  return choices.flatMap((choice): WhichClimbItem[] => {
    const { project } = choice;
    seen.add(climbOfProject(project));
    const log = project.tickUuid === null ? undefined : logOf.get(project.tickUuid);
    const row = { kind: 'offer', key: `offer:${choiceKey(project)}${project.tickUuid ?? ''}`, choice, log } as const;
    const title = titleOf(choice);
    if (!title || title.of === shown) {
      return [row];
    }
    shown = title.of;
    return [{ kind: 'title', key: title.of, title }, row];
  });
}

/** Before they search: the likeliest climbs, then the rest of their logbook, newest first. */
export function suggestedClimbs(choices: readonly ClimbChoice[], logs: Logs): WhichClimbItem[] {
  const seen = new Set<string>();
  const offered = offers(choices, logs, seen);
  const others = withoutRepeats(logs, seen);
  return [
    ...offered,
    ...(others.length > 0
      ? [{ kind: 'title', key: 'logbook', title: { of: 'logbook', isRest: offered.length > 0 } } as const]
      : []),
    ...rows(others),
  ];
}

type Paged = { hasMore: boolean; isLoadingMore: boolean };
export type LogResults = Paged & { logs: Logs };
export type BoardResults = Paged & { board: SearchedBoard; climbs: readonly Climb[] };

/**
 * While they search: the likeliest climbs of that name, what they logged, then every climb of that name on their
 * boards. The last two say when there is more of them. A log can be of a climb on a board that they left since,
 * and only their logs have that one.
 */
export function foundClimbs(
  name: string,
  choices: readonly ClimbChoice[],
  own: LogResults,
  boards: readonly BoardResults[],
): WhichClimbItem[] {
  const seen = new Set<string>();
  const wanted = name.toLocaleLowerCase();
  const offered = offers(
    choices.filter(({ project }) => project.climbName.toLocaleLowerCase().includes(wanted)),
    own.logs,
    seen,
  );
  const logged = withoutRepeats(own.logs, seen);
  return [
    ...offered,
    ...(logged.length > 0 || own.hasMore
      ? [{ kind: 'title', key: 'logbook', title: { of: 'logbook', isRest: offered.length > 0 } } as const]
      : []),
    ...rows(logged),
    ...(own.hasMore ? [{ kind: 'more', key: 'more:logbook', board: null, isLoading: own.isLoadingMore } as const] : []),
    ...boards.flatMap(({ board, climbs, hasMore, isLoadingMore }): WhichClimbItem[] => {
      const { key } = board;
      const fresh = climbs
        .map((climb) => ({ kind: 'climb', key: `climb:${key}:${climb.uuid}`, climb, board }) as const)
        .filter((item) => {
          const climb = climbOfProject(projectOf(item));
          const isNew = !seen.has(climb);
          // The next page can bring one back that was on the last, and no list takes the same key twice.
          seen.add(climb);
          return isNew;
        });
      return fresh.length === 0 && !hasMore
        ? []
        : [
            { kind: 'title', key: `board:${key}`, title: { of: 'board', board } },
            ...fresh,
            ...(hasMore ? [{ kind: 'more', key: `more:${key}`, board, isLoading: isLoadingMore } as const] : []),
          ];
    }),
  ];
}

export const whichClimbKey = ({ key }: WhichClimbItem) => key;
export const whichClimbType = ({ kind }: WhichClimbItem) => kind;
