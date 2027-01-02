import { expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));

import { guessedClimbTilesHeight } from '../climb-tiles-place-height';

it('is one row of two tiles at the usual text sizes', () => {
  expect([1, 1.353].map((fontScale) => guessedClimbTilesHeight(fontScale, 'ios'))).toEqual([56, 56]);
});

it('is two rows with the gap between them where the tiles have a row each, and grows with the text', () => {
  const [first, ...larger] = [1.786, 2.643, 3.571].map((fontScale) => guessedClimbTilesHeight(fontScale, 'ios'));
  expect(first).toBe(2 * 56 + 8);
  expect(larger).toEqual([...larger].sort((one, other) => one - other));
  expect(larger.at(-1)).toBeGreaterThan(first);
});
