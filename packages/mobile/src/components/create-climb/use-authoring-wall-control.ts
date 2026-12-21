import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { SavedClimbSnapshot } from '@boardsesh/create-climb-react';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import {
  useOptionalQuantumBluetoothActions,
  useOptionalQuantumBluetoothState,
} from '../../providers/quantum-bluetooth-context';
import { useToast } from '../../providers/toast-provider';
import { trackBoardConnectTapped } from '../../lib/analytics-board-connect';
import { useBleFrameWriter } from '../../lib/ble/use-ble-frame-writer';
import type { PlayDrawerLightbulbPressAction } from '../play-drawer/lightbulb-control';
import { holdBoardForComp } from '../../lib/comps/comp-board-hold';

type AuthoringBoard = { boardName: BoardName; layoutId: number; sizeId: number };

type AuthoringWallControlOptions = {
  board: AuthoringBoard;
  savedClimb: SavedClimbSnapshot | null;
  savedTargetCurrent: boolean;
  saveInFlightRef: { readonly current: boolean };
  isValid: boolean;
  prepareClimb: () => Climb | null;
  commitClimb: (climb: Climb) => void;
  editSizeMismatch: boolean;
  handedOff: boolean;
  holdsJson: string;
  currentFrameBleString: () => string;
  playback: { isPlaying: boolean; currentFrameString: string | null };
  draftKey: string;
};

/**
 * Owns authoring transport policy. The editor supplies snapshots and queue
 * hand-off; this adapter decides whether the wall previews frames or requires
 * a saved route followed by an explicit controller-slot choice.
 */
export function useAuthoringWallControl(options: AuthoringWallControlOptions) {
  const {
    board,
    savedClimb,
    savedTargetCurrent,
    saveInFlightRef,
    isValid,
    prepareClimb,
    commitClimb,
    editSizeMismatch,
    handedOff,
    holdsJson,
    currentFrameBleString,
    playback,
    draftKey,
  } = options;
  const bluetooth = useOptionalBluetoothContext();
  const quantum = useOptionalQuantumBluetoothState();
  const quantumActions = useOptionalQuantumBluetoothActions();
  const { showToast } = useToast();
  const { t } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  const explicitSlots = quantum?.status !== undefined && quantum.status !== 'inactive';
  const wallMatchesEditor =
    (board.boardName !== 'woods' && board.boardName !== 'spray') ||
    (bluetooth?.boardName === board.boardName &&
      bluetooth.layoutId === board.layoutId &&
      bluetooth.sizeId === board.sizeId);
  const connected = explicitSlots
    ? quantum.status === 'connected'
    : Boolean(bluetooth?.isConnected || (bluetooth?.boardName === 'spray' && bluetooth.canDriveWall)) &&
      wallMatchesEditor;
  const available = explicitSlots ? quantum.isAvailable !== false : bluetooth !== null;
  const pending = explicitSlots ? quantum.status === 'connecting' : (bluetooth?.loading ?? false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [controlClimbTarget, setControlClimbTarget] = useState<Climb | null>(null);

  const savedRouteReady = Boolean(savedClimb?.controllerRouteUuid && savedTargetCurrent);
  /** `quiet` skips the toast: a connect that also puts the climb up says nothing about it. */
  const ensureCanSetActive = useCallback(
    (quiet = false) => {
      if (board.boardName === 'quantum' && (!savedRouteReady || saveInFlightRef.current)) {
        if (!quiet) {
          showToast(tCommon('lightControl.quantum.saveFirst'), 'info');
        }
        return false;
      }
      if (board.boardName === 'spray' && !savedClimb) {
        if (!quiet) {
          showToast(t('mobile.create.save.beforeLogging'), 'info');
        }
        return false;
      }
      return true;
    },
    [board.boardName, savedRouteReady, saveInFlightRef, savedClimb, showToast, tCommon, t],
  );

  const reassertWall = bluetooth?.reassertWall;
  const setActive = useCallback(
    ({ quiet = false }: { quiet?: boolean } = {}) => {
      if (!ensureCanSetActive(quiet)) {
        return;
      }
      const climb = prepareClimb();
      if (!climb) {
        return;
      }
      commitClimb(climb);
      // The live preview wrote the wall OUTSIDE the auto-sender (one frame, a
      // mid-edit paint, a playback step). A press whose climb matches the last
      // one sent (Undo back to it, paint then unpaint, Play or Seek) would hit
      // the auto-sender's byte-identical dedup and leave the preview up under
      // Disconnect board. Force the write; layered controllers light through
      // their own sheet instead.
      if (connected && !explicitSlots) {
        reassertWall?.();
      }
    },
    [ensureCanSetActive, prepareClimb, commitClimb, connected, explicitSlots, reassertWall],
  );

  const resolvePressAction = (): PlayDrawerLightbulbPressAction => {
    if (explicitSlots) {
      return connected ? 'openControls' : 'connect';
    }
    if (bluetooth?.isConnected) {
      return 'disconnect';
    }
    if (board.boardName === 'spray') {
      return bluetooth?.virtualWallHeld ? 'releaseWall' : 'takeWall';
    }
    return 'connect';
  };
  const pressAction = resolvePressAction();
  /**
   * The bulb's tap, now the wall button's link half. Returns true only when it
   * started a connect to a board with lights, so the button can put the climb
   * up behind it.
   */
  const onPress = useCallback((): boolean => {
    if (!available || pending) {
      return false;
    }
    if (explicitSlots) {
      if (!quantumActions) {
        return false;
      }
      if (!connected) {
        if (!holdBoardForComp()) {
          void quantumActions.connect();
        }
        return false;
      }
      if (!ensureCanSetActive()) {
        return false;
      }
      const climb = prepareClimb();
      if (!climb) {
        return false;
      }
      commitClimb(climb);
      // The queue ignores same-UUID Set Active. Hold the exact saved editor
      // snapshot beside the sheet so an existing queue entry cannot retarget it.
      setControlClimbTarget(climb);
      setControlsVisible(true);
      return false;
    }
    if (!bluetooth) {
      return false;
    }
    if (!wallMatchesEditor || editSizeMismatch) {
      showToast(t('mobile.create.wallSizeMismatch'), 'info');
      return false;
    }
    if (bluetooth.isConnected) {
      void bluetooth.disconnect();
      return false;
    }
    if (board.boardName === 'spray') {
      if (bluetooth.virtualWallHeld) {
        bluetooth.releaseVirtualWall();
      } else if (!holdBoardForComp()) {
        bluetooth.takeVirtualWall();
      }
      return false;
    }
    // A comp holds the board (slice 7 of #8916): the Comp sheet, and no connect.
    if (holdBoardForComp()) {
      return false;
    }
    trackBoardConnectTapped({ surface: 'create_climb', boardName: bluetooth.boardName, reconnect: false });
    void bluetooth.connect(currentFrameBleString());
    return true;
  }, [
    available,
    pending,
    explicitSlots,
    quantumActions,
    connected,
    ensureCanSetActive,
    prepareClimb,
    commitClimb,
    bluetooth,
    wallMatchesEditor,
    editSizeMismatch,
    showToast,
    t,
    board.boardName,
    currentFrameBleString,
  ]);
  /**
   * The wall button's hold: the board sheet (Re-light, Turn off all lights,
   * Disconnect). The creator's sheet never lights the queue's climb
   * (`targetOnly`), so a layered controller's hold aims at the saved route,
   * as its tap does, and with no saved route yet offers only its removals and
   * Disconnect. Unlike the tap it puts nothing up.
   */
  const openControls = useCallback(() => {
    const routeReady = explicitSlots && savedRouteReady && !saveInFlightRef.current;
    setControlClimbTarget(routeReady ? prepareClimb() : null);
    setControlsVisible(true);
  }, [explicitSlots, savedRouteReady, saveInFlightRef, prepareClimb]);
  const closeControls = useCallback(() => {
    setControlsVisible(false);
    setControlClimbTarget(null);
  }, []);

  // Explicit-slot controllers never receive paint, playback or queue auto-writes.
  const previewsFrames = connected && !explicitSlots && !editSizeMismatch && !handedOff;
  const sendFramesRef = useRef(bluetooth?.sendFramesToBoard);
  sendFramesRef.current = bluetooth?.sendFramesToBoard;
  const invalidateWallState = bluetooth?.invalidateWallState;
  const invalidateWallStateRef = useRef(invalidateWallState);
  invalidateWallStateRef.current = invalidateWallState;
  useEffect(() => {
    if (!previewsFrames || playback.isPlaying) {
      return;
    }
    const handle = setTimeout(() => {
      invalidateWallStateRef.current?.();
      void sendFramesRef.current?.(currentFrameBleString());
    }, 250);
    return () => clearTimeout(handle);
  }, [holdsJson, previewsFrames, playback.isPlaying, currentFrameBleString]);
  /**
   * The sheet's Re-light. `reassertWall()` re-pushes the QUEUE's climb, which
   * is the editor's climb only once Put on board handed it off. While the
   * editor holds the live preview, Re-light re-sends that preview instead, so
   * it never paints the queue's route over the climb being edited. Returns
   * whether it wrote, so the sheet forgets a dark wall only when it relit it.
   * A wall the editor can't draw on says why, as the wall button does.
   */
  const armUndoWallChangeToast = bluetooth?.armUndoWallChangeToast;
  const relight = useCallback((): boolean => {
    if (!wallMatchesEditor || editSizeMismatch) {
      showToast(t('mobile.create.wallSizeMismatch'), 'info');
      return false;
    }
    if (handedOff) {
      if (!reassertWall) {
        return false;
      }
      armUndoWallChangeToast?.();
      reassertWall();
      return true;
    }
    if (!previewsFrames) {
      return false;
    }
    invalidateWallStateRef.current?.();
    void sendFramesRef.current?.((playback.isPlaying ? playback.currentFrameString : null) ?? currentFrameBleString());
    return true;
  }, [
    wallMatchesEditor,
    editSizeMismatch,
    showToast,
    t,
    handedOff,
    armUndoWallChangeToast,
    reassertWall,
    previewsFrames,
    playback.isPlaying,
    playback.currentFrameString,
    currentFrameBleString,
  ]);
  useBleFrameWriter({
    frame: playback.isPlaying && previewsFrames ? playback.currentFrameString : null,
    send: bluetooth?.sendFramesToBoard,
    mirrored: false,
    resetKey: draftKey,
    // Authoring bypasses the queue auto-sender, invalidating its remembered wall.
    onWrite: invalidateWallState,
  });

  return useMemo(
    () => ({
      available,
      connected,
      pending,
      pressAction,
      explicitSlots,
      hasClimb: isValid,
      onPress,
      setActive,
      controlsVisible,
      controlClimbTarget,
      openControls,
      closeControls,
      relight,
    }),
    [
      available,
      connected,
      pending,
      pressAction,
      explicitSlots,
      onPress,
      isValid,
      setActive,
      controlsVisible,
      controlClimbTarget,
      openControls,
      closeControls,
      relight,
    ],
  );
}

export type AuthoringWallControl = ReturnType<typeof useAuthoringWallControl>;
