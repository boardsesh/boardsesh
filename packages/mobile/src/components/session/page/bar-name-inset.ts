/** The last row of the native bar, with its buttons in the middle: before iOS 26, and since. */
export const NAV_BAR_HEIGHT = 44;
const TALL_NAV_BAR_HEIGHT = 54;

/**
 * Where the row with the page's name begins in a bar of this height, so that it is in line with the buttons. What is
 * above it differs: the status bar, on an iPad the tabs as well, and in a modal nothing.
 */
export function barNameInset(headerHeight: number, safeAreaTop: number): number {
  const row = Math.min(TALL_NAV_BAR_HEIGHT, Math.max(NAV_BAR_HEIGHT, headerHeight - safeAreaTop));
  return Math.max(0, headerHeight - row);
}
