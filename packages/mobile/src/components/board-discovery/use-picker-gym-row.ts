import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { UserBoard } from '@boardsesh/shared-schema';
import { loadedRowBoards, readPickerGymRow, type PickerGymRowParams } from '../../lib/boards/picker-gym-row-params';
import { useRememberedBoardAngles } from '../../lib/boards/use-remembered-board-angles';
import { useGymBoards } from '../../lib/graphql/hooks';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { gymBoardCovers, inShownOrder, type GymBoardCover } from './gym-board-covers';

/** Above this text size a name under a cover is a letter or two a line. Rows list the boards then. */
const LARGEST_FONT_SCALE = 1.4;

export type PickerGymRow = {
  gymUuid: string;
  /** Null until a board that names it is known. */
  gymName: string | null;
  covers: GymBoardCover[];
  /** The gym's list is still out: more boards may join at the end. */
  isLoading: boolean;
  /** Keep the height it has while loading, as a finger may be on its way to what is under it. */
  holdsHeight: boolean;
  /** Under each other, for large text. */
  isStacked: boolean;
  /** "Which board?", by its id, when this row has a board it is about. Null in every other opening. */
  question: string | null;
  /** The rest of the picker leaves these out, so a board shows once. */
  boardUuids: ReadonlySet<string>;
};

/** A board that fits can be listed at the gym next door, so this gym's own say its name first. */
function gymNameOf(covers: readonly GymBoardCover[], gymUuid: string): string | null {
  const named = covers.map(({ board }) => board).filter(({ gymName }) => gymName?.trim());
  return (named.find((board) => board.gymUuid === gymUuid) ?? named[0])?.gymName?.trim() ?? null;
}

/**
 * The picker's first row, when what opened it asked for one (`picker-gym-row-params.ts`): the gym's boards side by
 * side. Null when nobody did, when the gym has one board, and where the picker can't ask the gym (`showsTop`). A picker
 * that asks "Which board?" has the row for one board and for large text too: there it is what the climber has to answer.
 * Its opener has the boards, so it shows from the first frame, before the climber's own are in and when those can't be had.
 *
 * It sits above the scan's section, so nothing that answers late can move it. Its own late answer adds boards at the
 * end. When that answer is that there are no more, the row goes, but only while the picker is untouched: after a touch
 * it stays, with the one board in it (`NearbyReservedSlot` has the same rule). A row that first has something to show
 * after a touch, as when the gym was not known before, is left out of this visit. No board changes places once shown.
 */
export function usePickerGymRow({
  showsTop,
  canAsk,
  activeBoard,
  ownBoards,
  isMyBoardsLoading,
  touched,
}: {
  showsTop: boolean;
  /** As `showsTop`, for a picker that asks "Which board?": signed in, with a signal. */
  canAsk: boolean;
  activeBoard: UserBoard | null;
  ownBoards: readonly UserBoard[];
  /** Until the own boards loaded, or could not be, the picker shows a spinner and the order is not settled. One that
   * asks "Which board?" shows its row meanwhile. */
  isMyBoardsLoading: boolean;
  touched: RefObject<boolean>;
}): PickerGymRow | null {
  const { rowGym, rowBoards, rowAsks } = useLocalSearchParams<PickerGymRowParams>();
  const fontScale = useWindowDimensions().fontScale;
  const request = useMemo(() => readPickerGymRow({ rowGym, rowBoards, rowAsks }), [rowGym, rowBoards, rowAsks]);
  const loadedBoards = useMemo(() => loadedRowBoards(request?.leadUuids ?? []), [request]);
  const question = request?.question;
  const asks = question !== undefined;
  const isLargeText = fontScale > LARGEST_FONT_SCALE;
  const isWanted = request !== null && (asks ? canAsk : showsTop && !isLargeText);
  const gymUuid = useMemo(() => {
    if (!isWanted) {
      return null;
    }
    const gymOf = (uuid: string) =>
      [...ownBoards, ...(activeBoard ? [activeBoard] : [])].find((board) => board.uuid === uuid)?.gymUuid;
    return request.gymUuid ?? request.leadUuids.map(gymOf).find(Boolean) ?? null;
  }, [isWanted, request, ownBoards, activeBoard]);

  const { data: gymBoards, isLoading, isPlaceholderData, isFetching } = useGymBoards(gymUuid);
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const rememberedAngles = useRememberedBoardAngles(isWanted);
  const isWaiting = gymUuid !== null && (isLoading || (isPlaceholderData && isFetching));

  // Decided when the answer lands, before it paints.
  const [staysPut, setStaysPut] = useState(false);
  const wasWaiting = useRef(isWaiting);
  useLayoutEffect(() => {
    if (wasWaiting.current && !isWaiting) {
      setStaysPut(touched.current);
    }
    wasWaiting.current = isWaiting;
  }, [isWaiting, touched]);

  const shownUuids = useRef<readonly string[]>([]);
  const row = useMemo(() => {
    if (gymUuid === null || request === null) {
      return null;
    }
    const covers = inShownOrder(
      gymBoardCovers({
        gymUuid,
        leadUuids: request.leadUuids,
        activeBoard,
        ownBoards,
        gymBoards: [...loadedBoards, ...(gymBoards ?? [])].filter((board) => isBoardConfigVisible(board)),
        rememberedAngles,
      }),
      shownUuids.current,
    );
    const holdsHeight = isWaiting || staysPut;
    if (covers.length < (asks ? 1 : 2) && !holdsHeight) {
      return null;
    }
    return {
      gymUuid,
      gymName: gymNameOf(covers, gymUuid),
      covers,
      isLoading: isWaiting,
      holdsHeight,
      isStacked: isLargeText,
      question: question && covers.some(({ board }) => request.leadUuids.includes(board.uuid)) ? question : null,
      boardUuids: new Set(covers.map(({ board }) => board.uuid)),
    };
  }, [
    gymUuid,
    request,
    question,
    asks,
    isLargeText,
    activeBoard,
    ownBoards,
    loadedBoards,
    gymBoards,
    isBoardConfigVisible,
    rememberedAngles,
    isWaiting,
    staysPut,
  ]);

  // Decided before it paints too: after a touch a row that was there stays, and one that was not is left out.
  const hasRow = row !== null;
  const [isShown, setIsShown] = useState(hasRow);
  useLayoutEffect(() => {
    setIsShown((wasShown) => (touched.current ? wasShown : hasRow));
  }, [hasRow, touched]);
  const shownRow = isShown ? row : null;
  useLayoutEffect(() => {
    if (shownRow && (asks || !isMyBoardsLoading)) {
      shownUuids.current = shownRow.covers.map(({ board }) => board.uuid);
    }
  }, [shownRow, asks, isMyBoardsLoading]);
  return shownRow;
}
