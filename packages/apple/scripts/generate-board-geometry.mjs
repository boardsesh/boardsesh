// Run with Node 22.22+ after refreshing board-constants or the MoonBoard cell sets.
// SwiftUI consumes the same source coordinates as @boardsesh/board-render, without a JS runtime.
import { writeFile } from 'node:fs/promises';
import {
  AURORA_PRODUCT_SIZES,
  IMAGE_FILENAMES,
  LAYOUTS,
} from '../../board-constants/src/generated/product-sizes-data.ts';
import { LED_PLACEMENTS } from '../../board-constants/src/generated/led-placements-data.ts';
import { MOONBOARD_CELL_SETS } from '../../shared/board-config/src/generated/moonboard-cell-sets.ts';

const layouts = {};
for (const board of ['kilter', 'tension', 'grasshopper', 'decoy', 'touchstone', 'soill']) {
  const { default: placements } = await import(`../../board-constants/src/generated/hole-placements/${board}.cjs`);
  for (const { id, productId } of Object.values(LAYOUTS[board])) {
    const sizes = {};
    for (const size of Object.values(AURORA_PRODUCT_SIZES[board])) {
      if (size.productId !== productId) {
        continue;
      }
      const { edgeLeft, edgeRight, edgeBottom, edgeTop } = size;
      const leds = LED_PLACEMENTS[board][`${id}-${size.id}`] ?? {};
      const images = {};
      for (const [key, image] of Object.entries(IMAGE_FILENAMES[board])) {
        const [layout, sizeID, set] = key.split('-');
        if (Number(layout) === id && Number(sizeID) === size.id) {
          images[set] = `${board}/${image.replace('.png', '.webp')}`;
        }
      }
      sizes[size.id] = { edgeLeft, edgeRight, edgeBottom, edgeTop, leds, images };
    }
    const sets = {};
    for (const [key, holds] of Object.entries(placements)) {
      const [layout, set] = key.split('-');
      if (Number(layout) !== id) {
        continue;
      }
      sets[set] = holds.map(([id, mirrorID, x, y]) => ({ id, mirrorID, x, y }));
    }
    layouts[`${board}-${id}`] = { sizes, sets };
  }
}

for (const [layout, cells] of Object.entries(MOONBOARD_CELL_SETS)) {
  const sets = {};
  const rows = Number(layout) >= 6 ? 12 : 18;
  for (const [cell, set] of Object.entries(cells)) {
    const id = Number(cell);
    const x = (id - 1) % 11;
    const y = Math.floor((id - 1) / 11);
    (sets[set] ??= []).push({ id, x, y });
  }
  const sizes = { 1: { edgeLeft: -1, edgeRight: 11, edgeBottom: -1, edgeTop: rows, leds: {}, images: {} } };
  layouts[`moonboard-${layout}`] = { sizes, sets };
}

await writeFile(new URL('../Boardsesh/Play/BoardGeometry.json', import.meta.url), JSON.stringify(layouts) + '\n');
