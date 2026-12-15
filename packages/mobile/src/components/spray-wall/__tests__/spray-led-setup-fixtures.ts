import {
  bindLedPositionsToHoles,
  createLedStripes,
  moveLedStripeEndpoint,
  setLedStripeCount,
  createWiring,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';
import type { SprayLookPreviewSource } from '../../../lib/spray/spray-look-preview';

export const photoSource: SprayLookPreviewSource = {
  layoutId: 12,
  versionId: 34,
  photoUrl: 'https://example.com/wall.jpg?signature=private-temporary-url',
  photoExpiresAt: '2030-01-01T00:00:00Z',
  photo: { width: 1000, height: 1400 },
  frame: { width: 500, height: 700 },
  homography: [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1],
  holds: [],
};
export const photoKey = () =>
  JSON.stringify([photoSource.frame.width, photoSource.frame.height, photoSource.homography]);
export const savedLayout = (): TnutLayout => ({
  version: 1,
  photoKey: photoKey(),
  pattern: 'grid',
  rows: 8,
  columns: 8,
  firstRowOffset: false,
  corners: DEFAULT_TNUT_CORNERS,
  holes: [{ x: 0.3, y: 0.4 }],
});

export const savedWithLeds = (): TnutLayout => {
  const layout: TnutLayout = { ...savedLayout(), ledPlacement: 'center' };
  return { ...layout, ledPositions: generateLedPositions(layout) };
};

export function wiredGrid(rows: number, columns: number): TnutLayout {
  const grid = { ...savedLayout(), pattern: 'grid' as const, rows, columns };
  const layout = { ...grid, holes: generateTnutGrid(grid), ledPlacement: 'center' as const };
  const ledPositions = generateLedPositions(layout);
  const wiring = createWiring(ledPositions, 'horizontal', 'tl', layout);
  return {
    ...layout,
    ledPositions,
    wiring: {
      ...wiring,
      initialSkip: 2,
      skips: [{ from: wiring.paths[0][0], to: wiring.paths[0][1], count: 3 }],
    },
  };
}

export function editedStripedGrid(orientation: 'horizontal' | 'vertical'): TnutLayout {
  const grid = { ...savedLayout(), pattern: 'grid' as const, rows: 2, columns: 2 };
  grid.holes = generateTnutGrid(grid);
  const generated = createLedStripes(grid, orientation, 3);
  if (generated === 'capacity') {
    throw new Error('fixture capacity');
  }
  const [first, second] = generated.ledStripes!.stripes;
  const moved = moveLedStripeEndpoint(generated, first.id, 'start', {
    x: first.start.x + 0.03,
    y: first.start.y + 0.04,
  });
  const resized = setLedStripeCount(moved, second.id, 5);
  if (resized === 'capacity') {
    throw new Error('fixture capacity');
  }
  const firstOrder = [...resized.ledStripes!.stripes[0].ledIds].reverse();
  const secondOrder = resized.ledStripes!.stripes[1].ledIds;
  const edited: TnutLayout = {
    ...resized,
    wiring: {
      direction: 'custom',
      startCorner: 'br',
      initialSkip: 2,
      paths: [[...firstOrder, ...secondOrder]],
      skips: [{ from: firstOrder.at(-1)!, to: secondOrder[0], count: 3 }],
    },
    tnutLeds: [{ hole: grid.holes[0], ledIds: [firstOrder[0]], aboveLedIds: [secondOrder[0]] }],
    holdLeds: [{ holdId: 17, ledIds: [firstOrder[0]] }],
    holdAboveLeds: [{ holdId: 17, ledIds: [secondOrder[0]] }],
  };
  return { ...edited, ledPositions: bindLedPositionsToHoles(edited, photoSource.frame) };
}
