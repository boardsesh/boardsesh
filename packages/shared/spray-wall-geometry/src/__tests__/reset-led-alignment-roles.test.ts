import { describe, expect, it } from 'vitest';
import {
  bindLedPositionsToHoles,
  buildSprayLedMapping,
  createWiring,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  readTnutLayout,
  realignResetLedLayout,
  setTnutLedLink,
  type TnutLayout,
} from '../index';

const frame = { width: 1000, height: 800 };

function columnLayout(): TnutLayout {
  const layout: TnutLayout = {
    version: 1,
    photoKey: 'single-column',
    pattern: 'grid',
    rows: 5,
    columns: 1,
    firstRowOffset: false,
    columnConvention: 'all',
    corners: DEFAULT_TNUT_CORNERS,
    holes: [],
    ledPlacement: 'below',
  };
  layout.holes = generateTnutGrid({ ...layout, pattern: 'grid' });
  layout.ledPositions = generateLedPositions(layout);
  layout.ledPositions = bindLedPositionsToHoles(layout, frame);
  layout.wiring = createWiring(layout.ledPositions, 'vertical', 'tl', layout);
  return layout;
}

const roles = (layout: TnutLayout) => buildSprayLedMapping(layout, frame, []).holes;

describe('single-column alignment preserves physical light assignments', () => {
  it.each([0.3, 0.7])('refuses hidden-corner distortion at bottom x=%s that loses upper lights', (x) => {
    const layout = columnLayout();
    const before = structuredClone(layout);
    expect(roles(layout).map((hole) => hole.aboveIndices)).toEqual([[], [0], [1], [2], [3]]);
    const corners = {
      ...layout.corners,
      topLeft: { x: 0.01, y: 0.01 },
      bottomLeft: { x, y: 0.99 },
    };
    expect(realignResetLedLayout(layout, corners)).toBeNull();
    expect(layout).toEqual(before);
  });

  it('accepts an alignment retaining upper lights, wiring, and serialized roles', () => {
    const layout = columnLayout();
    const corners = {
      ...layout.corners,
      topLeft: { x: 0.15, y: 0.1 },
      bottomLeft: { x: 0.15, y: 0.9 },
    };
    const aligned = realignResetLedLayout(layout, corners)!;
    expect(aligned).not.toBeNull();
    expect(roles(aligned)).toEqual(roles(layout));
    expect(aligned.wiring).toEqual(layout.wiring);
    expect(roles(readTnutLayout(JSON.parse(JSON.stringify(aligned)))!)).toEqual(roles(layout));
  });

  it('retains deliberate empty upper roles without inventing manual assignments', () => {
    const layout = setTnutLedLink(columnLayout(), 1, [], 'above');
    const corners = {
      ...layout.corners,
      topLeft: { x: 0.01, y: 0.01 },
      bottomLeft: { x: 0.3, y: 0.99 },
    };
    const aligned = realignResetLedLayout(layout, corners)!;
    expect(aligned).not.toBeNull();
    expect(roles(aligned)).toEqual(roles(layout));
    expect(aligned.tnutLeds).toEqual([{ hole: aligned.holes[1], aboveLedIds: [] }]);
  });
});
