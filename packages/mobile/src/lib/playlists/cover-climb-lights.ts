import { convertLitUpHoldsStringToMap } from '@boardsesh/board-constants/hold-states';
import type { CoverLight } from '../../components/playlist/playlist-grade-cover-layout';
import { getBoardRenderData } from '../board-details';
import { parseSetIds } from '../board-presence/parse-set-ids';
import type { PlaylistCoverRender } from './playlist-cover-board';

const CACHE_LIMIT = 200;
const lightsCache = new Map<string, readonly CoverLight[] | null>();

/**
 * A cover climb's lit holds on the board it draws on, each as a share of the
 * board's width and height, so a grade cover can keep them in view on its tilted
 * plate. Every frame's holds count. Null when the board's holds are not on the
 * phone (a spray wall not yet registered) or the climb lights nothing on it.
 * Memoized per climb and board: covers scroll past the same climbs again.
 *
 * Not React, and it doesn't subscribe to the spray registry: its one caller,
 * the grade cover, asks only once `useCoverBoardReady` (which subscribes) says
 * the board is here.
 */
export function coverClimbLights(render: PlaylistCoverRender): readonly CoverLight[] | null {
  const key = `${render.climbUuid}|${render.boardName}|${render.layoutId}|${render.sizeId}|${render.setIds}|${render.frames}`;
  const cached = lightsCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const data = getBoardRenderData({
    boardName: render.boardName,
    layoutId: render.layoutId,
    sizeId: render.sizeId,
    setIds: parseSetIds(render.setIds),
  });
  let lights: CoverLight[] | null = null;
  if (data && data.boardWidth > 0 && data.boardHeight > 0) {
    const holdsById = new Map(data.holdsData.map((hold) => [hold.id, hold]));
    const seen = new Set<number>();
    const found: CoverLight[] = [];
    for (const frame of Object.values(convertLitUpHoldsStringToMap(render.frames, render.boardName))) {
      for (const holdId of Object.keys(frame)) {
        const hold = holdsById.get(Number(holdId));
        if (!hold || seen.has(hold.id)) {
          continue;
        }
        seen.add(hold.id);
        found.push({ u: hold.cx / data.boardWidth, v: hold.cy / data.boardHeight, r: hold.r / data.boardWidth });
      }
    }
    lights = found.length > 0 ? found : null;
  }
  // A board whose holds are not here yet isn't remembered: once its wall lands,
  // the next cover to ask reads the holds.
  if (!data) {
    return null;
  }
  if (lightsCache.size >= CACHE_LIMIT) {
    const oldest = lightsCache.keys().next().value;
    if (oldest !== undefined) {
      lightsCache.delete(oldest);
    }
  }
  lightsCache.set(key, lights);
  return lights;
}
