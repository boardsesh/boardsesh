import { supportsPublicClimbLinks } from '@boardsesh/board-config';
import { isBoardConfigReleased } from '@boardsesh/board-config/visibility';
import { buildInstagramCaption } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/shared-schema';
import type { HighlightTarget } from '../hooks/use-highlight-share';
import type { BoardConfig } from '../providers/drawer-host-provider';

export type ClimbHighlight = Extract<HighlightTarget, { kind: 'climb' }>;

export function climbReelCaption(
  climb: Climb,
  { boardName, angle, layoutId }: Pick<BoardConfig, 'boardName' | 'angle' | 'layoutId'>,
) {
  return buildInstagramCaption({
    climbName: climb.name,
    angle,
    boardType: boardName,
    grade: climb.difficulty,
    setter: climb.setter_username,
    layoutId,
  });
}

/** Both the climb menu and the beta composer must export the board the climber saw. */
export function climbShareTarget(
  climb: Climb,
  { boardName, layoutId, sizeId, setIds, angle }: BoardConfig,
  mirrored = !!climb.mirrored,
): { highlight: ClimbHighlight | null } | null {
  if (
    climb.is_draft ||
    !supportsPublicClimbLinks(boardName) ||
    !isBoardConfigReleased(boardName, { layoutId, sizeId, setIds: setIds.split(',').map(Number) })
  ) {
    return null;
  }
  if (boardName === 'spray' || climb.is_hidden) {
    return { highlight: null };
  }
  return {
    highlight: { kind: 'climb', id: climb.uuid, boardType: boardName, layoutId, sizeId, setIds, angle, mirrored },
  };
}
