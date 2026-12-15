// Keep the bundled Apple catalog in step with the geometry generator.
import { readFile, writeFile } from 'node:fs/promises';
import { AURORA_PRODUCT_SIZES, LAYOUTS, SETS } from '../../board-constants/src/generated/product-sizes-data.ts';
import { MOONBOARD_CELL_SETS } from '../../shared/board-config/src/generated/moonboard-cell-sets.ts';

const layouts = [];
const labels = {
  'kilter-1': 'Kilter Original',
  'kilter-8': 'Kilter Homewall',
  'tension-9': 'Tension Original',
  'tension-10': 'Tension 2 Mirror',
  'tension-11': 'Tension 2 Spray',
  'grasshopper-1': 'Grasshopper 2020',
  'decoy-2': 'Decoy Dungeon Trainer',
  'touchstone-1': 'Touchstone Winter 2020',
  'soill-1': 'So iLL Summer 2024',
};
for (const brand of ['kilter', 'tension', 'grasshopper', 'decoy', 'touchstone', 'soill']) {
  for (const { id: layout, productId, name } of Object.values(LAYOUTS[brand])) {
    const sizes = [];
    for (const size of Object.values(AURORA_PRODUCT_SIZES[brand])) {
      if (size.productId !== productId) {
        continue;
      }
      const sets = SETS[brand][`${layout}-${size.id}`];
      const detail = ['grasshopper', 'kilter'].includes(brand) ? size.description : '';
      sizes.push({ id: size.id, name: [size.name, detail].filter(Boolean).join(' · '), sets });
    }
    layouts.push({ brand, layout, name: labels[`${brand}-${layout}`] ?? name, sizes });
  }
}

// The two Masters layouts have additional screw-on feet that do not claim a grid cell.
const moon = ['2010', '2016', '2024', 'Masters 2017', 'Masters 2019', '2020', '2025'];
for (const [index, year] of moon.entries()) {
  const layout = index + 1;
  const ids = new Set(Object.values(MOONBOARD_CELL_SETS[layout]));
  if (layout === 4) {
    ids.add(15);
  }
  if (layout === 5) {
    ids.add(20);
  }
  const sets = [...ids].sort((left, right) => left - right).map((id) => ({ id, name: String(id) }));
  const name = `${layout >= 6 ? 'Mini ' : ''}MoonBoard ${year}`;
  const sizes = [{ id: 1, name: layout >= 6 ? '11 × 12' : '11 × 18', sets }];
  layouts.push({ brand: 'moonboard', layout, name, sizes });
}

await writeFile(new URL('../Boardsesh/Catalog/BoardCatalog.json', import.meta.url), JSON.stringify(layouts) + '\n');

const source = new URL('../../mobile/src/lib/board-render/fixtures/recorded-climbs.json', import.meta.url);
const recorded = JSON.parse(await readFile(source, 'utf8'));
const presets = ['kilter-8', 'moonboard-3', 'tension-10', 'tension-11'];
const samples = Object.fromEntries(presets.map((key) => [key, recorded[key]]));
await writeFile(
  new URL('../Boardsesh/Catalog/BundledClimbs.json', import.meta.url),
  JSON.stringify(samples, null, 2) + '\n',
);
