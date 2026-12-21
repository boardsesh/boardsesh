import { useMemo } from 'react';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useBoardCompWatch } from '../../lib/comps/use-board-comp-watch';
import { useGymComps } from '../../lib/comps/use-gym-comps';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useAuth } from '../../providers/auth-provider';
import type { WallControlModel } from './wall-control';
import { resolveCompWallGate, resolveCompWallViewer, withCompWallControl } from './wall-control-comp';

/**
 * The player's wall button with the comp rule applied (`withCompWallControl`):
 * "Comp on this board" while a category of a comp on the active board is live
 * and this climber is neither its staff nor lighting the board. `model` comes
 * back unchanged (the same object) whenever the rule doesn't apply, so a
 * memoised bar doesn't re-render for it.
 *
 * Reads nothing while the `gym-comps` flag is off. With it on, one cached
 * `boardUpcomingComp` read per board a minute; the live stream only on comp
 * day; the gym's comp list (for the viewer's role) only while a category is
 * live.
 */
export function useCompWallControl(model: WallControlModel, lightingDevice: boolean): WallControlModel {
  const enabled = useGymCompsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const boardUuid = enabled ? (activeBoard?.uuid ?? null) : null;
  const { snapshot } = useBoardCompWatch(boardUuid, { enabled });
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const categoryLive = snapshot?.phase === 'live';
  const rolesWanted = enabled && categoryLive && isAuthenticated;
  const rolesQuery = useGymComps(snapshot?.comp.gymUuid ?? null, { enabled: rolesWanted });
  const rolesSettled = rolesWanted && !rolesQuery.isLoading && !(rolesQuery.error && rolesQuery.comps.length === 0);
  const gymComps = rolesSettled ? rolesQuery.comps : undefined;
  const gate = useMemo(
    () =>
      resolveCompWallGate({
        flagEnabled: enabled,
        boardUuid,
        snapshot,
        lightingDevice,
        viewer: resolveCompWallViewer({
          authLoading,
          isAuthenticated,
          viewerUserId,
          gymComps,
          compUuid: snapshot?.comp.uuid ?? null,
        }),
      }),
    [enabled, boardUuid, snapshot, lightingDevice, authLoading, isAuthenticated, viewerUserId, gymComps],
  );
  return useMemo(() => withCompWallControl(model, gate), [model, gate]);
}
