import {
  getHolePlacements,
  getProductSize,
  getSetsForLayoutAndSize,
  getSizesForLayoutId,
  getSizeRank,
  hasProductSizeEdges,
} from '@boardsesh/board-constants';

type Layout = 1 | 8;
type Signals = {
  compatibleSizes: number[] | null;
  requiredSets: number[] | null;
  frames: string | null;
};

function candidates(layoutId: Layout) {
  return getSizesForLayoutId('kilter', layoutId)
    .filter(hasProductSizeEdges)
    .map((size) => ({
      size,
      sets: getSetsForLayoutAndSize('kilter', layoutId, size.id).map((set) => set.id),
      rank: getSizeRank('kilter', size.id),
    }))
    .sort((a, b) => a.rank - b.rank || a.sets.length - b.sets.length || a.size.id - b.size.id);
}

const layouts = { 1: candidates(1), 8: candidates(8) };

// Older climbs can lack one or both compatibility columns. Recover the missing
// constraints from placements rather than assuming a small board fits.
function placements(layoutId: Layout, frames: string | null) {
  if (!frames || !/^(?:p\d+r\d+){1,100}$/.test(frames)) {
    return null;
  }
  const ids = new Set(Array.from(frames.matchAll(/p(\d+)/g), (m) => Number(m[1])));
  const holds = [];
  for (const setId of new Set(layouts[layoutId].flatMap((row) => row.sets))) {
    for (const [id, , x, y] of getHolePlacements('kilter', layoutId, setId)) {
      if (ids.delete(id)) {
        holds.push({ setId, x, y });
      }
    }
  }
  return ids.size ? null : holds;
}

export function minimumKilterSetup(layoutId: Layout, { compatibleSizes, requiredSets, frames }: Signals) {
  const holds = compatibleSizes && requiredSets?.length ? [] : placements(layoutId, frames);
  if (!holds) {
    return null;
  }
  const needed = new Set(requiredSets);
  for (const hold of holds) {
    needed.add(hold.setId);
  }
  for (const { size, sets } of layouts[layoutId]) {
    if (compatibleSizes && !compatibleSizes.includes(size.id)) {
      continue;
    }
    // The renderer and compatible_size_ids both exclude placements on the edge.
    if (
      holds.some(({ x, y }) => x <= size.edgeLeft || x >= size.edgeRight || y <= size.edgeBottom || y >= size.edgeTop)
    ) {
      continue;
    }
    const setIds = sets.filter((id) => needed.has(id));
    if (setIds.length === needed.size && setIds.length) {
      return { sizeId: size.id, setIds };
    }
  }
  return null;
}

// Keep the kit readable on a two-line card, including kickboard-only sets.
export function kilterSetupLabel(layoutId: number, sizeId: number, setIds: readonly number[]) {
  const size = getProductSize('kilter', sizeId);
  if (!size || (layoutId !== 1 && layoutId !== 8)) {
    return undefined;
  }
  const dimensions = size.name
    .replace(/\s*x\s*/, '×')
    .replace('without kickboard', 'no kicker')
    .replace('with kickboard', 'with kicker');
  const sets = getSetsForLayoutAndSize('kilter', layoutId, sizeId).filter((set) => setIds.includes(set.id));
  const names = sets.map((set) =>
    set.name
      .replace(' Ons', '-ons')
      .replace('Mainline Kickboard', 'Main kicker')
      .replace('Auxiliary Kickboard', 'Aux kicker'),
  );
  const kit = names
    .join(' + ')
    .replace('Main kicker + Aux kicker', 'both kickers')
    .replace('Mainline + Auxiliary', 'Main + Aux');
  const board = [layoutId === 1 ? 'Original' : 'Homewall', dimensions].join(' · ');
  return { setup: board + ' · ' + kit, boardLine: 'Kilter · ' + board + '\n' + kit };
}
