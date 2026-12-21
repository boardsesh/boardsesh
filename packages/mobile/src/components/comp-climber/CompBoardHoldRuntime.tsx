import { memo, useEffect, useRef, useState } from 'react';
import {
  clearCompBoardHold,
  publishCompBoardHold,
  setCompBoardHoldContext,
  useCompBoardRelease,
  useWatchedCompBoards,
} from '../../lib/comps/comp-board-hold';
import { requestCompSheet } from '../../lib/comps/comp-sheet-store';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import {
  useOptionalQuantumBluetoothActions,
  useOptionalQuantumBluetoothState,
} from '../../providers/quantum-bluetooth-context';
import { useCompBoardGate } from '../play-drawer/use-comp-wall-control';

/** One board's comp rule, published for every lighting path to read. */
const CompBoardHoldWatcher = memo(function CompBoardHoldWatcher({ boardUuid }: { boardUuid: string }) {
  const entry = useCompBoardGate(boardUuid);
  useEffect(() => {
    publishCompBoardHold(boardUuid, entry);
  }, [boardUuid, entry]);
  useEffect(() => () => clearCompBoardHold(boardUuid), [boardUuid]);
  return null;
});

/**
 * The board a hold belongs to: the active board when the hold began, kept until
 * it ends. Bluetooth, the wall with no lights and Quantum all follow the active
 * board, and the provider tears a link down when the active board changes; in
 * the render between, the link is still the old board's, and the new board's
 * comp is not its business.
 */
function useHoldBoard(holds: boolean, activeBoardUuid: string | null): string | null {
  const [holdBoard, setHoldBoard] = useState<string | null>(null);
  const next = holds ? (holdBoard ?? activeBoardUuid) : null;
  if (next !== holdBoard) {
    setHoldBoard(next);
  }
  return next;
}

/**
 * A comp holds the board this phone holds: a link (or a wall with no lights) a
 * climber took before the category went live. Its auto-sender would keep
 * writing every climb they move to, so the phone lets go, through the same
 * calls Disconnect and Release the wall make, and the Comp sheet says why.
 * Nothing here touches Bluetooth itself, and nothing here ever connects.
 *
 * Only on an answer that can be trusted (`useCompBoardRelease`): settled,
 * resting on a snapshot the stream sent since it last (re)subscribed, about the
 * board the link belongs to. Offline, a role read that is loading or failed, and
 * the comp's staff or lighting device never get a gate at all.
 *
 * Why this can't ping-pong: the app never brings a link back by itself, so
 * every new link is someone's attempt, and each is let go once (one disconnect
 * per false-to-true change of the hold; `disconnect()` coalesces repeats).
 * - Foreground return: `use-board-bluetooth` re-checks the native link, but
 *   after this deliberate teardown it adopts only a link the Live Activity
 *   bulb made (`adoptionSuppressedRef`).
 * - Link drop: nothing retries. A drop clears the link; native write-stall
 *   recovery ends at a deliberate disconnect, and the one GATT retry lives
 *   inside a single connect.
 * - Serial reconnect and the switch-board connect (`pendingAutoConnect`) run
 *   only from a press or Put on {board}, and those ask `holdBoardForComp` first.
 * - Quantum: no reconnect; `disconnect()` also cancels a connect in flight.
 * - `carryToConnect` only carries a re-light to a link a press brought up.
 * - The Live Activity: the Android notification asks `holdBoardForComp`. The
 *   iOS lock-screen Reconnect connects in Swift before JS runs, and a hang-up
 *   keeps that pairing for 10 minutes, so each of its taps lights the board
 *   once and is let go once here. Forgetting the pairing would need a change
 *   under `lib/ble`.
 * - CoreBluetooth restoring a link on relaunch is let go once per launch.
 * - Slice 6's lighting follower does connect and drive on its own, but only on
 *   the phone marked to light this comp, which never gets a gate.
 */
function CompBoardHoldRelease({ activeBoardUuid }: { activeBoardUuid: string | null }) {
  const bluetooth = useOptionalBluetoothContext();
  const quantumState = useOptionalQuantumBluetoothState();
  const quantumActions = useOptionalQuantumBluetoothActions();
  const linked = bluetooth?.isConnected ?? false;
  const wallHeld = bluetooth?.virtualWallHeld ?? false;
  const quantumLinked = quantumState?.status === 'connected';
  const holdBoard = useHoldBoard(linked || wallHeld || quantumLinked, activeBoardUuid);
  const releasingComp = useCompBoardRelease(holdBoard)?.compUuid ?? null;
  const latest = useRef({ bluetooth, quantumActions });
  latest.current = { bluetooth, quantumActions };
  // One sheet per letting go, however many renders the disconnect takes.
  const releasingRef = useRef(false);
  useEffect(() => {
    if (releasingComp === null || !(linked || wallHeld || quantumLinked)) {
      releasingRef.current = false;
      return;
    }
    const { bluetooth: link, quantumActions: quantum } = latest.current;
    if (linked) {
      void link?.disconnect();
    }
    if (wallHeld) {
      link?.releaseVirtualWall();
    }
    if (quantumLinked) {
      void quantum?.disconnect().catch(() => {});
    }
    if (!releasingRef.current) {
      releasingRef.current = true;
      requestCompSheet();
    }
  }, [releasingComp, linked, wallHeld, quantumLinked]);
  return null;
}

/**
 * Works out the comp rule once per watched board (the active board, and any a
 * caller asked for) and lets go of a link the comp holds. Mounted once, beside
 * the Bluetooth provider. Inert with the `gym-comps` flag off.
 */
export function CompBoardHoldRuntime() {
  const enabled = useGymCompsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const activeBoardUuid = activeBoard?.uuid ?? null;
  useEffect(() => {
    setCompBoardHoldContext({ flagEnabled: enabled, activeBoardUuid });
  }, [enabled, activeBoardUuid]);
  useEffect(() => () => setCompBoardHoldContext({ flagEnabled: false, activeBoardUuid: null }), []);
  const boards = useWatchedCompBoards();
  if (!enabled) {
    return null;
  }
  return (
    <>
      {boards.map((boardUuid) => (
        <CompBoardHoldWatcher key={boardUuid} boardUuid={boardUuid} />
      ))}
      <CompBoardHoldRelease activeBoardUuid={activeBoardUuid} />
    </>
  );
}
