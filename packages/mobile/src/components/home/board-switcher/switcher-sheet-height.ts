import { SHEET_TOP_BAR_HEIGHT } from '../../SheetTopBarLayout';
import { ANDROID_SHEET_HANDLE_HEIGHT } from '../../use-sheet-column-style';
import { coversHeightFor } from './SwitcherCovers';
import { SWITCHER_ROW_HEIGHT } from './SwitcherBoardRow';

/**
 * The sheet opens taller than the standard medium height: at 50% the climber's other boards were under its edge, on
 * Android with their heading. This much of the window, or what the first two of them need on a small phone.
 */
const SHARE_OF_WINDOW = 0.57;
const ROWS_IN_VIEW = 2;
/** What @expo/ui puts above the content on iOS. */
const IOS_HANDLE_HEIGHT = 16;
/** The two headings: 22 a line, with their padding. */
export const SWITCHER_HEADINGS_HEIGHT = 46 + 54;
/** Over this it is as good as the large height. A phone on its side. */
const MOST_OF_WINDOW = 0.8;

/** How tall the sheet opens, its handle and the room under the home indicator with it. One height for every state. */
export function switcherSheetHeight(window: { width: number; height: number }): number {
  const contents =
    IOS_HANDLE_HEIGHT +
    SHEET_TOP_BAR_HEIGHT +
    SWITCHER_HEADINGS_HEIGHT +
    coversHeightFor(window.width) +
    ROWS_IN_VIEW * SWITCHER_ROW_HEIGHT;
  return Math.round(Math.max(window.height * SHARE_OF_WINDOW, contents));
}

/** The height iOS is asked for, without the bottom inset it adds. Null where only the large height will do. */
export function switcherDetent(window: { width: number; height: number }, bottomInset: number): number | null {
  const height = switcherSheetHeight(window);
  return height > window.height * MOST_OF_WINDOW ? null : height - bottomInset;
}

/** Material knows only half and full height, so there the sheet follows its list, up to this. */
export function switcherListMaxHeight(window: { width: number; height: number }): number {
  const height = Math.min(switcherSheetHeight(window), window.height * MOST_OF_WINDOW);
  return Math.round(height - ANDROID_SHEET_HANDLE_HEIGHT - SHEET_TOP_BAR_HEIGHT);
}
