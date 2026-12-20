import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent } from 'react-native';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SHEET_TOP_CHROME_PT, useSheetColumnStyle } from '../use-sheet-column-style';

// Five rows and the climb summary can leave the final action half visible
// at medium. Only the menu measures its body. Keep both detents mounted
// while the editor is open so a resize cannot dismiss the native sheet.
export function useHighlightMenuSize() {
  const [bodyHeight, setBodyHeight] = useState(0);
  const bottom = useWindowBottomInset();
  const medium = useSheetColumnStyle(MEDIUM_LARGE_SNAP_POINTS).height;
  const large = useSheetColumnStyle(MEDIUM_LARGE_SNAP_POINTS, { activeIndex: 1 }).height;
  const onMenuLayout = useCallback((event: LayoutChangeEvent) => {
    setBodyHeight(Math.ceil(event.nativeEvent.layout.height));
  }, []);
  const snapPoints = useMemo(() => {
    const required = bodyHeight + SHEET_TOP_BAR_HEIGHT + bottom;
    if (typeof medium !== 'number' || typeof large !== 'number' || required <= medium) {
      return MEDIUM_LARGE_SNAP_POINTS;
    }
    return [Math.min(required, large - 1) + SHEET_TOP_CHROME_PT, MEDIUM_LARGE_SNAP_POINTS[1]];
  }, [bodyHeight, bottom, medium, large]);
  return { snapPoints, onMenuLayout };
}
