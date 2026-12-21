import { useEffect, useMemo, useRef } from 'react';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { ClimbQueueItem } from '@boardsesh/queue';
import { startDrive, type StartDriveInput } from '../../components/play-drawer/drive-runner';
import { exitDriveMode, getDriveMode, useDriveMode } from '../../components/play-drawer/drive-mode-store';
import { useLetsGo } from '../../components/play-drawer/board-lets-go-store';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import { useQueueActions, useQueueSessionId } from '../../providers/queue/queue-contexts';
import { climbToQueueItem } from '../climb-to-queue-item';
import { useActiveBoard } from '../graphql/use-active-board';
import {
  INITIAL_FOLLOWER,
  followerTarget,
  noteOwnDrive,
  noteTaken,
  stepFollower,
  type FollowedClimb,
  type FollowerMemory,
} from './comp-follower-machine';
import {
  getFollowerRetakeRequests,
  publishFollowerStatus,
  useFollowerRetakeRequests,
  useLightingCompUuid,
} from './comp-lighting-device';
import { useCompLive } from './use-comp-snapshots';

/** The comp climb as a queue item for the board on screen. */
export function followedClimbQueueItem(
  climb: FollowedClimb,
  board: Pick<UserBoard, 'boardType' | 'layoutId'>,
): ClimbQueueItem {
  const asClimb: Climb = {
    uuid: climb.climbUuid,
    boardType: board.boardType,
    layoutId: board.layoutId,
    setter_username: '',
    name: climb.name ?? '',
    frames: climb.frames,
    angle: climb.angle,
    ascensionist_count: 0,
    difficulty: climb.gradeLabel ?? '',
    quality_average: '0',
    stars: 0,
    difficulty_error: '0',
    mirrored: climb.mirrored,
    benchmark_difficulty: null,
  };
  return climbToQueueItem(asClimb);
}

/**
 * The lighting follower (comp-follower-machine.ts), on the phone a host marked
 * to light the board for a comp. Mounted once, at the app root, by
 * `CompRuntime`. Works only while the comp's board is the board on screen: the
 * queue and the Bluetooth link both belong to that board. It reuses the
 * player's own drive (`startDrive`) and connect path; it writes nothing to the
 * Bluetooth layer itself.
 */
export function useCompLightingFollower(enabled: boolean): void {
  const userId = useViewerUserId();
  const compUuid = useLightingCompUuid(enabled ? userId : null);
  const live = useCompLive(compUuid, { enabled: enabled && compUuid !== null });
  const snapshot = live.snapshot;
  const { data: activeBoard } = useActiveBoard();
  const bluetooth = useOptionalBluetoothContext();
  const { setCurrentClimb } = useQueueActions();
  const { sessionId } = useQueueSessionId();
  const drive = useDriveMode();
  const letsGo = useLetsGo();
  const retakeRequests = useFollowerRetakeRequests();

  const memory = useRef<FollowerMemory>(INITIAL_FOLLOWER);
  const seenRetakes = useRef(getFollowerRetakeRequests());
  const onCompBoard = Boolean(snapshot && activeBoard && activeBoard.uuid === snapshot.comp.boardUuid);
  const target = useMemo(() => followerTarget(snapshot), [snapshot]);
  const taken = (bluetooth?.wallHeldByOtherUser ?? false) || letsGo?.kind === 'taken' || letsGo?.kind === 'taken_named';

  // The effect reads these through a ref: they change identity often, and only
  // the inputs listed below should run a step.
  const io = useRef({ bluetooth, activeBoard, setCurrentClimb, sessionId });
  io.current = { bluetooth, activeBoard, setCurrentClimb, sessionId };

  useEffect(() => {
    const retake = retakeRequests !== seenRetakes.current;
    seenRetakes.current = retakeRequests;
    const step = stepFollower(memory.current, {
      enabled: enabled && compUuid !== null && onCompBoard && io.current.bluetooth !== null,
      target,
      driveStartedAt: drive?.startedAt ?? null,
      taken,
      retake,
    });
    memory.current = step.memory;
    const { bluetooth: ble, activeBoard: board } = io.current;
    // `tookBack`: this phone's connect just took the board, whatever presence still says.
    const driveInput = (connected: boolean, tookBack: boolean): StartDriveInput => ({
      model: { swipeAction: 'drive', holder: connected ? 'self' : null, state: connected ? 'lit' : 'connect' },
      wallHeldByOtherUser: !tookBack && (ble?.wallHeldByOtherUser ?? false),
      sessionId: io.current.sessionId,
      boardType: board?.boardType ?? null,
      startedBy: 'comp',
      committing: false,
      commit: () => true,
      connected,
      connect: () => ble?.connect() ?? Promise.resolve(false),
      relight: () => ble?.reassertWall({ carryToConnect: true }),
    });
    const start = (connected: boolean, tookBack = false) => {
      const outcome = startDrive(driveInput(connected, tookBack));
      if (outcome === 'held_by_crew') {
        memory.current = noteTaken(memory.current);
      } else if (outcome === 'started') {
        memory.current = noteOwnDrive(memory.current, getDriveMode()?.startedAt ?? null);
      }
    };
    for (const action of step.actions) {
      if (action.kind === 'show_climb' && board) {
        io.current.setCurrentClimb(followedClimbQueueItem(action.climb, board));
      } else if (action.kind === 'start_drive') {
        start(ble?.isConnected ?? false);
      } else if (action.kind === 'take_back' && ble) {
        // The existing connect path: on a board that takes the last phone to
        // connect, connecting is what takes it back.
        ble.connect().then(
          (connected) => {
            if (connected && !getDriveMode()) {
              start(true, true);
            }
          },
          // A connect that throws leaves the drive off: the card offers Light it.
          () => {},
        );
      } else if (action.kind === 'stop_drive') {
        exitDriveMode('stopped', { keepLink: true });
      }
    }
    publishFollowerStatus({ compUuid, phase: memory.current.phase });
  }, [enabled, compUuid, onCompBoard, target, drive?.startedAt, taken, retakeRequests]);

  // Unmounted (the flag went off): stop the drive this follower armed, if it is
  // still the one on, and say the follower is off.
  useEffect(
    () => () => {
      const own = memory.current.ownDriveStartedAt;
      if (own !== null && getDriveMode()?.startedAt === own) {
        exitDriveMode('stopped', { keepLink: true });
      }
      publishFollowerStatus({ compUuid: null, phase: 'off' });
    },
    [],
  );
}
