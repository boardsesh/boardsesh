import { useMemo } from 'react';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useCompBoardHold, type CompBoardHoldEntry } from '../../lib/comps/comp-board-hold';
import { useLightingCompUuid } from '../../lib/comps/comp-lighting-device';
import { useBoardCompWatch } from '../../lib/comps/use-board-comp-watch';
import { useGymComps } from '../../lib/comps/use-gym-comps';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useAuth } from '../../providers/auth-provider';
import type { WallControlModel } from './wall-control';
import { resolveCompWallGate, resolveCompWallViewer, withCompWallControl } from './wall-control-comp';

/**
 * The comp rule for one board, worked out from what the app knows
 * (`resolveCompWallGate`). Only `CompBoardHoldRuntime` calls this, once per
 * watched board; every path that lights a board reads its answer through
 * `comp-board-hold`.
 *
 * Reads nothing while the `gym-comps` flag is off. With it on, one cached
 * `boardUpcomingComp` read per board a minute; the live stream only on comp
 * day; the gym's comp list (for the viewer's role) only while a category is
 * live. The viewer stays `pending` (never held) until that list has answered:
 * a read that is loading, parked offline or failed never makes staff a climber.
 * The phone a host marked to light this comp's board (slice 6's "This phone
 * lights the board", `useLightingCompUuid`) is never held, even when the role
 * read says that account is not staff.
 */
export function useCompBoardGate(boardUuid: string | null): CompBoardHoldEntry {
  const enabled = useGymCompsEnabled();
  const watchedBoard = enabled ? boardUuid : null;
  const { snapshot, settled: watchSettled, fresh } = useBoardCompWatch(watchedBoard, { enabled });
  const offline = useIsOffline();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const categoryLive = snapshot?.phase === 'live';
  const rolesWanted = enabled && categoryLive && isAuthenticated;
  const rolesQuery = useGymComps(snapshot?.comp.gymUuid ?? null, { enabled: rolesWanted });
  const gymComps = rolesWanted && rolesQuery.hasData ? rolesQuery.comps : undefined;
  const lightingCompUuid = useLightingCompUuid(enabled ? viewerUserId : null);
  const lightingDevice = lightingCompUuid !== null && lightingCompUuid === snapshot?.comp.uuid;
  const gate = useMemo(
    () =>
      resolveCompWallGate({
        flagEnabled: enabled,
        boardUuid: watchedBoard,
        snapshot,
        lightingDevice,
        offline,
        viewer: resolveCompWallViewer({
          authLoading,
          isAuthenticated,
          viewerUserId,
          gymComps,
          compUuid: snapshot?.comp.uuid ?? null,
        }),
      }),
    [enabled, watchedBoard, snapshot, lightingDevice, offline, authLoading, isAuthenticated, viewerUserId, gymComps],
  );
  const settled =
    watchedBoard === null || offline || (watchSettled && !authLoading && (!rolesWanted || rolesQuery.settled));
  return useMemo(() => ({ gate, settled, fresh }), [gate, settled, fresh]);
}

/**
 * The player's wall button with the comp rule applied (`withCompWallControl`):
 * "Comp on this board" while a category of a comp on the board the button
 * lights (`boardUuid`: the active board, or the board at this gym the climb on
 * screen is on) is live and this climber is neither its staff nor its lighting
 * device. `model` comes back unchanged (the same object) whenever the rule
 * doesn't apply, so a memoised bar doesn't re-render for it.
 */
export function useCompWallControl(model: WallControlModel, boardUuid: string | null): WallControlModel {
  const gate = useCompBoardHold(boardUuid);
  return useMemo(() => withCompWallControl(model, gate), [model, gate]);
}
