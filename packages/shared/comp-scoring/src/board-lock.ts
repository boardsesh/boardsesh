import type { Comp, CompCategory, CompStaff } from './types';

export interface BoardLockComp extends Pick<Comp, 'gymId' | 'boardId'> {
  staff: readonly Pick<CompStaff, 'userId'>[];
  categories: readonly Pick<CompCategory, 'status'>[];
}

export interface BoardLockViewer {
  userId: string;
  /** Gyms where the viewer is owner, admin or editor: hosts of every comp there without a staff row. */
  hostGymIds: readonly string[];
}

/** Host or judge of this comp, by a staff row or by a gym role. */
export function isCompStaff(comp: BoardLockComp, viewer: BoardLockViewer | null): boolean {
  if (!viewer) {
    return false;
  }
  return viewer.hostGymIds.includes(comp.gymId) || comp.staff.some((member) => member.userId === viewer.userId);
}

/**
 * True while a category of a comp on this board is `live` and the viewer is not
 * that comp's staff. `paused` frees the board. Signed-out viewers pass null.
 * This is an app rule: other apps and older binaries can still connect.
 */
export function isBoardLockedForViewer(
  boardId: string,
  comps: readonly BoardLockComp[],
  viewer: BoardLockViewer | null,
): boolean {
  return comps.some(
    (comp) =>
      comp.boardId === boardId &&
      comp.categories.some((category) => category.status === 'live') &&
      !isCompStaff(comp, viewer),
  );
}
