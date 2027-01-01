import { useCallback, useMemo, useState } from 'react';
import { parseNamedBoardPath } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useBoardBySlug } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useSessionBoardPath } from '../../providers/queue/queue-contexts';
import { useVideoBoards } from '../climb-videos/use-video-boards';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import type { BoardAnswer, PickedBoard } from './board-answer';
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
  /** How big the wall was, when they say that instead of a board. Never a guess. */
  wallSize: ClimbVideoWallSize | null;
  /** The board's type, which everybody sees. */
  boardName: string;
  layoutId?: number;
  /** Whether the server has said which boards there are, and which one the log was on. */
  list: BoardChoices['list'];
  /** Nobody has said which board it was, so no board is not their answer. */
  isOpen: boolean;
  /** They took the answer away from this one, so no guess may come back in its place. */
  isLeftOpen: boolean;
  /** What else they can pick, or null when no board of theirs fits and there is no size to say. */
  choices: BoardChoices | null;
};

/** For the sheet with their boards. */
export type BoardChoices = {
  boards: readonly ClimbVideoBoard[];
  /** For a climber who names no board. Null when there is nothing to choose. */
  sizes?: readonly ClimbVideoWallSize[] | null;
  /** Null is "Don't show a board", or a size instead of one. Undefined until there is an answer. */
  chosenUuid: string | null | undefined;
  chosenSizeId?: number | null;
  list: 'ready' | 'loading' | 'failed';
  onPick: (uuid: string | null) => void;
  onPickSize: (wallSizeId: number) => void;
  /** What they said, to give to `onAnswer` when a later answer is taken back. */
  answer: BoardAnswer;
  onAnswer: (answer: BoardAnswer) => void;
  onAskAgain: () => void;
};

/**
 * The board that a new video names: a good guess until the climber says otherwise. `tickUuid` is the log it goes on,
 * and null for a new one: the guess follows it, and what they picked stays. `before` is what they said yes to when
 * they had this video open earlier: a board, a size, neither, or that it is open.
 */
export function useBoardToPost(
  target: VideoPostTarget,
  tickUuid: string | null,
  onPicked?: () => void,
  before?: Pick<PickedBoard, 'board' | 'wallSize' | 'isLeftOpen'>,
): BoardToPost {
  const { climb, layoutId, isFromLog = false } = target;
  const { boardName } = climb;
  const atHand = useBoardsAtHand(target);
  /** Null until they picked. */
  const [picked, setPicked] = useState<PickedBoard | null>(before ?? null);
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

  // The list of sizes comes with the answer. One that is not in it any more says nothing, so then it is open again.
  // Until then the one they said is all there is of it.
  const theirSize = picked?.wallSize ?? null;
  const sizes = useMemo(() => {
    const known = theirSize ? [theirSize] : null;
    return choices ? (choices.wallSizes ?? null) : known;
  }, [choices, theirSize]);
  const isSizeGone = theirSize !== null && choices !== null && !sizes?.some(({ id }) => id === theirSize.id);
  const wallSize = isSizeGone ? null : theirSize;
  const hadSize = theirSize !== null || !!picked?.hadSize;

  const pick = useCallback(
    (uuid: string | null) => {
      setPicked({ board: boards.find((each) => each.uuid === uuid) ?? null, wallSize: null, tickUuid, hadSize });
      onPicked?.();
    },
    [boards, tickUuid, hadSize, onPicked],
  );
  const pickSize = useCallback(
    (wallSizeId: number) => {
      const size = sizes?.find(({ id }) => id === wallSizeId);
      if (size) {
        setPicked({ board: null, wallSize: size, tickUuid });
        onPicked?.();
      }
    },
    [sizes, tickUuid, onPicked],
  );
  const answer = useCallback(
    (given: BoardAnswer) => {
      setPicked(given && { ...given, hadSize: given.hadSize || hadSize });
      onPicked?.();
    },
    [hadSize, onPicked],
  );
  const chosenUuid = () => {
    if (isSizeGone || picked?.isLeftOpen) {
      return undefined;
    }
    return picked ? (theirs?.uuid ?? null) : board?.uuid;
  };
  const list = () => {
    if (choices) {
      return 'ready';
    }
    return hasFailed ? 'failed' : 'loading';
  };
  const isLeftOpen = !!picked?.isLeftOpen;
  const hasChoices = boards.length > 0 || !!sizes?.length || hadSize;
  return {
    board,
    wallSize,
    boardName,
    layoutId,
    list: list(),
    // Without a choice it is still open while the server can come up with one.
    isOpen: chosenUuid() === undefined && (hasChoices || choices === null),
    isLeftOpen,
    choices: hasChoices
      ? {
          boards,
          sizes,
          chosenUuid: chosenUuid(),
          chosenSizeId: wallSize?.id ?? null,
          list: list(),
          onPick: pick,
          onPickSize: pickSize,
          answer: picked,
          onAnswer: answer,
          onAskAgain: () => void askAgain(),
        }
      : null,
  };
}
