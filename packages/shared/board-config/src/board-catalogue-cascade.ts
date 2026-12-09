import type { BoardName } from '@boardsesh/shared-schema';
import { MOONBOARD_GRID } from '@boardsesh/board-constants/moonboard';
import {
  getAllLayouts,
  getDefaultSizeForLayout,
  getProductSize,
  getSetsForLayoutAndSize,
  getSizesForLayoutId,
  type LayoutData,
  type ProductSizeData,
  type SetData,
} from '@boardsesh/board-constants/product-sizes';
import { getBoardCapabilities } from './board-capabilities';
import { isBoardConfigReleased } from './board-visibility';
import {
  getLayoutById,
  MOONBOARD_LAYOUTS,
  MOONBOARD_SETS,
  MOONBOARD_SIZE,
  type MoonBoardLayoutKey,
} from './moonboard-config';
import { spraySizeIdForLayout } from './spray-config';
import { WOODS_LAYOUTS, WOODS_SETS, WOODS_SIZES } from './woods-config';

const MOONBOARD_PRODUCT_SIZE: ProductSizeData = {
  id: MOONBOARD_SIZE.id,
  name: MOONBOARD_SIZE.name,
  description: MOONBOARD_SIZE.description,
  edgeLeft: 0,
  edgeRight: MOONBOARD_GRID.numColumns,
  edgeBottom: 0,
  edgeTop: MOONBOARD_GRID.numRows,
  productId: MOONBOARD_SIZE.id,
};

function getMoonBoardLayoutKey(layoutId: number): MoonBoardLayoutKey | null {
  return (getLayoutById(layoutId)?.[0] as MoonBoardLayoutKey | undefined) ?? null;
}

// Woods, like MoonBoard, is code-driven: it has no `board_product_sizes_layouts_sets`
// rows, so the generated LAYOUTS/SETS tables are empty for it and the cascade has to
// read the static tables in @boardsesh/board-config. The two sizes DO live in
// PRODUCT_SIZES (they carry real edge extents the renderer needs), so those come
// from getProductSize rather than being rebuilt here.
const WOODS_SIZE_IDS = Object.values(WOODS_SIZES).map((size) => size.id);

// 12x12 is the size most Woods owners have and holds all but 430 of the climbs.
const WOODS_DEFAULT_SIZE_ID = WOODS_SIZES['12x12'].id;

function isWoodsLayoutId(layoutId: number): boolean {
  return layoutId === WOODS_LAYOUTS.woods.id;
}

/**
 * A spray wall has nothing to cascade.
 *
 * Its layout is created at runtime when the owner photographs the wall, its size
 * id is that same number, and its one synthetic hold set is fixed — so there is
 * no list for a builder to offer and no choice for a climber to make. Empty at
 * every rung, explicitly, rather than by falling through to the generated Aurora
 * tables and getting an empty array by accident: the accident would turn into a
 * wrong answer the moment those tables learned the word `spray`.
 */
function isSprayBoard(boardName: BoardName): boolean {
  return boardName === 'spray';
}

export function getBoardLayouts(boardName: BoardName): LayoutData[] {
  if (isSprayBoard(boardName)) {
    return [];
  }
  if (boardName === 'moonboard') {
    return Object.values(MOONBOARD_LAYOUTS).map((layout) => ({
      id: layout.id,
      name: layout.name,
      productId: MOONBOARD_PRODUCT_SIZE.productId,
    }));
  }

  if (boardName === 'woods') {
    return [
      {
        id: WOODS_LAYOUTS.woods.id,
        name: WOODS_LAYOUTS.woods.name,
        productId: WOODS_LAYOUTS.woods.id,
      },
    ];
  }

  const layouts = getAllLayouts(boardName);
  if (!getBoardCapabilities(boardName).isConfigReleased) {
    return layouts;
  }
  // Only part of this board has shipped: offer a layout while one of its sizes has.
  return layouts.filter((layout) => getBoardSizesForLayoutId(boardName, layout.id).length > 0);
}

export function getBoardSizesForLayoutId(boardName: BoardName, layoutId: number): ProductSizeData[] {
  if (isSprayBoard(boardName)) {
    return [];
  }
  if (boardName === 'moonboard') {
    return getMoonBoardLayoutKey(layoutId) ? [MOONBOARD_PRODUCT_SIZE] : [];
  }

  if (boardName === 'woods') {
    if (!isWoodsLayoutId(layoutId)) {
      return [];
    }
    return WOODS_SIZE_IDS.map((sizeId) => getProductSize('woods', sizeId)).filter(
      (size): size is ProductSizeData => size !== null,
    );
  }

  const sizes = getSizesForLayoutId(boardName, layoutId);
  const { isConfigReleased } = getBoardCapabilities(boardName);
  return isConfigReleased ? sizes.filter((size) => isConfigReleased({ layoutId, sizeId: size.id })) : sizes;
}

export function getBoardSetsForLayoutAndSize(boardName: BoardName, layoutId: number, sizeId: number): SetData[] {
  if (isSprayBoard(boardName)) {
    return [];
  }
  if (boardName === 'moonboard') {
    const layoutKey = getMoonBoardLayoutKey(layoutId);
    if (!layoutKey || sizeId !== MOONBOARD_SIZE.id) {
      return [];
    }
    return MOONBOARD_SETS[layoutKey].map((set) => ({ id: set.id, name: set.name }));
  }

  if (boardName === 'woods') {
    if (!isWoodsLayoutId(layoutId) || !WOODS_SIZE_IDS.includes(sizeId)) {
      return [];
    }
    return WOODS_SETS.map((set) => ({ id: set.id, name: set.name }));
  }

  if (!isBoardConfigReleased(boardName, { layoutId, sizeId })) {
    return [];
  }
  return getSetsForLayoutAndSize(boardName, layoutId, sizeId);
}

export function getDefaultBoardSizeForLayout(boardName: BoardName, layoutId: number): number | null {
  // A wall's size id IS its layout id (`spraySizeIdForLayout`), so the default is
  // the only value there has ever been.
  if (isSprayBoard(boardName)) {
    return spraySizeIdForLayout(layoutId);
  }
  if (boardName === 'moonboard') {
    return getMoonBoardLayoutKey(layoutId) ? MOONBOARD_SIZE.id : null;
  }

  if (boardName === 'woods') {
    return isWoodsLayoutId(layoutId) ? WOODS_DEFAULT_SIZE_ID : null;
  }

  // Only part of this board has shipped: the default is its first released size.
  if (getBoardCapabilities(boardName).isConfigReleased) {
    return getBoardSizesForLayoutId(boardName, layoutId)[0]?.id ?? null;
  }
  return getDefaultSizeForLayout(boardName, layoutId);
}
