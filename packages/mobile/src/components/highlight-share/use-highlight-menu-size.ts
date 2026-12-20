import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { spacing } from '../../theme/tokens';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { SHEET_DETENT_MEDIUM } from '../sheet-snap-points';
import { SHEET_TOP_CHROME_PT, iosDetentColumnHeight } from '../use-sheet-column-style';

// The editor needs the full height for portrait artwork. Keep both detents
// mounted while measuring the shortcuts to avoid dismissing a native sheet.
const editorPoint = '100%';
const initialPoints = [SHEET_DETENT_MEDIUM, editorPoint];

export function useHighlightMenuSize(showScope: boolean) {
  const [bodyHeight, setBodyHeight] = useState(0);
  const [pickerHeight, setPickerHeight] = useState(90);
  const bottom = useWindowBottomInset();
  const { height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const large = iosDetentColumnHeight(editorPoint, height, top);
  const onMenuLayout = useCallback((event: LayoutChangeEvent) => {
    setBodyHeight(Math.ceil(event.nativeEvent.layout.height));
  }, []);
  const onPickerLayout = useCallback((event: LayoutChangeEvent) => {
    setPickerHeight(Math.ceil(event.nativeEvent.layout.height));
  }, []);
  const snapPoints = useMemo(() => {
    if (large === null || bodyHeight <= 0) {
      return initialPoints;
    }
    // iOS adds its own bottom safe area to an absolute detent.
    const required = bodyHeight + SHEET_TOP_BAR_HEIGHT;
    return [Math.min(required, large + SHEET_TOP_CHROME_PT - 1), editorPoint];
  }, [bodyHeight, large]);

  // Material reserves space for its drag handle. The scroll body keeps the
  // whole picker reachable even on a landscape phone with very large text.
  const usable = large ?? height - top - spacing[12];
  const controls = SHEET_TOP_BAR_HEIGHT + bottom + spacing[2] * 2 + spacing[3] + pickerHeight;
  const scopeHeight = showScope ? spacing[10] + spacing[3] : 0;
  const previewHeight = Math.max(206, usable - controls - scopeHeight);
  return { snapPoints, onMenuLayout, onPickerLayout, previewHeight };
}
