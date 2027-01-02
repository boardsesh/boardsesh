import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { UserBoard } from '@boardsesh/shared-schema';
import { readPickerGymRow, type PickerGymRowParams } from '../../lib/boards/picker-gym-row-params';
import { useRememberedBoardAngles } from '../../lib/boards/use-remembered-board-angles';
import { useGymBoards } from '../../lib/graphql/hooks';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { gymBoardCovers, inShownOrder, type GymBoardCover } from './gym-board-covers';

/** Above this text size a name under a cover is a letter or two a line. At {gym}'s rows list the boards instead. */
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
  /** The rest of the picker leaves these out, so a board shows once. */
  boardUuids: ReadonlySet<string>;
};

/**
 * The picker's first row, when what opened it asked for one (`picker-gym-row-params.ts`): the gym's boards side by
 * side. Null when nobody did, when the gym has one board, and where the picker can't ask the gym (`showsTop`).
 *
 * It sits above the scan's section, so nothing that answers late can move it. Its own late answer adds boards at the
 * end. When that answer is that there are no more, the row goes, but only while the picker is untouched: after a touch
 * it stays, with the one board in it (`NearbyReservedSlot` has the same rule). A row that first has something to show
 * after a touch, as when the gym was not known before, is left out of this visit. No board changes places once shown.
 */
export function usePickerGymRow({
  showsTop,
  activeBoard,
  ownBoards,
  isMyBoardsLoading,
  touched,
}: {
  showsTop: boolean;
  activeBoard: UserBoard | null;
  ownBoards: readonly UserBoard[];
  /** Until the own boards loaded, or could not be, the picker shows a spinner and the order is not settled. */
  isMyBoardsLoading: boolean;
  touched: RefObject<boolean>;
}): PickerGymRow | null {
  const { rowGym, rowBoards } = useLocalSearchParams<PickerGymRowParams>();
  const fontScale = useWindowDimensions().fontScale;
  const request = useMemo(() => readPickerGymRow({ rowGym, rowBoards }), [rowGym, rowBoards]);
  const isWanted = request !== null && showsTop && fontScale <= LARGEST_FONT_SCALE;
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
        gymBoards: gymBoards?.filter((board) => isBoardConfigVisible(board)),
        rememberedAngles,
      }),
      shownUuids.current,
    );
    const holdsHeight = isWaiting || staysPut;
    if (covers.length < 2 && !holdsHeight) {
      return null;
    }
    return {
      gymUuid,
      gymName: covers.find(({ board }) => board.gymName?.trim())?.board.gymName?.trim() ?? null,
      covers,
      isLoading: isWaiting,
      holdsHeight,
      boardUuids: new Set(covers.map(({ board }) => board.uuid)),
    };
  }, [
    gymUuid,
    request,
    activeBoard,
    ownBoards,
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
    if (shownRow && !isMyBoardsLoading) {
      shownUuids.current = shownRow.covers.map(({ board }) => board.uuid);
    }
  }, [shownRow, isMyBoardsLoading]);
  return shownRow;
}
