import { useCallback, useMemo, useState } from 'react';
import { parseNamedBoardPath } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useBoardBySlug } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useSessionBoardPath } from '../../providers/queue/queue-contexts';
import { useVideoBoards } from '../climb-videos/use-video-boards';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import type { VideoPostTarget } from './video-post-target';

/** The server has the last word on who sees the name. This phone only knows who surely doesn't. */
function asPickable(board: UserBoard): ClimbVideoBoard {
  const { uuid, name, gymUuid, gymName, hideLocation, isPublic, isUnlisted } = board;
  const isHidden = hideLocation || !gymUuid;
  const seenBy = isPublic && !isUnlisted ? null : 'WITH_ACCESS';
  return {
    uuid,
    name,
    gymUuid: isHidden ? null : gymUuid,
    gymName: isHidden ? null : (gymName ?? null),
    seenBy: isHidden ? 'NOBODY' : seenBy,
  };
}

/** The board of the live session, then the one that is active, if the climb is on it at all. Never by location. */
function useBoardsAtHand({ climb: { boardName }, layoutId }: VideoPostTarget): ClimbVideoBoard[] {
  const slug = parseNamedBoardPath(useSessionBoardPath())?.slug ?? null;
  const { data: sessionBoard } = useBoardBySlug(slug);
  const { data: activeBoard } = useActiveBoard();
  return useMemo(() => {
    const found: ClimbVideoBoard[] = [];
    for (const board of [sessionBoard, activeBoard]) {
      const fits = board && board.boardType === boardName && board.layoutId === layoutId;
      if (fits && found.every(({ uuid }) => uuid !== board.uuid)) {
        found.push(asPickable(board));
      }
    }
    return found;
  }, [sessionBoard, activeBoard, boardName, layoutId]);
}

export type BoardToPost = {
  /** What goes along with the video. */
  board: ClimbVideoBoard | null;
  /** The board's type, which everybody sees. */
  boardName: string;
  /** Whether the server has said which boards there are, and which one the log was on. */
  list: BoardChoices['list'];
  /** What else they can pick, or null when they have no board that fits. */
  choices: BoardChoices | null;
};

/** For the sheet with their boards. */
export type BoardChoices = {
  boards: readonly ClimbVideoBoard[];
  /** Null is "Don't show a board". Undefined until there is an answer. */
  chosenUuid: string | null | undefined;
  list: 'ready' | 'loading' | 'failed';
  onPick: (uuid: string | null) => void;
  onAskAgain: () => void;
};

/** What they said themselves, and the log that was chosen then. A null board is "Don't show a board". */
type Picked = { board: ClimbVideoBoard | null; tickUuid?: string | null };

/**
 * The board that a new video names: a good guess until the climber says otherwise. `tickUuid` is the log it goes on,
 * and null for a new one: the guess follows it, and what they picked stays. `before` is what they said yes to when
 * they had this video open earlier: a board, or null for none.
 */
export function useBoardToPost(
  target: VideoPostTarget,
  tickUuid: string | null,
  onPicked?: () => void,
  before?: ClimbVideoBoard | null,
): BoardToPost {
  const { climb, isFromLog = false } = target;
  const { boardName } = climb;
  const atHand = useBoardsAtHand(target);
  /** Null until they picked. */
  const [picked, setPicked] = useState<Picked | null>(before === undefined ? null : { board: before });
  const theirs = picked?.board ?? null;
  // The list of another log can be without it, unless it is asked for by name.
  const kept = theirs && picked?.tickUuid !== tickUuid ? theirs.uuid : null;
  const also = useMemo(() => {
    const uuids = atHand.map(({ uuid }) => uuid);
    return kept === null || uuids.includes(kept) ? uuids : [...uuids, kept];
  }, [atHand, kept]);
  const { choices, hasFailed, askAgain } = useVideoBoards(climb, also, { tickUuid: isFromLog ? tickUuid : null });
  // The one they picked still counts while the server has not answered.
  const known = theirs && atHand.every(({ uuid }) => uuid !== theirs.uuid) ? [...atHand, theirs] : atHand;
  const boards: readonly ClimbVideoBoard[] = choices?.boards ?? known;
  // Only the server knows which board a log was on. Until it says, or when the log has none, another
  // board would be a wrong answer that looks right, so then the climber says it.
  const guesses = isFromLog ? [choices?.loggedOnUuid] : atHand.map(({ uuid }) => uuid);
  const named = (uuid: string | null | undefined) => boards.find((each) => each.uuid === uuid) ?? null;
  const board = picked ? named(theirs?.uuid) : (guesses.map(named).find((each) => each !== null) ?? null);

  const pick = useCallback(
    (uuid: string | null) => {
      setPicked({ board: boards.find((each) => each.uuid === uuid) ?? null, tickUuid });
      onPicked?.();
    },
    [boards, tickUuid, onPicked],
  );
  const list = () => {
    if (choices) {
      return 'ready';
    }
    return hasFailed ? 'failed' : 'loading';
  };
  return {
    board,
    boardName,
    list: list(),
    choices:
      boards.length > 0
        ? {
            boards,
            chosenUuid: picked ? (theirs?.uuid ?? null) : board?.uuid,
            list: list(),
            onPick: pick,
            onAskAgain: () => void askAgain(),
          }
        : null,
  };
}
