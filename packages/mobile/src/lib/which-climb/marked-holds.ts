import { boardSupportsMirroring } from '@boardsesh/board-config';
import { parseFramesToHoldRows } from '@boardsesh/board-constants/hold-states';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { getBoardRenderData } from '../board-details';
import { getMirrorHoldIds } from '../board-render/display-frames';
import { parseSetIdsParam } from '../create-board-holds';
import type { SearchedBoard } from './searched-boards';

/** The holds that are lit in the video, and the board they are on. */
export type MarkedHolds = { board: SearchedBoard; holds: HoldsFilter };

const isSameEntry = (one: HoldsFilter[string] = {}, other: HoldsFilter[string] = {}) =>
  Object.keys(one).length === Object.keys(other).length &&
  Object.entries(one).every(([type, mode]) => Object.entries(other).some(([own, way]) => own === type && way === mode));

/** The marks as they would be on a climb that was up the other way round. Null when that makes no difference. */
function mirrored({ config }: SearchedBoard, holds: HoldsFilter): HoldsFilter | null {
  const { boardName, layoutId, sizeId } = config;
  const geometry = boardSupportsMirroring(boardName, layoutId)
    ? getBoardRenderData({ boardName, layoutId, sizeId, setIds: parseSetIdsParam(config.setIds) })
    : null;
  if (!geometry) {
    return null;
  }
  const others = getMirrorHoldIds(geometry);
  const swapped = Object.entries(holds).map(([id, entry]) => [String(others.get(Number(id)) ?? id), entry] as const);
  return swapped.every(([id, entry]) => isSameEntry(entry, holds[id])) ? null : Object.fromEntries(swapped);
}

/**
 * Where climbs with these holds are looked up: on that board, and where a climb can be up mirrored a second time for
 * those. A climb is always saved the one way round, so the marks are turned around instead.
 */
export function boardsWithHolds({ board, holds }: MarkedHolds): SearchedBoard[] {
  const turned = mirrored(board, holds);
  return [
    { ...board, holds },
    ...(turned ? [{ ...board, key: `${board.key}:mirrored`, holds: turned, isMirror: true as const }] : []),
  ];
}

/** Which way round a climb was up doesn't matter when both ways are one search. */
const isThatWay = (boards: readonly SearchedBoard[], board: SearchedBoard, wasMirrored: boolean) =>
  boards.length === 1 || (board.isMirror ?? false) === wasMirrored;

type Found = { board: SearchedBoard; climbs: readonly { uuid: string }[] };
type InOneWay = { boardName: string; climbUuid: string; isMirror: boolean };

/** Whether the board said that this climb, the way it was up, has the marked holds. */
export function isAmong(results: readonly Found[], { boardName, climbUuid, isMirror }: InOneWay): boolean {
  const boards = results.map(({ board }) => board);
  return results.some(
    ({ board, climbs }) =>
      board.config.boardName === boardName &&
      isThatWay(boards, board, isMirror) &&
      climbs.some(({ uuid }) => uuid === climbUuid),
  );
}

type Logged = Pick<AscentFeedItem, 'boardType' | 'layoutId' | 'renderBoard' | 'isMirror' | 'frames'>;

/** The logs of climbs with the marked holds. A climb that was up mirrored is saved with the other ones. */
export const logsWithHolds = <Log extends Logged>(logs: readonly Log[], boards: readonly SearchedBoard[]): Log[] =>
  logs.filter(({ boardType, layoutId, renderBoard, isMirror, frames }) =>
    boards.some(({ config, ...board }) => {
      const isThatLayout = layoutId === null || layoutId === config.layoutId;
      // On a Woods board of another size the same number is another hold.
      const isThatSize = boardType !== 'woods' || renderBoard?.sizeId === config.sizeId;
      return (
        config.boardName === boardType &&
        isThatLayout &&
        isThatSize &&
        isThatWay(boards, { config, ...board }, isMirror) &&
        hasMarkedHolds(frames, { config, ...board })
      );
    }),
  );

/** Without a signal the phone only knows which holds a climb has, and not what each of them is for. */
export const needsSignal = (holds: HoldsFilter) =>
  Object.values(holds).some((entry) => Object.keys(entry).some((type) => type !== 'ANY'));

/** Whether a climb has all of the marks, by the same rules as the search on the server. */
export function hasMarkedHolds(frames: string | null | undefined, { config, holds = {} }: SearchedBoard): boolean {
  const roles = new Map(
    parseFramesToHoldRows(config.boardName, frames).map(({ holdId, holdState }) => [String(holdId), holdState]),
  );
  return (
    roles.size > 0 &&
    Object.entries(holds).every(([id, { ANY: any, ...entry }]) => {
      const role = roles.get(id);
      const marks = Object.entries(entry);
      // A hold is only one thing in a climb, so one that is marked as two has to be either of them.
      const wanted = marks.filter(([, mode]) => mode === 'include');
      return (
        (any === undefined || roles.has(id) === (any === 'include')) &&
        (wanted.length === 0 || wanted.some(([type]) => type === role)) &&
        !marks.some(([type, mode]) => mode === 'exclude' && type === role)
      );
    })
  );
}
