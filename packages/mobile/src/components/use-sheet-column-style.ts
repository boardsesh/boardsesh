import { useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SHEET_DETENT_LARGE } from './sheet-snap-points';

// The wrapper's drag-indicator padding plus a little slack. The bound errs SHORT
// on purpose — a few spare points below a pinned footer beat a clipped footer
// (see #3330). Kept here as the single source of truth for every sheet's iOS
// column bound.
export const SHEET_TOP_CHROME_PT = 20;

/**
 * The drag handle Material draws above an Android sheet's content: a 4dp bar
 * with 22dp above and below. The content-fitting ceiling has to leave room for
 * all of it, or a form tall enough to reach the ceiling pushes its pinned footer
 * down into the navigation bar.
 */
export const ANDROID_SHEET_HANDLE_HEIGHT = 48;

// The gap an iOS 26 large-sheet card leaves BELOW the top safe area. SwiftUI's
// `.fraction(f)` detent measures against the sheet's own maximum (`.large`)
// height, which on iOS 26 starts a card-inset (Liquid-Glass/grabber chrome)
// below the top safe area — not at `windowHeight − topInset`. Omitting it made
// the `%` estimate run LONG on short screens (iPhone 13 mini / iOS 26.1),
// pushing the pinned footer off the bottom. Folded into the base before the
// fraction so the correction scales with the detent. Calibrated for the grabber
// card presentation every sheet in this app uses (the default
// `BottomSheetModal`). Applied only on iOS 26+ (`Platform.Version >= 26`), where
// that chrome exists; pre-26 iOS has no such card gap, so the correction is `0`
// there — otherwise the column comes out ~8–14 pt short. A non-card
// `.pageSheet`/`.formSheet` has no such gap and would just be bounded a touch
// short — safe, since erring short beats a clipped footer. Tunable on-device.
export const SHEET_TOP_GAP_PT = 24;

const fillStyle = StyleSheet.create({ fill: { flex: 1 } }).fill;

type SheetColumnStyleOptions = {
  /** fitToContents sheets (no snap points) let the native side measure content
   * height, so the JS column must stay flex — never a fixed height. */
  enableDynamicSizing?: boolean;
  /** The detent the sheet is currently resting at (from the native `onChange`
   * index). Drives the height when a sheet has multiple `%` detents. */
  activeIndex?: number;
  /** The sheet is on `@expo/ui`'s Android content-fitting path (see
   * `androidContentSized` on `Sheet` / `ModalSheet`). The column then carries a
   * `maxHeight` — not `flex: 1`, which collapses to nothing under a `matchContents`
   * host — so the sheet sizes to the form yet a keyboard-up long note still
   * scrolls under the pinned footer instead of clipping (#4720). */
  contentSizedOnAndroid?: boolean;
  /** With `enableDynamicSizing` on iOS: the body scrolls under a header or over a footer. The native side gives
   * content taller than the screen all the height it asks for, which puts the header off the top, so the column
   * stops at the large detent and the body scrolls in what is left. */
  scrollsWhenTall?: boolean;
  /** Nothing is pinned to the sheet's bottom edge (a header-only sheet, such
   * as Customize Home). The bound below exists to keep a pinned footer on
   * screen, and it errs short and only follows settled detents, so a list in
   * a footerless sheet stopped well above the sheet's edge and stayed that
   * size through a drag (#8382). Such a column fills the sheet instead. */
  fillsDetent?: boolean;
};

/**
 * The style for a native bottom sheet's single flex column.
 *
 * On iOS the `@expo/ui` SwiftUI sheet host can propose an UNBOUNDED height to the
 * RN content, so a `flex: 1` column sizes to its CONTENT height instead of the
 * detent — anything past the detent (a pinned footer) then lands off-screen
 * (#3330, device-verified). So on iOS we pin the column to the current detent's
 * height, computed JS-side: a `%`/fraction detent resolves against the sheet's
 * maximum height (the window minus the top safe area, where SwiftUI's `.fraction`
 * detents measure from, less the `SHEET_TOP_GAP_PT` card gap); a px detent is
 * the literal sheet height. The `SHEET_TOP_CHROME_PT` margin covers the
 * drag-indicator chrome, erring short.
 *
 * Android's Material sheet bounds the column natively, so it keeps `flex: 1` —
 * EXCEPT on the content-fitting path (`contentSizedOnAndroid`), where the native
 * `RNHostView` forces the Compose node to the RN child's measured height: a
 * `flex: 1` child there resolves to zero, so the column instead takes a
 * `maxHeight` of `window − topInset − drag handle` and lets its body shrink-and-scroll
 * into that ceiling.
 */
export function useSheetColumnStyle(
  snapPoints: (string | number)[] | undefined,
  {
    enableDynamicSizing = false,
    activeIndex = 0,
    contentSizedOnAndroid = false,
    scrollsWhenTall = false,
    fillsDetent = false,
  }: SheetColumnStyleOptions = {},
): ViewStyle {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return useMemo<ViewStyle>(() => {
    if (Platform.OS === 'android') {
      return contentSizedOnAndroid
        ? { maxHeight: Math.round(windowHeight - insets.top - ANDROID_SHEET_HANDLE_HEIGHT) }
        : fillStyle;
    }
    if (Platform.OS === 'ios' && enableDynamicSizing && scrollsWhenTall) {
      return { maxHeight: iosDetentColumnHeight(SHEET_DETENT_LARGE, windowHeight, insets.top) ?? undefined };
    }
    if (Platform.OS !== 'ios' || enableDynamicSizing || fillsDetent || !snapPoints || snapPoints.length === 0) {
      return fillStyle;
    }
    const index = Math.min(Math.max(activeIndex, 0), snapPoints.length - 1);
    const height = iosDetentColumnHeight(snapPoints[index], windowHeight, insets.top);
    return height == null ? fillStyle : { height };
  }, [
    snapPoints,
    enableDynamicSizing,
    activeIndex,
    windowHeight,
    insets.top,
    contentSizedOnAndroid,
    scrollsWhenTall,
    fillsDetent,
  ]);
}

/** Estimate available space for a snap point without applying a fixed column style. */
export function iosDetentColumnHeight(
  snapPoint: string | number,
  windowHeight: number,
  topInset: number,
): number | null {
  if (Platform.OS !== 'ios') {
    return null;
  }
  if (typeof snapPoint === 'number') {
    return Math.round(snapPoint) - SHEET_TOP_CHROME_PT;
  }
  const trimmed = snapPoint.trim();
  if (!trimmed.endsWith('%')) {
    return null;
  }
  const fraction = parseFloat(trimmed) / 100;
  if (!Number.isFinite(fraction)) {
    return null;
  }
  const topGapPt = parseInt(String(Platform.Version), 10) >= 26 ? SHEET_TOP_GAP_PT : 0;
  return Math.round((windowHeight - topInset - topGapPt) * fraction) - SHEET_TOP_CHROME_PT;
}
