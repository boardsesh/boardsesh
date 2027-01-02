import { expect, it } from 'vitest';
import { barNameInset } from '../bar-name-inset';

it.each([
  ['below the status bar of a phone', 116, 62, 62],
  ['the same before iOS 26, where the row is shorter', 91, 47, 47],
  ['under the tabs of an iPad', 130, 32, 76],
  ['in the last row on a closed Duo, whose status bar is at the side', 76, 0, 22],
  ['near the top in a modal, whose header has no status bar', 56, 62, 12],
  ['at the top while the header has no height', 0, 62, 0],
])('puts the name %s', (_where, headerHeight, safeAreaTop, inset) => {
  expect(barNameInset(headerHeight, safeAreaTop)).toBe(inset);
});
