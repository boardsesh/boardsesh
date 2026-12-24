import { toFlatFrames } from '@boardsesh/board-constants/hold-states';
import type { BoardName } from '@boardsesh/shared-schema';
import type { BoardRenderData } from '../board-details';

// The render data is shared across thumbnails and carousel slots. Drop the
// lookup with its source when that board leaves the geometry cache.
const mirrorMaps = new WeakMap<BoardRenderData, ReadonlyMap<number, number>>();

export function getMirrorHoldIds(geometry: BoardRenderData): ReadonlyMap<number, number> {
  const cached = mirrorMaps.get(geometry);
  if (cached) {
    return cached;
  }
  const pairs = new Map<number, number>();
  for (const { id, mirroredHoldId } of geometry.holdsData) {
    if (mirroredHoldId != null) {
      pairs.set(id, mirroredHoldId);
    }
  }
  mirrorMaps.set(geometry, pairs);
  return pairs;
}

/** Use the destination hold's own traced outline, including self-mirroring centre holds. */
export function displayFrames(
  frames: string,
  boardName: BoardName,
  mirrorHoldIds?: ReadonlyMap<number, number>,
): string {
  const flat = toFlatFrames(frames, boardName);
  if (!mirrorHoldIds) {
    return flat;
  }
  // After flattening, only placement IDs need replacing. Keep role codes,
  // order and unknown placements intact. Woods placement zero is valid.
  return flat.replace(/p(\d+)r/g, (token, id: string) => {
    const partner = mirrorHoldIds.get(Number(id));
    return partner === undefined ? token : `p${partner}r`;
  });
}
