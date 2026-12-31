import { expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));

import { guessedBoardCardHeight } from '../board-card-place-height';

it('leaves the room of a card with a two-line name at the usual text size', () => {
  expect(guessedBoardCardHeight(1, 'ios')).toBe(234);
});

it('grows with the text', () => {
  const heights = [1, 1.353, 2.143, 3.571].map((fontScale) => guessedBoardCardHeight(fontScale, 'ios'));
  expect(heights).toEqual([...heights].sort((one, other) => one - other));
  expect(new Set(heights).size).toBe(4);
});
