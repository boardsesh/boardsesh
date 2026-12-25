import { expect, it } from 'vitest';
import { clockSeconds, formatClock, formatFrame, formatMoment } from '../format-clock';

it('writes minutes and seconds', () => {
  expect([0, 7.9, 59.9999, 60, 92, -1].map(formatClock)).toEqual(['0:00', '0:07', '1:00', '1:00', '1:32', '0:00']);
});

it('gives the seconds it shows, for a screen reader', () => {
  expect([18.5, 59.9999, -1].map(clockSeconds)).toEqual([18, 60, 0]);
});

it('adds tenths without ever showing ten of them', () => {
  expect([0, 7.44, 59.96, 60, 92.05].map(formatMoment)).toEqual(['0:00.0', '0:07.4', '1:00.0', '1:00.0', '1:32.1']);
});

it('shows every single frame', () => {
  expect([0, 7.44, 7.44 + 1 / 30, 59.996, 92.05].map(formatFrame)).toEqual([
    '0:00.00',
    '0:07.44',
    '0:07.47',
    '1:00.00',
    '1:32.05',
  ]);
});
