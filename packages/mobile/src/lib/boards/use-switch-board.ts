// Hopping to another wall at the same gym.
//
// Deliberately NOT a new `source` on `useActivateBoard`. That hook is the
// *picker's* funnel: its whole shape is "persist, then leave" — it dismisses a
// modal back to a tab, arms the onboarding reveal, and takes a `returnTo`. A
// sibling hop must not navigate at all: the board sheet stays open, because
// after the switch the sheet is showing the other wall's "now on the wall",
// which is the answer the climber tapped for. Bolting this onto the picker's
// hook would make `returnTo` meaningless and `navigate` a no-op.
//
// This is the smaller primitive of the two. `useActivateBoard` could eventually
// be rewritten in terms of it; that is not this change.

import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { getActiveBoardWriteGeneration } from '../graphql/use-active-board';
import { usePickActiveBoard } from './use-pick-active-board';
import { useAdoptFoundBoard } from '../board-discovery/use-adopt-found-board';
import { resolveBoardAngle } from './board-angle-store';
import { boardUuidOrNull } from './board-identity';
import { hapticSelection } from '../haptics';
import { reportError } from '../error-reporting';
import { track } from '../analytics';
import { useToast } from '../../providers/toast-provider';

/**
 * Why the board changed — carried into analytics so a spike is attributable.
 * `connect_climb_board`: a connect on a climb from another board at this gym
 * moved to that board first (#7001). `move_to_wall_callout`: the player's
 * Switch board, to a board at this gym (the name predates the button, and
 * dashboards read it). `switch_board_button`: the same button, to one of the
 * climber's own boards in another building (#8510). `home_switcher`: a board in
 * the sheet under Home's board pill.
 */
export type BoardSwitchSource =
  | 'presence_sheet_sibling'
  | 'move_to_wall_callout'
  | 'connect_climb_board'
  | 'switch_board_button'
  | 'home_switcher';

export type SwitchBoardOutcome = 'switched' | 'noop' | 'failed';

export type SwitchBoardOptions = {
  /** Default for calls that don't name one. */
  source: BoardSwitchSource;
  /**
   * The board list came from on-device data rather than the network, so skip
   * adoption (a follow mutation plus a download confirm). Same reasoning as
   * `useActivateBoard`'s flag: with no usable connection the only thing adoption
   * can produce is a "Could not follow X" toast.
   */
  isLocalOnly?: boolean;
  /**
   * Runs after the board is bound. The drawer host clears its board-config
   * override here — a deliberate switch outranks a pinned foreign climb, and
   * leaving the override live would keep every drawer surface rendering the
   * board the climber just left.
   */
  onSwitched?: (board: UserBoard) => void;
  /**
   * Says that the switch failed, in the place of the toast. For a sheet that
   * stays open: a toast would be drawn behind it.
   */
  onFailed?: (board: UserBoard) => void;
  /**
   * Tell the party which wall we moved to. Injected rather than reached for:
   * the session mutation lives on the queue context, and a hook in `lib/` that
   * imports the queue provider both inverts the layering and drags a 2000-line
   * module into every test of this file.
   *
   * Not optional-by-accident — a solo climber passes nothing, and a caller
   * inside a session that forgets it leaves the room advertising the old wall.
   *
   * Only a move between two boards at one gym is told (#8510). A climber who
   * switches to their own board across town has left the crew's room, and
   * renaming the session's board would point everyone who joins later at a
   * wall in somebody's garage.
   */
  broadcastBoardPath?: (board: UserBoard) => void;
  /** Whether a BLE link is live, for analytics only. The teardown is automatic. */
  hasBleLink?: boolean;
  /** Whether the climber is in a party session, for analytics only. */
  inSession?: boolean;
};

/**
 * Returns `switchBoard(target)`.
 *
 * Nothing is invalidated on the way out, on purpose: every board-scoped query
 * key already carries the board, so the climb list, grades, logbook and
 * favourites all re-render on their new keys for free. Dropping
 * `['infiniteSearchClimbs']` here would be a prefix nuke that discards every
 * *other* board's warmed pages — turning a one-tap hop between two walls in one
 * room into a full reload each way, which is the exact cost this feature exists
 * to remove.
 *
 * The BLE link needs no handling here either: the connection identity includes
 * the board uuid, so the existing config-switch teardown fires on any real board
 * change, including two walls configured identically.
 */
export function useSwitchBoard({
  source,
  isLocalOnly = false,
  onSwitched,
  onFailed,
  broadcastBoardPath,
  hasBleLink = false,
  inSession = false,
}: SwitchBoardOptions) {
  const setActiveBoard = usePickActiveBoard();
  // Follow the wall, but never ask "Download X?" here. This runs from the play
  // drawer, often mid-session, and since #5654 every wall someone else built
  // counts as new to the climber, so the dialog would land on nearly every hop.
  // The `autoOfflineBoards` setting still downloads it.
  const adoptFoundBoard = useAdoptFoundBoard({ offerOffline: false });
  const { showToast } = useToast();
  const { t } = useTranslation('session');
  // Single-flight. The active-board write queue already resolves two racing
  // taps to the last one, but everything *after* the await — adoption, the
  // party broadcast, the board-art prewarm the climbs screen runs on a board
  // change — would otherwise run twice, once for a board the climber never
  // landed on.
  const switchInFlightRef = useRef(false);

  return useCallback(
    async (
      target: UserBoard,
      currentBoard: UserBoard | null,
      // One hook instance serves both the sheet's rows and the play drawer's
      // "move to that board" card. Without this the callout reported itself as a
      // sheet tap and the two were indistinguishable in the event log — which is
      // the one thing the events exist to tell apart.
      callSource: BoardSwitchSource = source,
    ): Promise<SwitchBoardOutcome> => {
      // A "switch" to the board you are already on must not report success: the
      // prompt that sent you here would clear as though something happened, and
      // nothing did.
      if (currentBoard && target.uuid === currentBoard.uuid) {
        return 'noop';
      }
      if (switchInFlightRef.current) {
        return 'noop';
      }
      switchInFlightRef.current = true;
      // The board being left, for both events: a swap is only attributable when
      // it says where the climber came from as well as where they went.
      const fromBoardUuid = boardUuidOrNull(currentBoard?.uuid) ?? undefined;
      const sameGym = currentBoard?.gymUuid != null && currentBoard.gymUuid === target.gymUuid;

      try {
        hapticSelection();

        // The angle belongs to the wall being adopted, never to the one being
        // left. Carrying the current angle across is how a climber ends up
        // "on" a fixed-angle spray wall at 40°.
        const selectionGeneration = getActiveBoardWriteGeneration();
        const angle = await resolveBoardAngle(target);

        // Success says nothing: the surface the climber tapped from visibly
        // becomes the other board. A failure has nothing to show, so it says so
        // — otherwise the tap reads as ignored and they tap again.
        const reportFailure = (reason: 'write_failed' | 'superseded'): SwitchBoardOutcome => {
          track(SHARED_EVENTS.BoardSwapFailed, { source: callSource, fromBoardUuid, toBoardUuid: target.uuid, reason });
          if (onFailed) {
            onFailed(target);
          } else {
            showToast(t('mobile.boardPresence.gymWalls.switchFailed', { board: target.name }), 'error');
          }
          return 'failed';
        };

        // Resolving the remembered angle can wait for pending storage writes.
        // A board picked or cleared during that wait owns the newer intent.
        if (selectionGeneration !== getActiveBoardWriteGeneration()) {
          return reportFailure('superseded');
        }

        let accepted: boolean;
        try {
          accepted = await setActiveBoard({ ...target, angle });
        } catch (error: unknown) {
          reportError(error);
          return reportFailure('write_failed');
        }
        // A newer write took over before this one committed (a crew roster's
        // angle-follow, a credential change). The board never changed, so the
        // crew must not hear about it and a connect waiting on it must not wait.
        if (!accepted) {
          return reportFailure('superseded');
        }

        onSwitched?.(target);

        track(SHARED_EVENTS.BoardSwapCompleted, {
          source: callSource,
          fromBoardUuid,
          toBoardUuid: target.uuid,
          sameGym,
          sameConfig:
            currentBoard != null &&
            currentBoard.boardType === target.boardType &&
            currentBoard.layoutId === target.layoutId &&
            currentBoard.sizeId === target.sizeId &&
            currentBoard.setIds === target.setIds,
          hadBleLink: hasBleLink,
          inSession,
        });

        // Peers keep whatever wall the session was created on unless we say
        // otherwise, so a silent switch leaves the crew lighting the wall the
        // climber just walked away from. A board in another building is never
        // the crew's (see `broadcastBoardPath`).
        if (sameGym) {
          broadcastBoardPath?.({ ...target, angle });
        }

        if (!isLocalOnly) {
          void adoptFoundBoard({ ...target, angle });
        }

        return 'switched';
      } finally {
        switchInFlightRef.current = false;
      }
    },
    [
      setActiveBoard,
      adoptFoundBoard,
      showToast,
      t,
      onSwitched,
      onFailed,
      broadcastBoardPath,
      source,
      isLocalOnly,
      hasBleLink,
      inSession,
    ],
  );
}
