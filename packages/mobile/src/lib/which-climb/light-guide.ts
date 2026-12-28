import { boardLighting, referenceHolds, type HoldMap, type Lighting } from '@boardsesh/active-holds';
import { KILTER_HOMEWALL_LAYOUT_ID, KILTER_ORIGINAL_LAYOUT_ID } from '@boardsesh/board-constants/catalog-metadata';
import type { BoardName } from '@boardsesh/shared-schema';
import type { CreateBoardHolds } from '../create-board-holds';

export const TENSION_ORIGINAL_LAYOUT_ID = 9;

type Layout = { boardName: BoardName; layoutId: number };
type Geometry = HoldMap & Pick<CreateBoardHolds, 'edgeTop' | 'edgeBottom'>;

export type LightGuide = {
  lighting: Lighting;
  tap: 'centre' | 'below' | 'inset' | 'led';
  references: number[];
};

// Aurora coordinates run up from the floor. A kickboard tilts away from
// the main panel, so its lights can't anchor the same perspective transform.
function panelBottom({ boardName, layoutId }: Layout) {
  if (boardName === 'kilter') {
    if (layoutId === KILTER_ORIGINAL_LAYOUT_ID) {
      return 12;
    }
    if (layoutId === KILTER_HOMEWALL_LAYOUT_ID) {
      return 0;
    }
  }
  return boardName === 'tension' && layoutId === TENSION_ORIGINAL_LAYOUT_ID ? 8 : undefined;
}

function panelReferences(layout: Layout, geometry: Geometry) {
  const bottom = panelBottom(layout);
  const { edgeTop, edgeBottom, boardWidth, boardHeight, holdTargets } = geometry;
  if (bottom === undefined || edgeBottom >= bottom) {
    return referenceHolds(geometry);
  }
  const height = (boardHeight * (edgeTop - bottom)) / (edgeTop - edgeBottom);
  // Only the default references are cropped. The scan, custom alignment
  // and manual picker still get the full installed hold map.
  return referenceHolds({
    boardWidth,
    boardHeight: height,
    holdTargets: holdTargets.filter(({ cy }) => cy < height),
  });
}

export function lightGuide(layout: Layout, geometry: Geometry): LightGuide {
  const lighting = boardLighting(layout.boardName);
  const references = panelReferences(layout, geometry);
  if (layout.boardName === 'tension') {
    const tap = layout.layoutId === TENSION_ORIGINAL_LAYOUT_ID ? 'below' : 'inset';
    return { lighting, references, tap };
  }
  return { lighting, references, tap: lighting === 'point' ? 'led' : 'centre' };
}
