// Acting on a finding, for ArrivalRuntime. Registers what arrival-actions.ts hands
// out, keeps the session and the board link current for the checks right before a
// write, and takes the Undo back once it no longer fits.

import { useCallback, useEffect, useRef } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { gymArrivalAsked, gymArrivalAutoSwitched, gymArrivalUndone } from '@boardsesh/analytics';
import { openHomeBoardSwitcher } from '../../components/home/board-switcher/home-board-switcher-store';
import { getSetting } from '../../settings';
import { track } from '../analytics';
import { useAdoptFoundBoard } from '../board-discovery/use-adopt-found-board';
import { reportError } from '../error-reporting';
import { useActiveBoard, useReadActiveBoard, useSetActiveBoard } from '../graphql/use-active-board';
import { applyArrivalBoard } from './apply-arrival';
import { registerArrivalPerformer, type ArrivalActed } from './arrival-actions';
import {
  getArrival,
  isBoundByArrival,
  markBoundByArrival,
  noteArrivalUndone,
  noteExplicitBoardPick,
  withdrawArrival,
  type Arrival,
} from './arrival-store';
import { clearArrivalUndo, offerArrivalUndo, takeArrivalUndo, useArrivalUndo } from './arrival-undo';
import type { ArrivalInputs } from './arrival-decision';

const NOTHING: ArrivalActed = { kind: 'nothing' };

export function useArrivalActions(
  userId: string,
  { session, link }: Pick<ArrivalInputs, 'session' | 'link'>,
): { undo: () => Promise<boolean> } {
  const { data: activeBoard } = useActiveBoard();
  const readActiveBoard = useReadActiveBoard();
  const setActiveBoard = useSetActiveBoard();
  // As in Home's board sheet: followed, and no question about a download. Quiet, because it comes after Undo is over.
  const adoptFoundBoard = useAdoptFoundBoard({ offerOffline: false, quiet: true });
  // A climber is never moved in a session, while a stored one may still come back,
  // or with a board link up or on its way.
  const isFree = session === 'none' && link === 'none';
  const latest = useRef({ isFree, setActiveBoard, adoptFoundBoard });
  latest.current = { isFree, setActiveBoard, adoptFoundBoard };

  useEffect(() => {
    const isFreeNow = () => latest.current.isFree;

    const findingToActOn = () => {
      const arrival = getArrival(userId);
      const isActionable = arrival !== null && arrival.settled && arrival.outcome !== 'card';
      return isActionable && isFreeNow() && getSetting('switchBoardsAtGyms') ? arrival : null;
    };

    const switchTo = async (arrival: Arrival, board: UserBoard, isAutomatic: boolean): Promise<boolean> => {
      const previous = readActiveBoard();
      const wasPreviousBound = isBoundByArrival(userId, previous?.uuid ?? null);
      const isStillFound = () => {
        const current = findingToActOn();
        return current?.outcome === 'switch' && current.board.uuid === board.uuid;
      };
      const unmark = isAutomatic ? markBoundByArrival({ userId, board }) : null;
      let hasSwitched = false;
      try {
        hasSwitched = await applyArrivalBoard({
          board,
          mayWrite: isAutomatic ? isStillFound : isFreeNow,
          write: latest.current.setActiveBoard,
        });
      } catch (error: unknown) {
        reportError(error);
      }
      if (!hasSwitched) {
        unmark?.();
        return false;
      }
      if (isAutomatic) {
        withdrawArrival();
      } else {
        noteExplicitBoardPick(board);
      }
      // A board they took goes to Your boards, like a pick in Home's sheet, but only once Undo is over:
      // Undo would leave it there.
      const onKept = isAutomatic ? undefined : () => void latest.current.adoptFoundBoard(board);
      if (previous === null) {
        onKept?.();
      } else {
        const { place, evidence } = arrival;
        offerArrivalUndo({ userId, board, previous, wasPreviousBound, place, evidence, isAutomatic, onKept });
      }
      return true;
    };

    return registerArrivalPerformer({
      findingToActOn,
      // A card can outlast its finding, and then the account it was found for.
      take: async (arrival, board) => arrival.userId === userId && switchTo(arrival, board, false),
      act: async (arrival, host) => {
        if (arrival.outcome === 'switch') {
          const { board } = arrival;
          if (!(await switchTo(arrival, board, true))) {
            return NOTHING;
          }
          const event = gymArrivalAutoSwitched(arrival);
          track(event.name, event.properties);
          return { kind: 'switched', board };
        }
        const anchor = readActiveBoard();
        if (arrival.outcome !== 'ask' || anchor === null) {
          return NOTHING;
        }
        openHomeBoardSwitcher(anchor, { arrival, host });
        const event = gymArrivalAsked(arrival);
        track(event.name, event.properties);
        return { kind: 'asked' };
      },
    });
  }, [userId, readActiveBoard]);

  // The offer goes with the board it is about: with a session or a link, and once
  // the climber is on another board. React Query tells of a switch a moment after
  // it is made, so the board has to have been seen first.
  const offer = useArrivalUndo();
  const seenNonce = useRef<number | null>(null);
  const activeUuid = activeBoard?.uuid;
  useEffect(() => {
    if (offer === null) {
      return;
    }
    if (activeUuid === offer.board.uuid) {
      seenNonce.current = offer.nonce;
    }
    const hasMovedOn = seenNonce.current === offer.nonce && activeUuid !== offer.board.uuid;
    if (!isFree || hasMovedOn) {
      clearArrivalUndo();
    }
  }, [offer, isFree, activeUuid]);
  useEffect(() => () => void takeArrivalUndo(), []);

  const undo = useCallback(async () => {
    const taken = latest.current.isFree ? takeArrivalUndo() : null;
    if (taken === null) {
      return false;
    }
    const { board, previous, place, evidence, isAutomatic, wasPreviousBound } = taken;
    // First, so the scan that is still running can't switch them straight back.
    noteArrivalUndone({ userId, place, board, boundBefore: wasPreviousBound ? previous.uuid : null });
    const event = gymArrivalUndone({ evidence, automatic: isAutomatic });
    track(event.name, event.properties);
    let isBack = false;
    try {
      // `previous` carries the angle it had, so nothing is looked up.
      isBack = await latest.current.setActiveBoard(previous, () => latest.current.isFree);
    } catch (error: unknown) {
      reportError(error);
    }
    if (!isBack && isAutomatic && readActiveBoard()?.uuid === board.uuid) {
      // They are still on a board they never chose.
      markBoundByArrival({ userId, board });
    }
    return isBack;
  }, [userId, readActiveBoard]);
  return { undo };
}
