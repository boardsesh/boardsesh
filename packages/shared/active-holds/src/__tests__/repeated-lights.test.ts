import { expect, it } from 'vitest';
import { confirmRepeatedLights, type LightMoment } from '../repeated-lights';

const moment = (atSeconds: number, strongIds: number[], visible = 16): LightMoment => ({
  atSeconds,
  signals: Array.from({ length: visible }, (_, holdId) => ({
    holdId,
    score: strongIds.includes(holdId) ? 0.9 : 0.02,
  })),
});

const common = [0, 1, 2, 3];
const chosen = moment(1, common, 8);
const first = moment(2, [...common, 4, 10]);
const second = moment(3, [...common, 4, 10]);

it('restores a repeated light only on the visible grid and leaves the underlying scan alone', () => {
  const confirmed = confirmRepeatedLights(chosen, [first, chosen, second]);
  expect(confirmed).toEqual(
    chosen.signals.map((reading) => (reading.holdId === 4 ? { holdId: 4, score: 0.7 } : reading)),
  );
  expect(chosen.signals[4].score).toBe(0.02);
});

it('needs two other distinct moments and two readings at the marking threshold', () => {
  for (const other of [
    { ...second, atSeconds: 2.1 },
    { ...second, atSeconds: 0.95 },
    moment(3, [...common, 6]),
    moment(3, [...common, 4], 4),
  ]) {
    expect(confirmRepeatedLights(chosen, [first, other])).toBe(chosen.signals);
  }
});

it('accepts readings exactly 250 ms apart only if both reach 0.70', () => {
  const support = (atSeconds: number, score: number) => ({
    atSeconds,
    signals: [...moment(atSeconds, common, 4).signals, { holdId: 4, score }],
  });
  const early = support(1.25, 0.7);
  const late = support(1.5, 0.7);
  expect(confirmRepeatedLights(chosen, [early, late])[4]).toEqual({ holdId: 4, score: 0.7 });
  expect(confirmRepeatedLights(chosen, [early, support(1.5, 0.69)])).toBe(chosen.signals);
  expect(confirmRepeatedLights(chosen, [support(1.25, 0.69), late])).toBe(chosen.signals);
});

it('requires four shared lights and two thirds of each pattern, including between the two supporting frames', () => {
  const different = moment(3, [...common, 4, 5, 6]);
  expect(confirmRepeatedLights(chosen, [first, different])).toBe(chosen.signals);
  const short = moment(0, [0, 1, 2]);
  expect(confirmRepeatedLights(short, [first, second])).toBe(short.signals);
  const six = moment(0, [...common, 4, 5]);
  const left = moment(2, [0, 1, 2, 3, 6]);
  const right = moment(3, [2, 3, 4, 5, 6]);
  expect(confirmRepeatedLights(six, [left, right])).toBe(six.signals);
});

it('leaves the chosen pattern alone when too many new holds appear', () => {
  const eight = Array.from({ length: 8 }, (_, id) => id);
  const longer = [...eight, 8, 9, 10, 11];
  const original = moment(0, eight);
  expect(confirmRepeatedLights(original, [moment(1, longer), moment(2, longer)])).toBe(original.signals);
});
