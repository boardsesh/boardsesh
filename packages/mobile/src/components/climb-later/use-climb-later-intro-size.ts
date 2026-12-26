import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { textFontScale } from '../../theme/dynamic-type';
import { spacing } from '../../theme/tokens';
import { textStyles } from '../../theme/typography';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { LARGE_SNAP_POINTS, MEDIUM_SNAP_POINTS, SHEET_DETENT_LARGE } from '../sheet-snap-points';
import { SHEET_TOP_CHROME_PT, iosDetentColumnHeight } from '../use-sheet-column-style';

/** The page's gutter. The heading's room is worked out from it. */
export const INTRO_GUTTER = spacing[6];
/** A sheet is a card on an iPad and on an open iPhone Duo, about this wide. */
const WIDEST_SHEET = 560;
/** Below this the page has not been given its width yet. The narrowest window is 320 wide. */
const NARROWEST_SHEET = 280;
/** A bold letter's width against the text size, taken from the widest of the names. */
const LETTER_WIDTH = 0.52;
const NO_BREAK_SPACE = '\u00A0';

export const withPlainSpaces = (text: string) => text.replaceAll(NO_BREAK_SPACE, ' ');

/**
 * The sheet is as high as its text, up to the large height, where the text scrolls.
 *
 * It measures the text instead of asking the native sheet to fit it: a fitted sheet has a
 * size before iOS has put it up, and `onPresented` would count one that iOS refused. On
 * Android the native sheet does the fitting (`androidContentSized`).
 */
export function useClimbLaterIntroSize() {
  const [pageHeight, setPageHeight] = useState(0);
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const bottomInset = useWindowBottomInset();
  const large = iosDetentColumnHeight(SHEET_DETENT_LARGE, windowHeight, top);
  // Text that was too long once keeps the sheet at the large height, until the window or the text
  // changes size. If iOS makes the large sheet wider, the text can take a line less there, and the
  // sheet would go back down, wrap that line again and keep switching.
  const room = `${windowWidth}:${windowHeight}:${fontScale}`;
  const [tooLongFor, setTooLongFor] = useState<string | null>(null);
  const onPageLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width < NARROWEST_SHEET) {
        return;
      }
      setPageHeight(Math.ceil(height));
      if (large !== null && SHEET_TOP_BAR_HEIGHT + Math.ceil(height) > large) {
        setTooLongFor(room);
      }
    },
    [large, room],
  );
  // Always one height: a sheet whose number of heights changes can close itself.
  const snapPoints = useMemo(() => {
    if (large === null || pageHeight === 0) {
      return MEDIUM_SNAP_POINTS;
    }
    if (tooLongFor === room || SHEET_TOP_BAR_HEIGHT + pageHeight > large) {
      return LARGE_SNAP_POINTS;
    }
    // iOS adds the bottom safe area to a height in points, and the page has it too.
    return [SHEET_TOP_CHROME_PT + SHEET_TOP_BAR_HEIGHT + pageHeight - bottomInset];
  }, [bottomInset, large, pageHeight, room, tooLongFor]);
  return { snapPoints, onPageLayout, bottomInset };
}

/**
 * The heading, with the list's name kept on one line where it fits. The catalogs join the
 * name with no-break spaces. A joined name that is wider than the sheet would be cut in the
 * middle of a word, so then it gets its plain spaces back.
 */
export function useClimbLaterIntroHeading(title: string): string {
  const { width, fontScale } = useWindowDimensions();
  const longestPart = Math.max(...title.split(' ').map((part) => part.length));
  const letter = textStyles.title2.fontSize * textFontScale('title2', fontScale, Platform.OS) * LETTER_WIDTH;
  return longestPart * letter <= Math.min(width, WIDEST_SHEET) - INTRO_GUTTER * 2 ? title : withPlainSpaces(title);
}
