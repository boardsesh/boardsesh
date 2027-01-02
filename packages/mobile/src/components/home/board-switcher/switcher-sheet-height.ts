import { Platform } from 'react-native';
import { SHEET_TOP_BAR_HEIGHT } from '../../SheetTopBarLayout';
import { ANDROID_SHEET_HANDLE_HEIGHT } from '../../use-sheet-column-style';
import { coversHeightFor } from './SwitcherCovers';
import { SWITCHER_ROW_HEIGHT } from './SwitcherBoardRow';

type Window = { width: number; height: number };

/**
 * From the sheet's top edge to the bottom of the screen. Taller than the standard medium height: at 50% the climber's
 * other boards were under its edge, on Android with their heading.
 */
const SHARE_OF_WINDOW = 0.57;
/** As far as it opens where that is too little: a phone on its side, or half of a split screen. */
const MOST_OF_WINDOW = 0.9;
/** The gym's name and "Your other boards": a line of 22 each, with their padding. */
const HEADINGS_HEIGHT = 46 + 54;
/** How much of the first other board always shows. Its heading alone reads as an empty list. */
const FIRST_ROW_SHARE = 0.75;
/** What @expo/ui puts above the content on iOS. */
const IOS_HANDLE_HEIGHT = 16;
/** From iOS 26 a sheet below its large height floats this far from the screen's edges, drawn smaller to fit. */
const IOS_FLOATING_MARGIN = 8;

function opensAt(window: Window, handleHeight: number, bottomInset: number): number {
  const toTheOtherBoards =
    handleHeight +
    SHEET_TOP_BAR_HEIGHT +
    HEADINGS_HEIGHT +
    coversHeightFor(window.width) +
    FIRST_ROW_SHARE * SWITCHER_ROW_HEIGHT +
    bottomInset;
  return Math.min(Math.max(window.height * SHARE_OF_WINDOW, toTheOtherBoards), window.height * MOST_OF_WINDOW);
}

/**
 * The detent iOS is asked for, or null where only the large height will do.
 *
 * UIKit adds the window's bottom inset to a detent. A floating sheet is laid out at the window's width and then scaled
 * to fit between the margins. Measured on iOS 26 at 402x874: a 415pt detent is drawn (415 + 34) x 386/402 = 431pt
 * tall, 8pt above the bottom edge.
 */
export function switcherDetent(window: Window, bottomInset: number): number | null {
  const height = opensAt(window, IOS_HANDLE_HEIGHT, bottomInset);
  if (height >= window.height * MOST_OF_WINDOW) {
    return null;
  }
  const isFloating = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;
  const margin = isFloating ? IOS_FLOATING_MARGIN : 0;
  const scale = (window.width - 2 * margin) / window.width;
  return Math.round((height - margin) / scale - bottomInset);
}

/**
 * The most the list may take on Android. Material knows only half and full height, so there the sheet follows its
 * list. Above the list are the drag handle and the header (`headerHeight`, with an error and at any text size), and
 * Material keeps the navigation bar free under it. A short window never leaves less than two rows.
 */
export function switcherListMaxHeight(window: Window, bottomInset: number, headerHeight: number): number {
  const sheetHeight = opensAt(window, ANDROID_SHEET_HANDLE_HEIGHT, bottomInset);
  const listHeight = sheetHeight - ANDROID_SHEET_HANDLE_HEIGHT - headerHeight - bottomInset;
  return Math.round(Math.max(listHeight, 2 * SWITCHER_ROW_HEIGHT));
}
