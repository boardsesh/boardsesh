import { getBoardCapabilities } from '@boardsesh/board-config';
import { DEFAULT_CLIMB_FILTER_STATE, mergeBoardFilters, toClimbSearchInput } from '@boardsesh/climb-filters';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import type { SearchedBoard } from './searched-boards';

export const PAGE_SIZE = 20;
/** The Climbs list hides routes until somebody asks for them. A video can be of one. */
const EVERY_KIND = { ...DEFAULT_CLIMB_FILTER_STATE, routes: true };

/** What to ask for a page of the climbs with this name, with the holds that are marked, or both. */
export function boardSearch({ config, holds }: SearchedBoard, name: string, page: number): ClimbSearchInput {
  // Every climb of such a board has one angle. A name finds them all, and holds only do when that is asked for.
  const includeOtherAngles = holds !== undefined && getBoardCapabilities(config.boardName).angleBoundClimbs;
  return mergeBoardFilters(
    toClimbSearchInput({ ...EVERY_KIND, includeOtherAngles }, config, { page, pageSize: PAGE_SIZE }, { name }),
    { holdsFilter: holds },
  );
}
