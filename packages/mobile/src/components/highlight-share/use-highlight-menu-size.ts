import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SHEET_TOP_CHROME_PT, iosDetentColumnHeight } from '../use-sheet-column-style';

// Five rows and the climb summary can leave the final action half visible
// at medium. Only the menu measures its body. Keep both detents mounted
// while the editor is open so a resize cannot dismiss the native sheet.
export function useHighlightMenuSize() {
  const [bodyHeight, setBodyHeight] = useState(0);
  const bottom = useWindowBottomInset();
  const { height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const onMenuLayout = useCallback((event: LayoutChangeEvent) => {
    setBodyHeight(Math.ceil(event.nativeEvent.layout.height));
  }, []);
  const snapPoints = useMemo(() => {
    const medium = iosDetentColumnHeight(MEDIUM_LARGE_SNAP_POINTS[0], height, top);
    const large = iosDetentColumnHeight(MEDIUM_LARGE_SNAP_POINTS[1], height, top);
    const required = bodyHeight + SHEET_TOP_BAR_HEIGHT + bottom;
    if (medium === null || large === null || required <= medium) {
      return MEDIUM_LARGE_SNAP_POINTS;
    }
    return [Math.min(required, large - 1) + SHEET_TOP_CHROME_PT, MEDIUM_LARGE_SNAP_POINTS[1]];
  }, [bodyHeight, bottom, height, top]);
  return { snapPoints, onMenuLayout };
}
