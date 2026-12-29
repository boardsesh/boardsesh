import { expect, it } from 'vitest';
import { automaticHolds, detectProjected } from '../detect';
import { lightSearch } from '../light-search';
import { peakWindow } from '../peak-window';

const pitch = 42;
const width = pitch * 8;
const background = [38, 35, 32];
const projected = Array.from({ length: 64 }, (_, holdId) => ({
  holdId,
  x: ((holdId % 8) + 0.5) * pitch,
  y: (Math.floor(holdId / 8) + 0.5) * pitch,
}));
function blank() {
  const data = new Uint8ClampedArray(width * width * 4);
  for (let index = 0; index < data.length; index += 4) {
    data.set([...background, 255], index);
  }
  return { width, height: width, data };
}

it('keeps off-centre MoonBoard points at their projected tap positions', () => {
  const frame = blank();
  const ids = [2, 24, 53];
  const colour = [130, 166, 205];
  for (const [index, id] of ids.entries()) {
    const { x, y } = projected[id];
    const offset = [2, 6, 9][index];
    const spread = index === 0 ? 0.5 : 1.3;
    for (let row = -4; row <= 4; row++) {
      for (let col = -4; col <= 4; col++) {
        const intensity = Math.exp((-0.5 * (row * row + col * col)) / (spread * spread));
        const rgb = background.map((base, channel) => base + (colour[channel] - base) * intensity);
        frame.data.set([...rgb, 255], 4 * ((row + y) * width + col + x + offset));
      }
    }
  }
  const detected = detectProjected(frame, projected, 'point', 'moonboard-3');
  expect(automaticHolds(detected)).toEqual(new Set(ids));
  expect(detected.map(({ holdId, x, y }) => ({ holdId, x, y }))).toEqual(projected);
});

it('clips the search window to the image and ignores invisible and distant peaks', () => {
  const frame = blank();
  const cell = { x: 0.1, y: 0.2, spacing: 20, holdId: 0, name: 'corner' };
  frame.data.set([255, 255, 255, 0], 0);
  frame.data.set([60, 120, 180, 255], 4 * 2);
  frame.data.set([255, 255, 255, 255], 4 * 6);
  expect(peakWindow(frame, cell)).toEqual({ x: 2, y: 0, spacing: 20 });
});

it('leaves flat panels unmarked in dim mode', () => {
  const detected = detectProjected(blank(), projected, 'point', 'moonboard-3');
  expect(lightSearch(detected, true).selected.size).toBe(0);
});
