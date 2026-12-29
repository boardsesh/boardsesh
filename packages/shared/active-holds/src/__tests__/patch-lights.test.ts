import { describe, expect, it } from 'vitest';
import { automaticHolds, detectProjected } from '../detect';
import { lightSearch } from '../light-search';

const pitch = 42;
const side = pitch * 8;
const positions = Array.from({ length: 64 }, (_, holdId) => ({
  holdId,
  x: ((holdId % 8) + 0.5) * pitch,
  y: (Math.floor(holdId / 8) + 0.5) * pitch,
}));
const feet = new Set([2, 24, 53]);

// Muted yellow on warm plywood. The off-centre rim gets close to the
// next hold, including one near the bottom of this crop.
function homewall(radius: number, offset: number, lit = feet, wood = [171, 140, 125]) {
  const data = new Uint8ClampedArray(side * side * 4);
  const resin = [99, 89, 100];
  const yellow = [255, 230, 160];
  for (const hold of positions) {
    const on = lit.has(hold.holdId);
    for (let x = hold.x - pitch / 2; x < hold.x + pitch / 2; x++) {
      for (let y = hold.y - pitch / 2; y < hold.y + pitch / 2; y++) {
        const distance = Math.hypot(x - hold.x - (on ? offset : 0), y - hold.y);
        const base = distance < radius ? resin : wood;
        const gain = on ? Math.exp(-0.5 * ((distance - radius) / 1.4) ** 2) : 0;
        const index = (side * y + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          data[index + channel] = base[channel] + (yellow[channel] - base[channel]) * gain;
        }
        data[index + 3] = 255;
      }
    }
  }
  return { data, width: side, height: side };
}

describe('resolving lights in a projected frame', () => {
  it('finds offset Homewall feet that the first pass misses without moving taps', () => {
    const frame = homewall(7, 15);
    const baseline = detectProjected(frame, positions, 'glow');
    expect(automaticHolds(baseline).size).toBe(0);
    const scan = detectProjected(frame, positions, 'glow', 'kilter-8');
    expect(lightSearch(scan, false).selected).toEqual(feet);
    expect(scan.map(({ holdId, x, y }) => ({ holdId, x, y }))).toEqual(positions);
    expect(detectProjected(frame, positions, 'glow', 'kilter-1').every(({ score }) => score < 0.7)).toBe(true);
  });

  it('does not count spill across the halfway point as a second yellow foot', () => {
    const scan = detectProjected(homewall(11, 9), positions, 'glow', 'kilter-8');
    expect(automaticHolds(scan)).toEqual(feet);
    for (const holdId of feet) {
      expect(scan[holdId + 1].score).toBeLessThan(0.35);
    }
  });

  it.each(['moonboard-6', 'tension-10'])('retains dim single pixels between patch samples on %s', (layout) => {
    const data = new Uint8ClampedArray(side * side * 4);
    for (let at = 0; at < data.length; at += 4) {
      data.set([38, 35, 32, 255], at);
    }
    const emitters = [
      [80, 180, 90],
      [36, 72, 148],
      [252, 253, 248],
    ];
    [...feet].forEach((id, i) => {
      const { x, y } = positions[id];
      data.set(emitters[i], (side * y + x + 1) * 4);
    });
    const image = { width: side, height: side, data };
    expect(automaticHolds(detectProjected(image, positions, 'point', layout))).toEqual(feet);
  });

  it.each([
    { radius: 9, wood: [171, 140, 125] },
    { radius: 13, wood: [205, 184, 155] },
    { radius: 12, wood: [213, 183, 130] },
    { radius: 13, wood: [228, 203, 174] },
  ])('keeps unlit holds on $wood unmarked even in dim mode', ({ radius, wood }) => {
    const scan = detectProjected(homewall(radius, 0, new Set(), wood), positions, 'glow', 'kilter-8');
    expect(lightSearch(scan, true).selected.size).toBe(0);
  });

  it('preserves the first detector on a board without a learned profile or a tiny crop', () => {
    const frame = homewall(7, 15);
    const sparse = positions.slice(0, 12);
    expect(detectProjected(frame, positions, 'point', 'woods-1')).toEqual(detectProjected(frame, positions, 'point'));
    expect(detectProjected(frame, sparse, 'glow', 'kilter-8')).toEqual(detectProjected(frame, sparse, 'glow'));
  });
});
