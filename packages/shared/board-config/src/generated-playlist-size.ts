// The board size a Boardsesh mix names. The nightly job writes each mix's name
// as "Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°", and Discover reads
// the size back from it: the playlist carries no size id on the wire. Both read
// `generatedPlaylistSizeName`, so the two can't drift.

import { getProductSize, getSizesForLayoutId } from '@boardsesh/board-constants/product-sizes';
import type { BoardName } from '@boardsesh/shared-schema';

/**
 * The size's name in a Boardsesh mix's name, or null when the layout comes in
 * one size (MoonBoard, Touchstone), where it would only add a word like
 * "Standard". When two sizes of the layout share a name (Grasshopper 2020 has a
 * "Master" with and without Tweeners), every size of that layout also carries
 * its description, so "Master 8 x 12" never reads as the Tweeners board.
 */
export function generatedPlaylistSizeName(boardType: BoardName, layoutId: number, sizeId: number): string | null {
  const sizes = getSizesForLayoutId(boardType, layoutId);
  if (sizes.length <= 1) {
    return null;
  }
  const size = getProductSize(boardType, sizeId);
  if (!size) {
    return `size ${sizeId}`;
  }
  // Kilter and Tension names are published and pinned by the tests; Kilter
  // Homewall repeats its size names too, but its names already say which board.
  if (boardType === 'kilter' || boardType === 'tension') {
    return size.name;
  }
  const sharedNames = new Set(sizes.map((entry) => entry.name)).size < sizes.length;
  return sharedNames && size.description ? `${size.name} ${size.description}` : size.name;
}

/**
 * The size a mix's board words end with ("Dungeon Trainer 8 x 12" → "8 x 12"),
 * as `generatedPlaylistSizeName` writes it: the longest when one size's name
 * ends another's. Null when the layout comes in one size or no size matches.
 * A name, not an id: Kilter Homewall gives several sizes one name ("10x12"),
 * so the name is all a mix's own name can say.
 */
export function generatedPlaylistNamedSize(boardType: BoardName, layoutId: number, boardWords: string): string | null {
  let match: string | null = null;
  for (const size of getSizesForLayoutId(boardType, layoutId)) {
    const name = generatedPlaylistSizeName(boardType, layoutId, size.id);
    if (!name || (boardWords !== name && !boardWords.endsWith(` ${name}`))) {
      continue;
    }
    if (!match || name.length > match.length) {
      match = name;
    }
  }
  return match;
}
