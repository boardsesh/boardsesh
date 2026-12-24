import { expect, it } from 'vitest';
import { formatClock, formatMoment } from '../format-clock';

it('writes minutes and seconds', () => {
  expect([0, 7.9, 59.9999, 60, 92, -1].map(formatClock)).toEqual(['0:00', '0:07', '1:00', '1:00', '1:32', '0:00']);
});

it('adds tenths without ever showing ten of them', () => {
  expect([0, 7.44, 59.96, 60, 92.05].map(formatMoment)).toEqual(['0:00.0', '0:07.4', '1:00.0', '1:00.0', '1:32.1']);
});
