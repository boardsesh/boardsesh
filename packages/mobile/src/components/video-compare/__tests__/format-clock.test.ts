import { expect, it } from 'vitest';
import { formatClock } from '../format-clock';

it('writes minutes and seconds', () => {
  expect([0, 7.9, 59.9999, 60, 92, -1].map(formatClock)).toEqual(['0:00', '0:07', '1:00', '1:00', '1:32', '0:00']);
});
