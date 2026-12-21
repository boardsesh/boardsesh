import type { CompSetupCategory, CompSetupRung } from '@boardsesh/graphql/operations/comps';
import { mainRungs, sparesByRung } from './comp-category-rules';

export type LadderCellPosition = 'only' | 'first' | 'middle' | 'last';

export type LadderItem = {
  key: string;
  rung: CompSetupRung;
  /** The main rung a spare stands in for; null on a main rung. */
  spareOf: CompSetupRung | null;
  /** Main rungs only: index among main rungs, for Move up and Move down. */
  mainIndex: number | null;
  position: LadderCellPosition;
};

function cellPosition(index: number, count: number): LadderCellPosition {
  if (count <= 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

/**
 * The ladder as list rows: each climb in order, its spares straight after it,
 * all one grouped card. A spare whose climb is gone from the ladder is left out.
 */
export function buildLadderItems(category: Pick<CompSetupCategory, 'rungs'>): LadderItem[] {
  const mains = mainRungs(category);
  const spares = sparesByRung(category);
  const rows: Omit<LadderItem, 'position'>[] = [];
  mains.forEach((rung, mainIndex) => {
    rows.push({ key: rung.uuid, rung, spareOf: null, mainIndex });
    for (const spare of spares.get(rung.uuid) ?? []) {
      rows.push({ key: spare.uuid, rung: spare, spareOf: rung, mainIndex: null });
    }
  });
  return rows.map((row, index) => ({ ...row, position: cellPosition(index, rows.length) }));
}
